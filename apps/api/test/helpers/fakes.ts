import type { ToolContext } from '../../src/agent/tools/types.js';
import type {
  LlmProvider,
  LlmRequest,
  LlmStreamEvent,
  LlmTurn,
  ToolCall,
} from '../../src/llm/types.js';
import type { SearchResult } from '../../src/retrieval/hybridSearch.js';
import type { QueryOutcome } from '../../src/sql/executor.js';

type Step = Partial<LlmTurn> | ((request: LlmRequest) => Partial<LlmTurn>);

/** Replays a fixed script of model turns and records every request it receives. */
export class ScriptedProvider implements LlmProvider {
  readonly name = 'scripted' as const;
  readonly model = 'scripted-1';
  readonly requests: LlmRequest[] = [];

  constructor(private readonly script: Step[]) {}

  async complete(request: LlmRequest, onEvent: (e: LlmStreamEvent) => void): Promise<LlmTurn> {
    // Snapshot: the agent keeps appending to the same array.
    this.requests.push({ ...request, messages: [...request.messages] });
    const step = this.script[Math.min(this.requests.length - 1, this.script.length - 1)];
    const partial = typeof step === 'function' ? step(request) : (step ?? {});
    const turn: LlmTurn = {
      text: '',
      toolCalls: [],
      stopReason: partial.toolCalls?.length ? 'tool_use' : 'end',
      usage: { inputTokens: 10, outputTokens: 5 },
      model: this.model,
      ...partial,
    };
    if (turn.text) onEvent({ type: 'text_delta', text: turn.text });
    return turn;
  }
}

let callId = 0;
export const call = (name: string, input: unknown): ToolCall => ({
  id: `call_${++callId}`,
  name,
  input,
});

export function searchResult(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    chunkId: '1',
    docId: 'doc-st4',
    title: 'SOP-ST4-001 Optical Specification Test',
    docType: 'sop',
    stationCode: 'ST4',
    sourcePath: 'sops/SOP-ST4-001.pdf',
    mimeType: 'application/pdf',
    sectionHeading: '8. SPEC_FAIL troubleshooting: what to check',
    pageStart: 2,
    pageEnd: 2,
    content: 'Re-clean and inspect both the module connector and the test jumper end-face.',
    snippet: 'Re-clean and inspect both end-faces.',
    score: 0.03,
    vectorRank: 1,
    keywordRank: 1,
    citation: '[SOP-ST4-001 Optical Specification Test, p. 2]',
    ...overrides,
  };
}

export const sqlOk = (rows: Record<string, string | number>[] = [{ fpy: 0.96 }]): QueryOutcome => ({
  ok: true,
  originalSql: 'SELECT 1',
  sql: 'SELECT 1 LIMIT 200',
  columns: Object.keys(rows[0] ?? {}).map((name) => ({ name, type: 'numeric' })),
  rows,
  rowCount: rows.length,
  truncated: false,
  relations: ['v_fpy_daily'],
  durationMs: 3,
});

export const sqlError = (error = 'column "x" does not exist'): QueryOutcome => ({
  ok: false,
  originalSql: 'SELECT x',
  stage: 'database',
  code: 'sql_error',
  error,
});

export interface FakeContext extends ToolContext {
  sqlCalls: string[];
  searchCalls: unknown[];
}

export function fakeContext(
  opts: { search?: SearchResult[]; sql?: QueryOutcome[] } = {},
): FakeContext {
  const sqlQueue = [...(opts.sql ?? [sqlOk()])];
  const ctx: FakeContext = {
    sqlCalls: [],
    searchCalls: [],
    state: { sqlFailures: 0 },
    async search(request) {
      ctx.searchCalls.push(request);
      return opts.search ?? [searchResult()];
    },
    async runSql(sql) {
      ctx.sqlCalls.push(sql);
      return sqlQueue.length > 1 ? (sqlQueue.shift() ?? sqlOk()) : (sqlQueue[0] ?? sqlOk());
    },
  };
  return ctx;
}
