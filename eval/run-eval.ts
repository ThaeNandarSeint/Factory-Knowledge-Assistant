/**
 * Evaluation harness.
 *
 *   pnpm eval                          # retrieval + agent with the configured LLM / embedder
 *   pnpm eval --retrieval-only         # no LLM needed
 *   pnpm eval --category sql --limit 5
 *   pnpm eval --ids docs-01,mixed-01
 *   pnpm eval --min-hit5 0.8 --min-sql 0.7   # exit 1 below these (CI gate)
 *
 * Writes eval/reports/<timestamp>-<llm>.md and .json.
 */
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAgent, type AgentEvent } from '../apps/api/src/agent/agent.js';
import type { ToolContext } from '../apps/api/src/agent/tools/types.js';
import { loadConfig } from '../apps/api/src/config.js';
import { createPool, type DbPool } from '../apps/api/src/db/client.js';
import { createEmbedder, type Embedder } from '../apps/api/src/ingestion/embed.js';
import { createProvider } from '../apps/api/src/llm/provider.js';
import type { LlmProvider } from '../apps/api/src/llm/types.js';
import { hybridSearch } from '../apps/api/src/retrieval/hybridSearch.js';
import { NoopReranker } from '../apps/api/src/retrieval/rerank.js';
import { executeReadOnly, runGuardedQuery } from '../apps/api/src/sql/executor.js';
import { CATEGORIES, loadGolden, type Category, type GoldenItem } from './lib/golden.js';
import {
  firstRelevantRank,
  hitAtK,
  isDoc,
  isRefusal,
  mean,
  percentile,
  rate,
  reciprocalRank,
  valueInRows,
  valueInText,
  type Cell,
  type ExpectedValue,
} from './lib/metrics.js';
import {
  formatMetric,
  renderReport,
  type AgentOutcome,
  type EvalRun,
  type Metric,
  type QuestionResult,
} from './lib/report.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const K = 5;
const CANDIDATES = 10; // MRR@10

interface Options {
  retrievalOnly: boolean;
  limit?: number;
  ids?: Set<string>;
  category?: Category;
  minHit5?: number;
  minSql?: number;
  out: string;
}

function parseOptions(argv: readonly string[]): Options {
  const value = (flag: string): string | undefined => {
    const i = argv.indexOf(flag);
    return i === -1 ? undefined : argv[i + 1];
  };
  const num = (flag: string): number | undefined => {
    const v = value(flag);
    if (v === undefined) return undefined;
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error(`${flag} needs a number`);
    return n;
  };
  const category = value('--category');
  if (category && !CATEGORIES.some((c) => c === category))
    throw new Error(`--category must be one of ${CATEGORIES.join(', ')}`);
  const ids = value('--ids');
  const limit = num('--limit');
  const minHit5 = num('--min-hit5');
  const minSql = num('--min-sql');
  return {
    retrievalOnly: argv.includes('--retrieval-only'),
    out: value('--out') ?? join(HERE, 'reports'),
    ...(limit !== undefined ? { limit } : {}),
    ...(ids ? { ids: new Set(ids.split(',')) } : {}),
    ...(category ? { category: category as Category } : {}),
    ...(minHit5 !== undefined ? { minHit5 } : {}),
    ...(minSql !== undefined ? { minSql } : {}),
  };
}

function gitCommit(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch {
    return 'no commit';
  }
}

/** Ground truth from the first row of the reference query, run as the read-only role. */
async function expectedValues(db: DbPool, item: GoldenItem): Promise<ExpectedValue[]> {
  if (!item.ground_truth_sql || !item.checks) return [];
  const { rows } = await executeReadOnly(db, item.ground_truth_sql);
  const first = rows[0];
  if (!first) return [];
  return item.checks.map((c) => ({ ...c, value: (first[c.column] ?? null) as Cell }));
}

async function evaluateRetrieval(item: GoldenItem, db: DbPool, embedder: Embedder) {
  if (!item.expected_sources) return undefined;
  const results = await hybridSearch(
    { db, embedder, reranker: new NoopReranker() },
    { query: item.question, k: CANDIDATES },
  );
  return {
    rank: firstRelevantRank(results, item.expected_sources),
    pageRank: firstRelevantRank(results, item.expected_sources, true),
    hasPageTargets: item.expected_sources.some((s) => s.pages),
    top: results.map((r) => r.citation.replace(/^\[|\]$/g, '')),
  };
}

async function evaluateAgent(
  item: GoldenItem,
  provider: LlmProvider,
  ctxFactory: () => ToolContext,
  expected: readonly ExpectedValue[],
): Promise<AgentOutcome> {
  const sqlRows: Record<string, Cell>[] = [];
  const started = performance.now();
  try {
    const done = await runAgent({
      provider,
      ctx: ctxFactory(),
      history: [{ role: 'user', content: item.question }],
      emit: (e: AgentEvent) => {
        if (e.type === 'tool_result' && e.data.kind === 'sql' && e.data.outcome.ok)
          sqlRows.push(...e.data.outcome.rows);
      },
    });
    const sources = item.expected_sources ?? [];
    const relevant = done.citations.filter((c) => sources.some((s) => isDoc(c.title, s.doc)));
    const totalCites = done.citations.length + done.unverifiedCitations.length;
    return {
      answer: done.answer,
      citations: done.citations.map((c) => ({ label: c.label, title: c.title })),
      unverified: done.unverifiedCitations,
      citedExpected: sources.length > 0 ? relevant.length > 0 : null,
      citationPrecision: sources.length > 0 && totalCites > 0 ? relevant.length / totalCites : null,
      sqlResultMatch: expected.length > 0 ? expected.every((v) => valueInRows(v, sqlRows)) : null,
      // Grounded: stated in the answer AND returned by the agent's own query. Text matching alone
      // is fooled by documents that quote similar historical figures (e.g. "FPY fell to 84 %").
      answerMatch:
        expected.length > 0
          ? expected.every((v) => valueInText(v, done.answer) && valueInRows(v, sqlRows))
          : null,
      refused: isRefusal(done.answer),
      toolSteps: done.toolSteps,
      stopReason: done.stopReason,
      latencyMs: Math.round(performance.now() - started),
      tokens: done.usage.inputTokens + done.usage.outputTokens,
    };
  } catch (err) {
    return {
      answer: '',
      citations: [],
      unverified: [],
      citedExpected: item.expected_sources ? false : null,
      citationPrecision: null,
      sqlResultMatch: expected.length > 0 ? false : null,
      answerMatch: expected.length > 0 ? false : null,
      refused: false,
      toolSteps: 0,
      stopReason: 'error',
      latencyMs: Math.round(performance.now() - started),
      tokens: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function summarize(results: readonly QuestionResult[]): Metric[] {
  const ret = results.flatMap((r) => (r.retrieval ? [r.retrieval] : []));
  const paged = ret.filter((r) => r.hasPageTargets);
  const agent = results.filter((r) => r.agent);
  const a = (r: QuestionResult): AgentOutcome => r.agent as AgentOutcome;
  const sourced = agent.filter((r) => a(r).citedExpected !== null);
  const precise = agent.flatMap((r) =>
    a(r).citationPrecision !== null ? [a(r).citationPrecision as number] : [],
  );
  const valued = agent.filter((r) => a(r).answerMatch !== null);
  const unanswerable = agent.filter((r) => r.category === 'unanswerable');
  const answerable = agent.filter((r) => r.category !== 'unanswerable');
  const allCites = agent.reduce((n, r) => n + a(r).citations.length + a(r).unverified.length, 0);
  const unverified = agent.reduce((n, r) => n + a(r).unverified.length, 0);
  const latencies = agent.map((r) => a(r).latencyMs);

  const m = (
    group: string,
    name: string,
    value: number | null,
    n: number,
    format: Metric['format'],
    help: string,
  ): Metric => ({
    group,
    name,
    value,
    n,
    format,
    help,
  });
  const metrics: Metric[] = [
    m(
      'Retrieval',
      'hit@5',
      rate(ret.map((r) => hitAtK(r.rank, K))),
      ret.length,
      'pct',
      'an expected document is in the top 5 (docs + mixed)',
    ),
    m(
      'Retrieval',
      'MRR@10',
      mean(ret.map((r) => reciprocalRank(r.rank))),
      ret.length,
      'num',
      'mean 1/rank of the first expected document',
    ),
    m(
      'Retrieval',
      'page hit@5',
      rate(paged.map((r) => hitAtK(r.pageRank, K))),
      paged.length,
      'pct',
      'top 5 includes the expected page (where pages are labelled)',
    ),
  ];
  if (agent.length > 0) {
    metrics.push(
      m(
        'Citations',
        'expected source cited',
        rate(sourced.map((r) => a(r).citedExpected === true)),
        sourced.length,
        'pct',
        'answer cites at least one expected document',
      ),
      m(
        'Citations',
        'citation precision',
        mean(precise),
        precise.length,
        'pct',
        'share of citations that point to an expected document',
      ),
      m(
        'Citations',
        'unverified citation rate',
        allCites ? unverified / allCites : null,
        allCites,
        'pct',
        'citations not matching any retrieved passage (lower is better)',
      ),
      m(
        'SQL',
        'query result correct',
        rate(valued.map((r) => a(r).sqlResultMatch === true)),
        valued.length,
        'pct',
        "the agent's own query returned the ground-truth values",
      ),
      m(
        'SQL',
        'answer correct',
        rate(valued.map((r) => a(r).answerMatch === true)),
        valued.length,
        'pct',
        'the answer states the ground-truth values, backed by its own query',
      ),
      m(
        'Refusal',
        'refusal rate (unanswerable)',
        rate(unanswerable.map((r) => a(r).refused)),
        unanswerable.length,
        'pct',
        'declines questions the data cannot answer (higher is better)',
      ),
      m(
        'Refusal',
        'false refusal rate',
        rate(answerable.map((r) => a(r).refused)),
        answerable.length,
        'pct',
        'declines answerable questions (lower is better)',
      ),
      m(
        'Cost',
        'median latency',
        percentile(latencies, 50),
        latencies.length,
        'ms',
        'per question, end to end',
      ),
      m('Cost', 'p95 latency', percentile(latencies, 95), latencies.length, 'ms', ''),
      m('Cost', 'mean tool steps', mean(agent.map((r) => a(r).toolSteps)), agent.length, 'num', ''),
      m(
        'Cost',
        'mean tokens',
        mean(agent.map((r) => a(r).tokens)),
        agent.length,
        'num',
        'input + output per question',
      ),
    );
  }
  return metrics;
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  const config = loadConfig();
  const db = createPool({
    connectionString: config.DATABASE_URL,
    applicationName: 'fka-eval',
    max: 3,
  });
  const dbReadOnly = createPool({
    connectionString: config.DATABASE_URL_RO,
    applicationName: 'fka-eval-ro',
    max: 3,
  });
  const started = Date.now();

  try {
    const embedder = createEmbedder(config);
    let provider: LlmProvider | null = null;
    let agentSkippedReason: string | undefined = options.retrievalOnly
      ? '--retrieval-only'
      : undefined;
    if (!options.retrievalOnly) {
      try {
        provider = createProvider(config);
      } catch (err) {
        agentSkippedReason = err instanceof Error ? err.message : String(err);
      }
    }
    const ctxFactory = (): ToolContext => ({
      search: (request) => hybridSearch({ db, embedder, reranker: new NoopReranker() }, request),
      runSql: (sql) => runGuardedQuery(dbReadOnly, sql),
      state: { sqlFailures: 0 },
    });

    let items = await loadGolden(join(HERE, 'golden.jsonl'));
    if (options.ids) items = items.filter((i) => options.ids?.has(i.id));
    if (options.category) items = items.filter((i) => i.category === options.category);
    if (options.limit !== undefined) items = items.slice(0, options.limit);

    const results: QuestionResult[] = [];
    for (const item of items) {
      const expected = await expectedValues(dbReadOnly, item);
      const retrieval = await evaluateRetrieval(item, db, embedder);
      const agent = provider
        ? await evaluateAgent(item, provider, ctxFactory, expected)
        : undefined;
      results.push({
        id: item.id,
        category: item.category,
        question: item.question,
        expectedValues: expected,
        ...(retrieval ? { retrieval } : {}),
        ...(agent ? { agent } : {}),
      });
      const status = [
        retrieval ? `rank ${retrieval.rank ?? '—'}` : null,
        agent ? (agent.error ? `error: ${agent.error}` : `${agent.latencyMs} ms`) : null,
      ]
        .filter(Boolean)
        .join(' · ');
      console.log(`${item.id.padEnd(10)} ${status}`);
    }

    const run: EvalRun = {
      startedAt: new Date(started).toISOString(),
      durationS: (Date.now() - started) / 1000,
      llm: provider ? `${provider.name}:${provider.model}` : 'none',
      embedder: `${config.EMBEDDING_PROVIDER}:${embedder.model}`,
      commit: gitCommit(),
      ...(agentSkippedReason ? { agentSkippedReason } : {}),
      results,
      metrics: summarize(results),
    };

    await mkdir(options.out, { recursive: true });
    const stamp = run.startedAt.slice(0, 16).replace(/[:T]/g, '-');
    const base = join(options.out, `${stamp}-${provider?.name ?? 'retrieval'}`);
    await writeFile(`${base}.md`, renderReport(run), 'utf8');
    await writeFile(`${base}.json`, `${JSON.stringify(run, null, 2)}\n`, 'utf8');

    console.log('');
    console.table(
      run.metrics.map((m) => ({ metric: `${m.group}: ${m.name}`, value: formatMetric(m), n: m.n })),
    );
    console.log(`report: ${base}.md`);

    const get = (name: string): number | null =>
      run.metrics.find((m) => m.name === name)?.value ?? null;
    const gates: [string, number | undefined, number | null][] = [
      ['hit@5', options.minHit5, get('hit@5')],
      ['SQL query result correct', options.minSql, get('query result correct')],
    ];
    for (const [name, min, actual] of gates) {
      if (min !== undefined && (actual === null || actual < min)) {
        console.error(`FAIL: ${name} ${actual === null ? 'n/a' : actual.toFixed(3)} < ${min}`);
        process.exitCode = 1;
      }
    }
  } finally {
    await Promise.all([db.end(), dbReadOnly.end()]);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
