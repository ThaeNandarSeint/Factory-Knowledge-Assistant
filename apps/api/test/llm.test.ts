import { describe, expect, it } from 'vitest';
import { checkCitations, parseCitationLabel } from '../src/agent/citations.js';
import { mapStopReason, toAnthropicMessages, toAnthropicTools } from '../src/llm/anthropic.js';
import { composeAnswer, detectStation, DemoProvider, templateSql } from '../src/llm/demo.js';
import { accumulateToolCallDelta, toOpenAiMessages } from '../src/llm/openai.js';
import { createProvider, DEFAULT_MODELS } from '../src/llm/provider.js';
import { parseToolArguments, type ChatMessage } from '../src/llm/types.js';
import { guardSql } from '../src/sql/guard.js';
import { searchResult } from './helpers/fakes.js';

const history: ChatMessage[] = [
  { role: 'user', content: 'q' },
  {
    role: 'assistant',
    content: 'Let me check.',
    toolCalls: [{ id: 't1', name: 'get_db_schema', input: {} }],
  },
  {
    role: 'tool_results',
    results: [
      { toolCallId: 't1', name: 'get_db_schema', content: 'schema', isError: false },
      { toolCallId: 't2', name: 'search_docs', content: '{"error":"x"}', isError: true },
    ],
  },
];

describe('Anthropic mapping', () => {
  it('rebuilds text + tool_use blocks and groups all tool results in one user message', () => {
    const msgs = toAnthropicMessages(history);
    expect(msgs).toHaveLength(3);
    expect(msgs[1]).toEqual({
      role: 'assistant',
      content: [
        { type: 'text', text: 'Let me check.' },
        { type: 'tool_use', id: 't1', name: 'get_db_schema', input: {} },
      ],
    });
    expect(msgs[2]).toEqual({
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 't1', content: 'schema', is_error: false },
        { type: 'tool_result', tool_use_id: 't2', content: '{"error":"x"}', is_error: true },
      ],
    });
  });

  it('replays native content blocks (thinking, fallback) unchanged', () => {
    const native = [
      { type: 'thinking', thinking: '', signature: 'sig' },
      { type: 'tool_use', id: 't1', name: 'x', input: {} },
    ];
    const [msg] = toAnthropicMessages([
      { role: 'assistant', content: '', toolCalls: [], native, nativeProvider: 'anthropic' },
    ]);
    expect(msg?.content).toBe(native);
  });

  it('enables eager input streaming on every tool', () => {
    const [tool] = toAnthropicTools([
      { name: 'a', description: 'd', parameters: { type: 'object', properties: {} } },
    ]);
    expect(tool).toMatchObject({
      name: 'a',
      eager_input_streaming: true,
      input_schema: { type: 'object' },
    });
  });

  it('maps stop reasons', () => {
    expect(
      ['end_turn', 'tool_use', 'max_tokens', 'refusal', 'pause_turn'].map(mapStopReason),
    ).toEqual(['end', 'tool_use', 'max_tokens', 'refusal', 'other']);
  });
});

describe('OpenAI mapping', () => {
  it('maps system, assistant tool_calls and one tool message per result', () => {
    const msgs = toOpenAiMessages('sys', history);
    expect(msgs.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'tool']);
    expect(msgs[2]).toMatchObject({
      tool_calls: [
        { id: 't1', type: 'function', function: { name: 'get_db_schema', arguments: '{}' } },
      ],
    });
  });

  it('accumulates streamed tool-call fragments by index', () => {
    const acc = new Map<number, { id: string; name: string; args: string }>();
    accumulateToolCallDelta(acc, {
      index: 0,
      id: 'c1',
      function: { name: 'search_docs', arguments: '{"qu' },
    });
    accumulateToolCallDelta(acc, {
      index: 1,
      id: 'c2',
      function: { name: 'get_db_schema', arguments: '{}' },
    });
    accumulateToolCallDelta(acc, { index: 0, function: { arguments: 'ery":"x"}' } });
    expect(acc.get(0)).toEqual({ id: 'c1', name: 'search_docs', args: '{"query":"x"}' });
    expect(parseToolArguments(acc.get(0)?.args ?? '')).toEqual({ query: 'x' });
  });

  it('keeps invalid JSON visible instead of throwing', () => {
    expect(parseToolArguments('{"a":')).toEqual({ __invalid_json: '{"a":' });
    expect(parseToolArguments('')).toEqual({});
  });
});

describe('createProvider', () => {
  const base = { LLM_EFFORT: 'medium' as const };

  it('explains a missing key', () => {
    expect(() => createProvider({ ...base, LLM_PROVIDER: 'anthropic' })).toThrow(
      /ANTHROPIC_API_KEY/,
    );
    expect(() => createProvider({ ...base, LLM_PROVIDER: 'openai' })).toThrow(/OPENAI_API_KEY/);
  });

  it('uses per-provider default models', () => {
    expect(
      createProvider({ ...base, LLM_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'k' }).model,
    ).toBe(DEFAULT_MODELS.anthropic);
    expect(
      createProvider({ ...base, LLM_PROVIDER: 'openai', OPENAI_API_KEY: 'k', LLM_MODEL: 'gpt-x' })
        .model,
    ).toBe('gpt-x');
    expect(createProvider({ ...base, LLM_PROVIDER: 'demo' }).name).toBe('demo');
  });
});

describe('citations', () => {
  it('parses page, page-range and section labels', () => {
    expect(parseCitationLabel('SOP-X Title, p. 2')).toEqual({
      title: 'SOP-X Title',
      pages: [2, 2],
      section: null,
    });
    expect(parseCitationLabel('SOP-X Title, pp. 1–3')).toEqual({
      title: 'SOP-X Title',
      pages: [1, 3],
      section: null,
    });
    expect(parseCitationLabel('WI-X Rework, § Steps')).toEqual({
      title: 'WI-X Rework',
      pages: null,
      section: 'Steps',
    });
  });

  it('verifies overlapping pages and ignores non-citation brackets', () => {
    const sources = [searchResult({ pageStart: 1, pageEnd: 2 })];
    const { citations, unverified } = checkCitations(
      'A [SOP-ST4-001 Optical Specification Test, p. 2]. B [SOP-ST4-001 Optical Specification Test, p. 2]. [optional] [SOP-ST4-001 Optical Specification Test, p. 3]',
      sources,
    );
    expect(citations).toHaveLength(1); // duplicates collapse
    expect(unverified).toEqual(['SOP-ST4-001 Optical Specification Test, p. 3']);
  });

  it('verifies Markdown section citations', () => {
    const md = searchResult({
      title: 'WI-ST3-002 Fiber Alignment Rework',
      mimeType: 'text/markdown',
      pageStart: 1,
      pageEnd: 1,
      citation: '[WI-ST3-002 Fiber Alignment Rework, § Steps]',
    });
    const { citations } = checkCitations('Do it [WI-ST3-002 Fiber Alignment Rework, § Steps].', [
      md,
    ]);
    expect(citations[0]).toMatchObject({ page: null, mimeType: 'text/markdown' });
  });
});

describe('demo provider', () => {
  it('detects stations', () => {
    expect(detectStation('What was FPY at station 2 yesterday?')).toBe('ST2');
    expect(detectStation('ST4 defects')).toBe('ST4');
    expect(detectStation('the whole line')).toBeNull();
  });

  it('produces template SQL that passes the guard', () => {
    for (const q of [
      'What was FPY at station 2 yesterday?',
      'Top defects at ST4 this week',
      'throughput at station 1',
    ]) {
      const sql = templateSql(q, detectStation(q));
      expect(sql, q).not.toBeNull();
      expect(guardSql(sql ?? '').ok, sql ?? '').toBe(true);
    }
  });

  it('plans SQL + docs for a mixed question, then answers from results', async () => {
    const demo = new DemoProvider();
    const q = 'Station 4 had many SPEC_FAIL defects this week - what does the SOP say to check?';
    const plan = await demo.complete(
      { system: '', tools: [], allowTools: true, messages: [{ role: 'user', content: q }] },
      () => undefined,
    );
    expect(plan.toolCalls.map((c) => c.name)).toEqual(['query_factory_db', 'search_docs']);

    const answer = composeAnswer([
      {
        name: 'query_factory_db',
        content: JSON.stringify({
          row_count: 1,
          rows: [{ defect_code: 'SPEC_FAIL', defects: 77 }],
        }),
      },
      {
        name: 'search_docs',
        content: JSON.stringify({
          retrieval_quality: 'good',
          results: [{ citation: '[SOP-ST4-001 X, p. 2]', content: 'Re-clean. Then retest.' }],
        }),
      },
    ]);
    expect(answer).toContain('SPEC_FAIL');
    expect(answer).toContain('[SOP-ST4-001 X, p. 2]');
    expect(answer).toMatch(/Demo mode/);
  });
});

describe('demo relevantSentences', () => {
  it('skips the title block and picks the sentence that matches the question', async () => {
    const { relevantSentences } = await import('../src/llm/demo.js');
    const content =
      'SOP-ST4-001 Field Value Document SOP-ST4-001 Revision E. Purpose of this procedure is testing. ' +
      'Replace the test jumper after 500 matings. Inspect the end-face first.';
    expect(relevantSentences(content, 'When should the test jumper be replaced?')).toBe(
      'Replace the test jumper after 500 matings. Inspect the end-face first.',
    );
  });
});
