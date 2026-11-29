/**
 * Keyless demo "LLM": a deterministic rule-based planner that drives the same tools and SSE
 * events as a real model, so the UI and the pipeline can be exercised without an API key.
 * It understands only a few question shapes and composes answers from templates. It is
 * clearly labelled in its output and is not used for evaluation.
 */
import type {
  ChatMessage,
  LlmProvider,
  LlmRequest,
  LlmStreamEvent,
  LlmTurn,
  ToolCall,
} from './types.js';

const SQL_INTENT =
  /\b(fpy|yield|how many|count|rate|trend|throughput|spike|top|most|yesterday|today|this week|last week|last \d+ days)\b/i;
const DOC_INTENT =
  /\b(procedure|sop|instruction|how (do|to|should)|what should|check|rework|steps?|why|root cause|who|limit|spec)\b/i;

export function detectStation(text: string): string | null {
  const m = /\bST\s?([1-6])\b|\bstation\s*#?\s*([1-6])\b/i.exec(text);
  const n = m?.[1] ?? m?.[2];
  return n ? `ST${n}` : null;
}

/** A small set of templated queries for the demo questions. */
export function templateSql(question: string, station: string | null): string | null {
  const st = station ? `station_code = '${station}'` : null;
  if (/\b(fpy|first[- ]pass|yield)\b/i.test(question)) {
    const day = /yesterday/i.test(question) ? 'day = current_date - 1' : 'day >= current_date - 7';
    return `SELECT day, station_code, units_tested, units_passed_first, fpy FROM v_fpy_daily WHERE ${[day, st].filter(Boolean).join(' AND ')} ORDER BY day DESC, station_code`;
  }
  if (/\bdefects?\b|SPEC_FAIL|[A-Z]+_[A-Z]+/.test(question)) {
    return `SELECT defect_code, count(*) AS defects FROM v_defects WHERE ${[`detected_at >= now() - interval '7 days'`, st].filter(Boolean).join(' AND ')} GROUP BY defect_code ORDER BY defects DESC`;
  }
  if (/\bthroughput|how many units\b/i.test(question)) {
    return `SELECT day, station_code, units_processed, rework_count FROM v_station_throughput WHERE ${['day >= current_date - 7', st].filter(Boolean).join(' AND ')} ORDER BY day DESC`;
  }
  return null;
}

interface SearchPayload {
  retrieval_quality: string;
  results: { citation: string; content: string }[];
}
interface SqlPayload {
  rows?: Record<string, unknown>[];
  row_count?: number;
  error?: string;
}

const lastUserQuestion = (messages: readonly ChatMessage[]): string => {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m?.role === 'user') return m.content;
  }
  return '';
};

/** Tool results produced since the last user message. */
function currentToolResults(messages: readonly ChatMessage[]): { name: string; content: string }[] {
  const out: { name: string; content: string }[] = [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (!m || m.role === 'user') break;
    if (m.role === 'tool_results')
      out.unshift(...m.results.map((r) => ({ name: r.name, content: r.content })));
  }
  return out;
}

const words = (text: string): Set<string> =>
  new Set(
    (text.toLowerCase().match(/[a-z0-9_]{4,}/g) ?? []).filter(
      (w) => !['what', 'does', 'this', 'that', 'with', 'should'].includes(w),
    ),
  );

/**
 * The passage's most relevant sentence (most words shared with the question) plus the next one.
 * Lines from the document title block ("Field Value Document …") are skipped.
 */
export function relevantSentences(content: string, question: string): string {
  const q = words(question);
  const sentences = (content.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+/g) ?? [content])
    .map((x) => x.trim())
    .filter((x) => x.length > 20 && !/Field Value|SYNTHETIC DOCUMENT/i.test(x));
  if (sentences.length === 0) return content.slice(0, 200).trim();
  let best = 0;
  let bestScore = -1;
  sentences.forEach((sentence, i) => {
    const score = [...words(sentence)].filter((w) => q.has(w)).length;
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return sentences.slice(best, best + 2).join(' ');
}

function formatRows(rows: readonly Record<string, unknown>[]): string {
  return rows
    .slice(0, 8)
    .map(
      (r) =>
        `- ${Object.entries(r)
          .map(
            ([k, v]) =>
              `${k}: ${k === 'fpy' && typeof v === 'number' ? `${(v * 100).toFixed(1)} %` : String(v)}`,
          )
          .join(', ')}`,
    )
    .join('\n');
}

export function composeAnswer(
  results: readonly { name: string; content: string }[],
  question = '',
): string {
  const parts: string[] = [
    '_(Demo mode: answer assembled from tool results by rules, not by an LLM.)_',
    '',
  ];
  const sql = results
    .filter((r) => r.name === 'query_factory_db')
    .map((r) => JSON.parse(r.content) as SqlPayload);
  const docs = results
    .filter((r) => r.name === 'search_docs')
    .map((r) => JSON.parse(r.content) as SearchPayload);

  for (const s of sql) {
    if (s.error) parts.push(`The production data could not be retrieved: ${s.error}`);
    else if (!s.rows?.length)
      parts.push('The production database returned no rows for that question.');
    else
      parts.push(
        `From the production database (${s.row_count} row${s.row_count === 1 ? '' : 's'}):`,
        formatRows(s.rows),
      );
    parts.push('');
  }
  for (const d of docs) {
    if (d.retrieval_quality !== 'good' || d.results.length === 0) {
      parts.push(
        "I couldn't find a document that clearly answers this. Please check with the shift lead or Quality Engineering.",
      );
      continue;
    }
    parts.push('From the documents:');
    for (const r of d.results.slice(0, 3))
      parts.push(`- ${relevantSentences(r.content, question)} ${r.citation}`);
  }
  return parts.join('\n').trim();
}

export class DemoProvider implements LlmProvider {
  readonly name = 'demo' as const;
  readonly model = 'demo-rules-v1';
  private counter = 0;

  async complete(request: LlmRequest, onEvent: (e: LlmStreamEvent) => void): Promise<LlmTurn> {
    const question = lastUserQuestion(request.messages);
    const results = currentToolResults(request.messages);
    const usage = { inputTokens: 0, outputTokens: 0 };

    if (results.length === 0 && request.allowTools) {
      const station = detectStation(question);
      const calls: ToolCall[] = [];
      const sql = SQL_INTENT.test(question) ? templateSql(question, station) : null;
      if (sql) calls.push(this.call('query_factory_db', { sql, purpose: 'demo template query' }));
      if (!sql || DOC_INTENT.test(question)) {
        calls.push(this.call('search_docs', { query: question, ...(station ? { station } : {}) }));
      }
      return { text: '', toolCalls: calls, stopReason: 'tool_use', usage, model: this.model };
    }

    const answer = composeAnswer(results, question);
    // Stream word by word so the UI's streaming path is exercised.
    for (const piece of answer.match(/\S+\s*/g) ?? []) onEvent({ type: 'text_delta', text: piece });
    return { text: answer, toolCalls: [], stopReason: 'end', usage, model: this.model };
  }

  private call(name: string, input: Record<string, unknown>): ToolCall {
    this.counter += 1;
    return { id: `demo_${this.counter}`, name, input };
  }
}
