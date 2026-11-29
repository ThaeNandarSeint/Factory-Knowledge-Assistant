import { describe, expect, it } from 'vitest';
import type { ChatStreamEvent } from '../src/routes/chat.js';
import { buildServer } from '../src/server.js';
import type { Queryable } from '../src/db/client.js';
import { call, fakeContext, ScriptedProvider } from './helpers/fakes.js';
import type { LlmProvider } from '../src/llm/types.js';

const db: Queryable = {
  query: async () => {
    throw new Error('not used');
  },
};
const config = { LOG_LEVEL: 'silent', CORS_ORIGIN: 'http://localhost:5173' } as const;

function parseSse(body: string): ChatStreamEvent[] {
  return body
    .split('\n\n')
    .filter((block) => block.startsWith('event:'))
    .map((block) => {
      const data = block.split('\n').find((l) => l.startsWith('data: '));
      return JSON.parse(data?.slice(6) ?? '{}') as ChatStreamEvent;
    });
}

async function server(provider: LlmProvider | null, unavailableReason?: string) {
  return buildServer({
    config,
    db,
    dbReadOnly: db,
    chat: {
      provider,
      ...(unavailableReason ? { unavailableReason } : {}),
      createToolContext: () => fakeContext(),
    },
  });
}

const ask = (content: string) => ({ messages: [{ role: 'user', content }] });

describe('POST /chat', () => {
  it('streams meta, agent events and done as SSE', async () => {
    const app = await server(
      new ScriptedProvider([
        { toolCalls: [call('search_docs', { query: 'end-face' })] },
        { text: 'Clean it [SOP-ST4-001 Optical Specification Test, p. 2].' },
      ]),
    );
    const res = await app.inject({ method: 'POST', url: '/chat', payload: ask('what to check?') });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    const events = parseSse(res.body);
    expect(events.map((e) => e.type)).toEqual([
      'meta',
      'step',
      'tool_call',
      'tool_result',
      'step',
      'text',
      'done',
    ]);
    expect(events[0]).toEqual({ type: 'meta', provider: 'scripted', model: 'scripted-1' });
    const done = events.at(-1);
    if (done?.type === 'done') expect(done.citations[0]?.page).toBe(2);
    expect(res.body).toMatch(/^event: meta\ndata: /);
  });

  it('rejects invalid bodies with 400', async () => {
    const app = await server(new ScriptedProvider([{ text: 'x' }]));
    for (const payload of [
      {},
      { messages: [] },
      { messages: [{ role: 'assistant', content: 'hi' }] },
      ask(' '),
    ]) {
      const res = await app.inject({ method: 'POST', url: '/chat', payload });
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
    }
  });

  it('answers 503 with the reason when no LLM is configured', async () => {
    const app = await server(null, 'LLM_PROVIDER=openai needs OPENAI_API_KEY');
    const res = await app.inject({ method: 'POST', url: '/chat', payload: ask('q') });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'LLM_PROVIDER=openai needs OPENAI_API_KEY' });
  });

  it('reports provider failures as an error event', async () => {
    const failing: LlmProvider = {
      name: 'scripted',
      model: 'x',
      complete: async () => {
        throw new Error('rate limited');
      },
    };
    const app = await server(failing);
    const res = await app.inject({ method: 'POST', url: '/chat', payload: ask('q') });
    expect(parseSse(res.body).at(-1)).toEqual({ type: 'error', message: 'rate limited' });
  });

  it('is not registered when chat deps are omitted', async () => {
    const app = await buildServer({ config, db, dbReadOnly: db });
    const res = await app.inject({ method: 'POST', url: '/chat', payload: ask('q') });
    expect(res.statusCode).toBe(404);
  });
});
