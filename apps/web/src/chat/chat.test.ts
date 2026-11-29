import { describe, expect, it } from 'vitest';
import { parseBlock, SseParser } from '../api/sse';
import type { ChatEvent } from '../api/types';
import { formatCell } from '../components/SqlResultTable';
import { parseBlocks, parseInline } from './markdown';
import { chatReducer, toHistory, visibleText, type AssistantTurn, type Turn } from './state';

describe('SseParser', () => {
  it('handles events split across chunks, multi-line data and heartbeats', () => {
    const p = new SseParser();
    expect(p.push('event: meta\ndata: {"a"')).toEqual([]);
    expect(p.push(':1}\n\n: ping\n\nevent: text\ndata: line1\ndata: line2\n\n')).toEqual([
      { event: 'meta', data: '{"a":1}' },
      { event: 'text', data: 'line1\nline2' },
    ]);
  });

  it('normalises CRLF and defaults the event name', () => {
    expect(new SseParser().push('data: x\r\n\r\n')).toEqual([{ event: 'message', data: 'x' }]);
    expect(parseBlock(': comment only')).toBeNull();
  });
});

describe('markdown', () => {
  it('parses lists, headings, tables and paragraphs', () => {
    const blocks = parseBlocks(
      '## Steps\n1. Clean\n2. Inspect\n   the jumper\n\nText line\n\n| a | b |\n|---|---|\n| 1 | 2 |',
    );
    expect(blocks).toEqual([
      { kind: 'heading', level: 2, text: 'Steps' },
      { kind: 'list', ordered: true, items: ['Clean', 'Inspect the jumper'] },
      { kind: 'paragraph', text: 'Text line' },
      { kind: 'table', header: ['a', 'b'], rows: [['1', '2']] },
    ]);
  });

  it('recognises citations, bold, italic and code but not ordinary brackets', () => {
    expect(
      parseInline('**Clean** the `TF-04B` jumper [SOP-ST4-001 X, p. 2] [optional] _now_'),
    ).toEqual([
      { kind: 'bold', value: 'Clean' },
      { kind: 'text', value: ' the ' },
      { kind: 'code', value: 'TF-04B' },
      { kind: 'text', value: ' jumper ' },
      { kind: 'cite', value: 'SOP-ST4-001 X, p. 2' },
      { kind: 'text', value: ' [optional] ' },
      { kind: 'italic', value: 'now' },
    ]);
  });

  it('does not treat defect codes with underscores as italics', () => {
    expect(parseInline('SPEC_FAIL and TX_POWER_LOW')).toEqual([
      { kind: 'text', value: 'SPEC_FAIL and TX_POWER_LOW' },
    ]);
  });
});

describe('chat state', () => {
  const run = (events: ChatEvent[]): AssistantTurn => {
    let turns: Turn[] = chatReducer([], {
      type: 'send',
      userId: 'u',
      assistantId: 'a',
      content: 'q?',
    });
    for (const event of events) turns = chatReducer(turns, { type: 'event', turnId: 'a', event });
    return turns[1] as AssistantTurn;
  };

  it('tracks streaming text per step and tool lifecycle', () => {
    const turn = run([
      { type: 'meta', provider: 'demo', model: 'm' },
      { type: 'step', step: 1, toolsAllowed: true },
      { type: 'text', step: 1, delta: 'Let me check.' },
      { type: 'tool_call', step: 1, id: 't1', name: 'get_db_schema', input: {} },
      { type: 'step', step: 2, toolsAllowed: true },
      { type: 'text', step: 2, delta: 'FPY ' },
      { type: 'text', step: 2, delta: 'was 97 %.' },
    ]);
    expect(turn.tools[0]?.status).toBe('running');
    expect(visibleText(turn)).toBe('FPY was 97 %.');
    expect(turn.provider).toBe('demo');
  });

  it('completes a tool and the turn', () => {
    const turn = run([
      { type: 'tool_call', step: 1, id: 't1', name: 'get_db_schema', input: {} },
      {
        type: 'tool_result',
        step: 1,
        id: 't1',
        name: 'get_db_schema',
        ok: true,
        summary: '4 views',
        durationMs: 1,
        data: { kind: 'schema' },
      },
      {
        type: 'done',
        answer: 'Final.',
        citations: [],
        unverifiedCitations: [],
        stopReason: 'end',
        toolSteps: 1,
        usage: { inputTokens: 1, outputTokens: 1 },
        model: 'm',
      },
    ]);
    expect(turn.tools[0]).toMatchObject({ status: 'ok', summary: '4 views' });
    expect(turn.status).toBe('done');
    expect(visibleText(turn)).toBe('Final.');
  });

  it('marks a stream that ended without done as failed, but never overwrites a finished turn', () => {
    let turns: Turn[] = chatReducer([], {
      type: 'send',
      userId: 'u',
      assistantId: 'a',
      content: 'q',
    });
    turns = chatReducer(turns, { type: 'fail', turnId: 'a', message: 'ended' });
    expect(turns[1]).toMatchObject({ status: 'error', error: 'ended' });
    turns = chatReducer(turns, { type: 'fail', turnId: 'a', message: 'again' });
    expect(turns[1]).toMatchObject({ error: 'ended' });
  });

  it('sends only questions and finished answers as history', () => {
    const turns: Turn[] = [
      { id: '1', role: 'user', content: 'q1' },
      { ...run([]), id: '2', status: 'done', answer: 'a1' },
      { id: '3', role: 'user', content: 'q2' },
      { ...run([]), id: '4', status: 'error', error: 'x' },
    ];
    expect(toHistory(turns)).toEqual([
      { role: 'user', content: 'q1' },
      { role: 'assistant', content: 'a1' },
      { role: 'user', content: 'q2' },
    ]);
  });
});

describe('formatCell', () => {
  it('formats ratios, numbers, timestamps and nulls', () => {
    expect(formatCell('fpy', 0.9732)).toBe('97.3 %');
    expect(formatCell('fail_rate', 0.05)).toBe('5.0 %');
    expect(formatCell('defects', 77)).toBe('77');
    expect(formatCell('detected_at', '2026-11-28T10:15:00.000Z')).toBe('2026-11-28 10:15:00 UTC');
    expect(formatCell('notes', null)).toBe('—');
  });
});
