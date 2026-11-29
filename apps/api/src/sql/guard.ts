/**
 * SQL guard for LLM-written queries. Default-deny, AST-based (node-sql-parser):
 *
 *   1. exactly one statement, and it is a SELECT (CTEs / subqueries / UNION allowed)
 *   2. no write node anywhere in the tree, no SELECT … INTO
 *   3. every relation is an allowlisted factory view (or a CTE defined in the query)
 *   4. every function is on an allowlist (blocks pg_sleep, pg_read_file, set_config, dblink, …)
 *   5. LIMIT is forced to ≤ MAX_ROWS
 *
 * The SQL that runs is re-generated from the checked AST, so comments, trailing statements or
 * anything the parser did not understand cannot ride along. This is the first layer only:
 * the executor also runs as the assistant_ro role in a READ ONLY transaction with a timeout.
 */
import pkg from 'node-sql-parser';
import { ALLOWED_RELATIONS, ALLOWED_SCHEMA, MAX_ROWS } from './schemaCatalog.js';

const { Parser } = pkg;
const parser = new Parser();
const PARSE_OPTIONS = { database: 'postgresql' };

export const MAX_SQL_LENGTH = 4000;

export type GuardRejectCode =
  | 'empty'
  | 'too_long'
  | 'parse_error'
  | 'multiple_statements'
  | 'not_select'
  | 'write_operation'
  | 'select_into'
  | 'forbidden_relation'
  | 'forbidden_function';

export type GuardResult =
  | {
      ok: true;
      /** SQL to execute: regenerated from the validated AST, LIMIT enforced. */
      sql: string;
      /** Allowlisted views the query reads. */
      relations: string[];
      limit: number;
      limitRewritten: boolean;
    }
  | { ok: false; code: GuardRejectCode; reason: string };

/** Lower-case. Aggregates, window, date, string and math functions an analyst needs. */
const ALLOWED_FUNCTIONS: ReadonlySet<string> = new Set([
  // aggregates
  'count',
  'sum',
  'avg',
  'min',
  'max',
  'stddev',
  'stddev_samp',
  'stddev_pop',
  'variance',
  'var_samp',
  'var_pop',
  'percentile_cont',
  'percentile_disc',
  'mode',
  'string_agg',
  'array_agg',
  'bool_and',
  'bool_or',
  'every',
  'corr',
  // window
  'row_number',
  'rank',
  'dense_rank',
  'percent_rank',
  'cume_dist',
  'ntile',
  'lag',
  'lead',
  'first_value',
  'last_value',
  'nth_value',
  // math / conditional
  'round',
  'ceil',
  'ceiling',
  'floor',
  'abs',
  'trunc',
  'greatest',
  'least',
  'coalesce',
  'nullif',
  'sign',
  'power',
  'sqrt',
  'ln',
  'log',
  'exp',
  'mod',
  'div',
  // date / time
  'now',
  'current_date',
  'current_timestamp',
  'localtimestamp',
  'date_trunc',
  'date_part',
  'date_bin',
  'age',
  'to_char',
  'to_date',
  'to_timestamp',
  'make_date',
  'make_interval',
  'generate_series',
  'justify_interval',
  'isfinite',
  // text
  'lower',
  'upper',
  'length',
  'char_length',
  'trim',
  'btrim',
  'ltrim',
  'rtrim',
  'substring',
  'substr',
  'split_part',
  'concat',
  'concat_ws',
  'replace',
  'left',
  'right',
  'position',
  'strpos',
  'starts_with',
  'lpad',
  'rpad',
  'initcap',
  'regexp_replace',
  'regexp_match',
  'regexp_matches',
  'regexp_substr',
  'format',
]);

/** AST node types that write or change state. Any of them anywhere means rejection. */
const WRITE_TYPES: ReadonlySet<string> = new Set([
  'insert',
  'replace',
  'update',
  'delete',
  'create',
  'drop',
  'alter',
  'truncate',
  'rename',
  'grant',
  'revoke',
  'lock',
  'set',
  'use',
  'transaction',
  'call',
  'exec',
  'execute',
  'copy',
  'load_data',
  'declare',
  'show',
  'explain',
  'comment',
  'vacuum',
  'analyze',
  'do',
]);

type Node = Record<string, unknown>;
const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

const reject = (code: GuardRejectCode, reason: string): GuardResult => ({
  ok: false,
  code,
  reason,
});

/** Depth-first visit of every object node in the AST. */
function walk(node: unknown, visit: (n: Node) => void): void {
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit);
  } else if (isNode(node)) {
    visit(node);
    for (const value of Object.values(node)) walk(value, visit);
  }
}

/** "pg_catalog.pg_sleep" → ['pg_catalog', 'pg_sleep']; aggr_func names are plain strings. */
function functionNameParts(node: Node): string[] {
  if (node['type'] === 'aggr_func') return [str(node['name']) ?? ''];
  const name = node['name'];
  if (isNode(name) && Array.isArray(name['name'])) {
    return name['name'].map((part) => (isNode(part) ? (str(part['value']) ?? '') : ''));
  }
  return [str(name) ?? ''];
}

function cteNames(ast: unknown): Set<string> {
  const names = new Set<string>();
  walk(ast, (n) => {
    if (!Array.isArray(n['with'])) return;
    for (const cte of n['with']) {
      if (!isNode(cte)) continue;
      const name = cte['name'];
      const value = isNode(name) ? str(name['value']) : str(name);
      if (value) names.add(value.toLowerCase());
    }
  });
  return names;
}

interface RelationRef {
  schema: string | null;
  name: string;
}

/** Table references in FROM / JOIN clauses of every SELECT in the tree. */
function relationRefs(ast: unknown): RelationRef[] {
  const refs: RelationRef[] = [];
  walk(ast, (n) => {
    if (n['type'] !== 'select' || !Array.isArray(n['from'])) return;
    for (const item of n['from']) {
      const table = isNode(item) ? str(item['table']) : null;
      if (isNode(item) && table) refs.push({ schema: str(item['db']), name: table });
    }
  });
  return refs;
}

function checkRelation(ref: RelationRef, ctes: ReadonlySet<string>): string | null {
  const schema = ref.schema?.toLowerCase() ?? null;
  const name = ref.name.toLowerCase();
  if (schema === null && ctes.has(name)) return null;
  if ((schema === null || schema === ALLOWED_SCHEMA) && ALLOWED_RELATIONS.has(name)) return null;
  const qualified = schema ? `${schema}.${name}` : name;
  return `relation "${qualified}" is not allowed; use only factory.${[...ALLOWED_RELATIONS].join(', factory.')}`;
}

/** Second opinion from the parser's own table list ("select::factory::v_defects"). */
function checkTableList(
  tableList: readonly string[],
  ctes: ReadonlySet<string>,
): GuardResult | null {
  for (const entry of tableList) {
    const [op = '', schema = 'null', name = ''] = entry.split('::');
    if (op.toLowerCase() !== 'select') {
      return reject(
        'write_operation',
        `${op.toUpperCase()} on "${name}" is not allowed; only SELECT is`,
      );
    }
    const problem = checkRelation({ schema: schema === 'null' ? null : schema, name }, ctes);
    if (problem) return reject('forbidden_relation', problem);
  }
  return null;
}

function checkNodes(ast: unknown, ctes: ReadonlySet<string>): GuardResult | null {
  let failure: GuardResult | null = null;
  walk(ast, (n) => {
    if (failure) return;
    const type = str(n['type'])?.toLowerCase() ?? '';
    if (WRITE_TYPES.has(type)) {
      failure = reject(
        'write_operation',
        `${type.toUpperCase()} statements are not allowed; only SELECT is`,
      );
    } else if (type === 'select' && isNode(n['into']) && n['into']['expr'] != null) {
      failure = reject('select_into', 'SELECT … INTO creates a table and is not allowed');
    } else if (type === 'function' || type === 'aggr_func') {
      const parts = functionNameParts(n).map((p) => p.toLowerCase());
      const fn = parts.join('.');
      if (parts.length !== 1 || !ALLOWED_FUNCTIONS.has(fn)) {
        failure = reject('forbidden_function', `function "${fn}" is not allowed`);
      }
    }
  });
  if (failure) return failure;

  for (const ref of relationRefs(ast)) {
    const problem = checkRelation(ref, ctes);
    if (problem) return reject('forbidden_relation', problem);
  }
  return null;
}

/** Forces LIMIT ≤ MAX_ROWS on the given (outermost) query node; keeps OFFSET. Mutates the AST. */
function enforceLimit(stmt: Node): { limit: number; rewritten: boolean } {
  const limitNode = isNode(stmt['limit']) ? stmt['limit'] : { seperator: '', value: [] };
  const values = Array.isArray(limitNode['value']) ? [...limitNode['value']] : [];
  const first = values[0];
  const current =
    isNode(first) && first['type'] === 'number' && typeof first['value'] === 'number'
      ? first['value']
      : null;

  if (current !== null && current >= 0 && current <= MAX_ROWS)
    return { limit: current, rewritten: false };

  values[0] = { type: 'number', value: MAX_ROWS };
  stmt['limit'] = { ...limitNode, value: values };
  return { limit: MAX_ROWS, rewritten: true };
}

/** Removes trailing semicolons/whitespace; a single statement may end with ';'. */
const stripTrailingSemicolons = (sql: string): string => sql.trim().replace(/(\s*;)+\s*$/, '');

export function guardSql(input: string): GuardResult {
  const sql = stripTrailingSemicolons(input);
  if (!sql) return reject('empty', 'query is empty');
  if (sql.length > MAX_SQL_LENGTH) {
    return reject('too_long', `query is ${sql.length} characters; the limit is ${MAX_SQL_LENGTH}`);
  }

  let parsed: { ast: unknown; tableList: string[] };
  try {
    parsed = parser.parse(sql, PARSE_OPTIONS);
  } catch (err) {
    const detail = err instanceof Error ? err.message.split('\n')[0]?.slice(0, 160) : '';
    return reject(
      'parse_error',
      `could not parse the query as a single PostgreSQL SELECT (${detail}). Use standard syntax, ` +
        "e.g. substring(x, 'regex') instead of substring(x FROM 'regex').",
    );
  }

  const statements = Array.isArray(parsed.ast) ? parsed.ast : [parsed.ast];
  if (statements.length !== 1) {
    return reject(
      'multiple_statements',
      `expected exactly one statement, got ${statements.length}`,
    );
  }
  const stmt: unknown = statements[0];
  if (!isNode(stmt) || stmt['type'] !== 'select') {
    const type = isNode(stmt) ? (str(stmt['type']) ?? 'unknown') : 'unknown';
    return WRITE_TYPES.has(type.toLowerCase())
      ? reject(
          'write_operation',
          `${type.toUpperCase()} statements are not allowed; only SELECT is`,
        )
      : reject('not_select', `only SELECT statements are allowed (got ${type.toUpperCase()})`);
  }

  const ctes = cteNames(stmt);
  const problem = checkNodes(stmt, ctes) ?? checkTableList(parsed.tableList, ctes);
  if (problem) return problem;

  // In "A UNION B LIMIT n" the parser hangs the LIMIT (which applies to the whole set
  // operation) on the last SELECT of the `_next` chain, so enforce it there.
  let outermost: Node = stmt;
  while (isNode(outermost['_next'])) outermost = outermost['_next'];
  const { limit, rewritten } = enforceLimit(outermost);
  const relations = [
    ...new Set(
      relationRefs(stmt)
        .map((r) => r.name.toLowerCase())
        .filter((n) => ALLOWED_RELATIONS.has(n) && !ctes.has(n)),
    ),
  ].sort();

  // Cast needed only because the library's AST type is a wide union; the node came from it.
  const output = parser.sqlify(
    stmt as unknown as Parameters<typeof parser.sqlify>[0],
    PARSE_OPTIONS,
  );
  return { ok: true, sql: output, relations, limit, limitRewritten: rewritten };
}
