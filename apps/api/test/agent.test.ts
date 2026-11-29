import { describe, expect, it } from 'vitest';
import { MAX_TOOL_STEPS, runAgent, type AgentEvent } from '../src/agent/agent.js';
import { BASE_SYSTEM_PROMPT } from '../src/agent/prompts.js';
import { MAX_SQL_FAILURES } from '../src/agent/tools/queryFactoryDb.js';
import {
  call,
  fakeContext,
  ScriptedProvider,
  searchResult,
  sqlError,
  sqlOk,
} from './helpers/fakes.js';

async function run(
  provider: ScriptedProvider,
  ctx = fakeContext(),
  question = 'What should I check for SPEC_FAIL at ST4?',
) {
  const events: AgentEvent[] = [];
  const result = await runAgent({
    provider,
    ctx,
    history: [{ role: 'user', content: question }],
    emit: (e) => events.push(e),
    now: new Date('2026-11-29T08:00:00Z'),
  });
  return { result, events, ctx };
}

const toolResults = (events: AgentEvent[]) =>
  events.filter((e): e is Extract<AgentEvent, { type: 'tool_result' }> => e.type === 'tool_result');

describe('runAgent', () => {
  it('runs a docs question: search → cited answer, with events in order', async () => {
    const provider = new ScriptedProvider([
      { toolCalls: [call('search_docs', { query: 'SPEC_FAIL what to check', station: 'ST4' })] },
      { text: 'Re-clean both end-faces first [SOP-ST4-001 Optical Specification Test, p. 2].' },
    ]);
    const { result, events, ctx } = await run(provider);

    expect(events.map((e) => e.type)).toEqual([
      'step',
      'tool_call',
      'tool_result',
      'step',
      'text',
      'done',
    ]);
    expect(ctx.searchCalls).toEqual([
      { query: 'SPEC_FAIL what to check', k: 5, filters: { stationCode: 'ST4' } },
    ]);
    expect(result.toolSteps).toBe(1);
    expect(result.citations).toHaveLength(1);
    expect(result.citations[0]).toMatchObject({ sourcePath: 'sops/SOP-ST4-001.pdf', page: 2 });
    expect(result.unverifiedCitations).toEqual([]);
    expect(result.usage).toEqual({ inputTokens: 20, outputTokens: 10 });
  });

  it("sends the system prompt, today's date and all three tool specs", async () => {
    const provider = new ScriptedProvider([{ text: 'hi' }]);
    await run(provider);
    const request = provider.requests[0];
    expect(request?.system.startsWith(BASE_SYSTEM_PROMPT)).toBe(true);
    expect(request?.system).toContain('2026-11-29');
    expect(request?.tools.map((t) => t.name)).toEqual([
      'search_docs',
      'get_db_schema',
      'query_factory_db',
    ]);
    expect(request?.tools[0]?.parameters).toMatchObject({ type: 'object', required: ['query'] });
    expect(request?.tools[0]?.parameters).not.toHaveProperty('$schema');
  });

  it('flags citations that do not match anything retrieved', async () => {
    const provider = new ScriptedProvider([
      { toolCalls: [call('search_docs', { query: 'jumper' })] },
      {
        text: 'See [SOP-ST4-001 Optical Specification Test, p. 7] and [SOP-ST9-999 Made Up, p. 1].',
      },
    ]);
    const { result } = await run(provider);
    expect(result.citations).toEqual([]);
    expect(result.unverifiedCitations).toEqual([
      'SOP-ST4-001 Optical Specification Test, p. 7',
      'SOP-ST9-999 Made Up, p. 1',
    ]);
  });

  it('feeds a SQL error back so the model can retry once', async () => {
    const provider = new ScriptedProvider([
      { toolCalls: [call('query_factory_db', { sql: 'SELECT x FROM v_fpy_daily' })] },
      { toolCalls: [call('query_factory_db', { sql: 'SELECT fpy FROM v_fpy_daily' })] },
      { text: 'FPY was 96.0 %.' },
    ]);
    const ctx = fakeContext({ sql: [sqlError(), sqlOk()] });
    const { result, events } = await run(provider, ctx);

    const [first, second] = toolResults(events);
    expect(first).toMatchObject({ ok: false, name: 'query_factory_db' });
    expect(second).toMatchObject({ ok: true });
    // The error and the retry instruction reached the model.
    const toolMsg = provider.requests[1]?.messages.at(-1);
    expect(toolMsg?.role).toBe('tool_results');
    if (toolMsg?.role === 'tool_results') {
      expect(toolMsg.results[0]?.isError).toBe(true);
      expect(toolMsg.results[0]?.content).toMatch(/does not exist.*once more/);
    }
    expect(result.answer).toBe('FPY was 96.0 %.');
  });

  it('stops executing SQL after the retry budget is used', async () => {
    const provider = new ScriptedProvider([
      { toolCalls: [call('query_factory_db', { sql: 'SELECT a' })] },
      { toolCalls: [call('query_factory_db', { sql: 'SELECT b' })] },
      { toolCalls: [call('query_factory_db', { sql: 'SELECT c' })] },
      { text: 'The data could not be retrieved.' },
    ]);
    const ctx = fakeContext({ sql: [sqlError()] });
    const { events } = await run(provider, ctx);
    expect(ctx.sqlCalls).toHaveLength(MAX_SQL_FAILURES);
    expect(toolResults(events).at(-1)?.summary).toMatch(/retry budget/);
  });

  it('returns validation errors for bad tool arguments and unknown tools', async () => {
    const provider = new ScriptedProvider([
      { toolCalls: [call('search_docs', { query: 'x', station: 'ST9' }), call('drop_tables', {})] },
      { text: 'Sorry.' },
    ]);
    const { events, ctx } = await run(provider);
    const [bad, unknown] = toolResults(events);
    expect(bad).toMatchObject({ ok: false });
    expect(bad?.summary).toMatch(/invalid arguments for search_docs/);
    expect(unknown?.summary).toMatch(/unknown tool "drop_tables"/);
    expect(ctx.searchCalls).toHaveLength(0);
  });

  it('turns tool exceptions into error results instead of crashing', async () => {
    const provider = new ScriptedProvider([
      { toolCalls: [call('search_docs', { query: 'abc' })] },
      { text: 'ok' },
    ]);
    const ctx = fakeContext();
    ctx.search = async () => {
      throw new Error('db down');
    };
    const { events } = await run(provider, ctx);
    expect(toolResults(events)[0]?.summary).toBe('search_docs failed: db down');
  });

  it(`allows at most ${MAX_TOOL_STEPS} tool steps, then forces a text answer`, async () => {
    const provider = new ScriptedProvider([
      (req) =>
        req.allowTools
          ? { toolCalls: [call('get_db_schema', {})] }
          : { text: 'Best answer with what I have.' },
    ]);
    const { result } = await run(provider);
    expect(result.toolSteps).toBe(MAX_TOOL_STEPS);
    expect(provider.requests).toHaveLength(MAX_TOOL_STEPS + 1);
    expect(provider.requests.at(-1)?.allowTools).toBe(false);
    expect(result.answer).toBe('Best answer with what I have.');
  });

  it('does not run tools requested after the step limit', async () => {
    const provider = new ScriptedProvider([
      { toolCalls: [call('query_factory_db', { sql: 'SELECT 1' })] },
    ]);
    const ctx = fakeContext();
    const { result } = await run(provider, ctx);
    expect(result.stopReason).toBe('max_steps');
    expect(ctx.sqlCalls).toHaveLength(MAX_TOOL_STEPS);
  });

  it('never runs tools from a refused or truncated turn', async () => {
    for (const stopReason of ['refusal', 'max_tokens'] as const) {
      const provider = new ScriptedProvider([
        { stopReason, toolCalls: [call('query_factory_db', { sql: 'SELECT 1' })] },
      ]);
      const ctx = fakeContext();
      const { result } = await run(provider, ctx);
      expect(ctx.sqlCalls).toHaveLength(0);
      expect(result.stopReason).toBe(stopReason);
    }
    const { result } = await run(new ScriptedProvider([{ stopReason: 'refusal' }]));
    expect(result.answer).toMatch(/can't help/);
  });

  it('keeps the provider-native turn for replay and passes prior history through', async () => {
    const provider = new ScriptedProvider([
      {
        toolCalls: [call('get_db_schema', {})],
        native: [{ type: 'thinking', thinking: '', signature: 's' }],
      },
      { text: 'done' },
    ]);
    const events: AgentEvent[] = [];
    await runAgent({
      provider,
      ctx: fakeContext(),
      history: [
        { role: 'user', content: 'first question' },
        { role: 'assistant', content: 'first answer' },
        { role: 'user', content: 'follow-up' },
      ],
      emit: (e) => events.push(e),
    });
    const second = provider.requests[1]?.messages ?? [];
    expect(second.slice(0, 3).map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    const replayed = second[3];
    expect(replayed).toMatchObject({ role: 'assistant', nativeProvider: 'scripted' });
    if (replayed?.role === 'assistant')
      expect(replayed.native).toEqual([{ type: 'thinking', thinking: '', signature: 's' }]);
  });

  it('stops when aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      runAgent({
        provider: new ScriptedProvider([{ text: 'x' }]),
        ctx: fakeContext(),
        history: [{ role: 'user', content: 'q' }],
        emit: () => undefined,
        signal: controller.signal,
      }),
    ).rejects.toThrow();
  });

  it('marks retrieval quality for the model when the retrievers disagree', async () => {
    const provider = new ScriptedProvider([
      { toolCalls: [call('search_docs', { query: 'coffee machine' })] },
      { text: "I don't know." },
    ]);
    const ctx = fakeContext({ search: [searchResult({ keywordRank: null, vectorRank: 1 })] });
    const { events } = await run(provider, ctx);
    expect(toolResults(events)[0]?.summary).toMatch(/weak match/);
    const msg = provider.requests[1]?.messages.at(-1);
    if (msg?.role === 'tool_results')
      expect(msg.results[0]?.content).toMatch(/"retrieval_quality":"weak"/);
  });
});
