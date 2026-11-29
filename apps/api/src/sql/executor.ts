import pg from 'pg';
import type { DbPool } from '../db/client.js';
import { guardSql, type GuardRejectCode } from './guard.js';
import { MAX_ROWS } from './schemaCatalog.js';

export const STATEMENT_TIMEOUT_MS = 5_000;

export type JsonValue = string | number | boolean | null | JsonValue[] | { [k: string]: JsonValue };

export interface QueryColumn {
  name: string;
  /** Postgres type name for display, e.g. 'numeric', 'date'. */
  type: string;
}

export interface QuerySuccess {
  ok: true;
  /** The SQL the model wrote. */
  originalSql: string;
  /** The SQL that actually ran (normalised by the guard, LIMIT enforced). */
  sql: string;
  columns: QueryColumn[];
  rows: Record<string, JsonValue>[];
  rowCount: number;
  /** True when the result hit the row cap, so more rows may exist. */
  truncated: boolean;
  relations: string[];
  durationMs: number;
}

export interface QueryFailure {
  ok: false;
  originalSql: string;
  /** 'guard' = rejected before reaching the DB; 'database' = Postgres raised an error. */
  stage: 'guard' | 'database';
  code: GuardRejectCode | 'timeout' | 'permission_denied' | 'sql_error';
  /** Message suitable for handing back to the LLM so it can fix the query. */
  error: string;
  sql?: string;
}

export type QueryOutcome = QuerySuccess | QueryFailure;

const OID = {
  int2: 21,
  int4: 23,
  int8: 20,
  float4: 700,
  float8: 701,
  numeric: 1700,
  date: 1082,
  timestamp: 1114,
  timestamptz: 1184,
};
const TYPE_NAMES: Record<number, string> = {
  16: 'boolean',
  20: 'bigint',
  21: 'smallint',
  23: 'integer',
  25: 'text',
  700: 'real',
  701: 'double',
  1043: 'varchar',
  1082: 'date',
  1114: 'timestamp',
  1184: 'timestamptz',
  1186: 'interval',
  1700: 'numeric',
};

const toNumberIfSafe = (s: string): number | string => {
  const n = Number(s);
  return Number.isFinite(n) && (Number.isSafeInteger(n) || !Number.isInteger(n)) ? n : s;
};

/**
 * JSON-friendly parsing: dates stay 'YYYY-MM-DD' strings (pg would turn them into local-time
 * Date objects, shifting days), timestamps become ISO-8601 UTC, numerics/bigints become numbers
 * when that loses nothing. Everything else uses pg's default parser.
 */
const typeParsers = {
  getTypeParser: ((oid: number, format?: 'text' | 'binary') => {
    switch (oid) {
      case OID.date:
        return (v: string) => v;
      case OID.timestamptz:
      case OID.timestamp:
        return (v: string) => {
          // Postgres prints "2026-09-30 14:02:22.592+00"; Date needs "…T…+00:00".
          const iso = v.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00');
          const d = new Date(oid === OID.timestamp ? `${iso}Z` : iso);
          return Number.isNaN(d.getTime()) ? v : d.toISOString();
        };
      case OID.int8:
      case OID.numeric:
        return toNumberIfSafe;
      default:
        return format === 'binary'
          ? pg.types.getTypeParser(oid, 'binary')
          : pg.types.getTypeParser(oid, 'text');
    }
  }) as pg.CustomTypesConfig['getTypeParser'],
};

function describeDbError(err: unknown): Pick<QueryFailure, 'code' | 'error'> {
  const e = err as { code?: string; message?: string; hint?: string; position?: string };
  const message = e.message ?? String(err);
  if (e.code === '57014') {
    return {
      code: 'timeout',
      error: `query cancelled after ${STATEMENT_TIMEOUT_MS / 1000}s statement_timeout; aggregate more or filter by date`,
    };
  }
  if (e.code === '42501') return { code: 'permission_denied', error: message };
  const hint = e.hint ? ` Hint: ${e.hint}` : '';
  const position = e.position ? ` (at character ${e.position})` : '';
  return { code: 'sql_error', error: `${message}${position}.${hint}` };
}

/**
 * Runs an already-guarded SELECT as the read-only role, inside a READ ONLY transaction with a
 * local statement_timeout, and always rolls back. search_path is pinned to factory.
 */
export async function executeReadOnly(
  pool: DbPool,
  sql: string,
): Promise<Pick<QuerySuccess, 'columns' | 'rows' | 'rowCount' | 'durationMs'>> {
  const client = await pool.connect();
  const started = performance.now();
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    await client.query(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
    await client.query('SET LOCAL search_path = factory');
    // Extended protocol: Postgres accepts exactly one statement per call, so "a; b" fails even if
    // it somehow got past the guard. (pg supports queryMode; @types/pg does not declare it yet.)
    const config: pg.QueryConfig & { queryMode: 'extended' } = {
      text: sql,
      types: typeParsers,
      queryMode: 'extended',
    };
    const res = await client.query<Record<string, JsonValue>>(config);
    return {
      columns: res.fields.map((f) => ({
        name: f.name,
        type: TYPE_NAMES[f.dataTypeID] ?? `oid:${f.dataTypeID}`,
      })),
      rows: res.rows,
      rowCount: res.rowCount ?? res.rows.length,
      durationMs: Math.round(performance.now() - started),
    };
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
}

/** Guard → execute. Never throws for bad SQL: failures come back as data for the agent. */
export async function runGuardedQuery(pool: DbPool, originalSql: string): Promise<QueryOutcome> {
  const guarded = guardSql(originalSql);
  if (!guarded.ok) {
    return { ok: false, originalSql, stage: 'guard', code: guarded.code, error: guarded.reason };
  }
  try {
    const result = await executeReadOnly(pool, guarded.sql);
    return {
      ok: true,
      originalSql,
      sql: guarded.sql,
      relations: guarded.relations,
      truncated: result.rowCount >= Math.min(guarded.limit, MAX_ROWS),
      ...result,
    };
  } catch (err) {
    return { ok: false, originalSql, sql: guarded.sql, stage: 'database', ...describeDbError(err) };
  }
}
