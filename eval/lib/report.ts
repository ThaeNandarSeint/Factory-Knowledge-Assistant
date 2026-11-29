import type { Category } from './golden.js';
import type { ExpectedValue } from './metrics.js';

export interface RetrievalOutcome {
  rank: number | null;
  pageRank: number | null;
  hasPageTargets: boolean;
  top: string[];
}

export interface AgentOutcome {
  answer: string;
  citations: { label: string; title: string }[];
  unverified: string[];
  citedExpected: boolean | null;
  citationPrecision: number | null;
  sqlResultMatch: boolean | null;
  answerMatch: boolean | null;
  refused: boolean;
  toolSteps: number;
  stopReason: string;
  latencyMs: number;
  tokens: number;
  error?: string;
}

export interface QuestionResult {
  id: string;
  category: Category;
  question: string;
  expectedValues: ExpectedValue[];
  retrieval?: RetrievalOutcome;
  agent?: AgentOutcome;
}

export interface Metric {
  group: string;
  name: string;
  value: number | null;
  n: number;
  format: 'pct' | 'num' | 'ms';
  help: string;
}

export interface EvalRun {
  startedAt: string;
  durationS: number;
  llm: string;
  embedder: string;
  commit: string;
  agentSkippedReason?: string;
  results: QuestionResult[];
  metrics: Metric[];
}

export function formatMetric(m: Pick<Metric, 'value' | 'format'>): string {
  if (m.value === null) return 'n/a';
  if (m.format === 'pct') return `${(m.value * 100).toFixed(1)} %`;
  if (m.format === 'ms') return `${Math.round(m.value).toLocaleString('en-US')} ms`;
  return m.value.toFixed(3);
}

const mark = (v: boolean | null | undefined): string =>
  v === null || v === undefined ? '–' : v ? '✅' : '❌';
const esc = (s: string): string => s.replace(/\|/g, '\\|').replace(/\n+/g, ' ');
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function metricsTable(metrics: readonly Metric[]): string {
  return [
    '| Group | Metric | Value | n | What it measures |',
    '|---|---|---:|---:|---|',
    ...metrics.map((m) => `| ${m.group} | ${m.name} | ${formatMetric(m)} | ${m.n} | ${m.help} |`),
  ].join('\n');
}

export function renderReport(run: EvalRun): string {
  const synthetic = /demo|fake/.test(`${run.llm} ${run.embedder}`);
  const lines: string[] = [
    `# Eval report — ${run.startedAt.slice(0, 16).replace('T', ' ')} UTC`,
    '',
    `| | |`,
    `|---|---|`,
    `| LLM | \`${run.llm}\` |`,
    `| Embeddings | \`${run.embedder}\` |`,
    `| Questions | ${run.results.length} |`,
    `| Commit | \`${run.commit}\` |`,
    `| Duration | ${run.durationS.toFixed(1)} s |`,
    '',
  ];
  if (synthetic) {
    lines.push(
      '> **Not a quality measurement.** This run used the keyless demo planner and/or the hashed',
      '> bag-of-words embedder. It checks that the pipeline and the harness work end to end; rerun',
      '> with `LLM_PROVIDER=anthropic|openai` and `EMBEDDING_PROVIDER=openai` for meaningful numbers.',
      '',
    );
  }
  if (run.agentSkippedReason) lines.push(`> Agent metrics skipped: ${run.agentSkippedReason}`, '');

  lines.push('## Summary', '', metricsTable(run.metrics), '');

  const withRetrieval = run.results.filter((r) => r.retrieval);
  if (withRetrieval.length > 0) {
    lines.push(
      '## Retrieval',
      '',
      '| id | rank (doc) | rank (page) | top 3 retrieved |',
      '|---|---:|---:|---|',
    );
    for (const r of withRetrieval) {
      const ret = r.retrieval;
      if (!ret) continue;
      lines.push(
        `| ${r.id} | ${ret.rank ?? '—'} | ${ret.hasPageTargets ? (ret.pageRank ?? '—') : ''} | ${esc(ret.top.slice(0, 3).join('; '))} |`,
      );
    }
    lines.push('');
  }

  const withAgent = run.results.filter((r) => r.agent);
  if (withAgent.length > 0) {
    lines.push(
      '## Agent',
      '',
      '| id | expected source cited | citation precision | SQL rows correct | answer correct | declined | unverified cites | steps | latency |',
      '|---|:-:|---:|:-:|:-:|:-:|---:|---:|---:|',
    );
    for (const r of withAgent) {
      const a = r.agent;
      if (!a) continue;
      const declined = r.category === 'unanswerable' ? mark(a.refused) : a.refused ? '⚠️' : '';
      lines.push(
        `| ${r.id} | ${mark(a.citedExpected)} | ${a.citationPrecision === null ? '–' : a.citationPrecision.toFixed(2)} | ${mark(a.sqlResultMatch)} | ${mark(a.answerMatch)} | ${declined} | ${a.unverified.length || ''} | ${a.toolSteps} | ${a.latencyMs} ms |`,
      );
    }
    lines.push('', '⚠️ = an answerable question was declined.', '');

    const failures = withAgent.filter(
      (r) =>
        r.agent?.error ||
        r.agent?.citedExpected === false ||
        r.agent?.answerMatch === false ||
        (r.category === 'unanswerable' ? !r.agent?.refused : r.agent?.refused),
    );
    if (failures.length > 0) {
      lines.push('## Misses', '');
      for (const r of failures) {
        const a = r.agent;
        if (!a) continue;
        lines.push(`### ${r.id} (${r.category})`, '', `**Q:** ${r.question}`, '');
        if (r.expectedValues.length > 0) {
          lines.push(
            `**Expected values:** ${r.expectedValues.map((v) => `${v.column} = ${JSON.stringify(v.value)}`).join(', ')}`,
            '',
          );
        }
        if (a.error) lines.push(`**Error:** ${a.error}`, '');
        lines.push(`**Answer:** ${esc(clip(a.answer, 600))}`, '');
      }
    }
  }
  return lines.join('\n');
}
