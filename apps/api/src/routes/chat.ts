import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { z } from 'zod';
import { runAgent, type AgentEvent } from '../agent/agent.js';
import type { ToolContext } from '../agent/tools/types.js';
import type { LlmProvider } from '../llm/types.js';

export interface ChatDeps {
  /** null when the LLM is not configured; /chat then answers 503 with `unavailableReason`. */
  provider: LlmProvider | null;
  unavailableReason?: string;
  /** Fresh tool context per request (per-request SQL retry budget). */
  createToolContext: () => ToolContext;
  corsOrigin: string;
}

const HEARTBEAT_MS = 15_000;

const bodySchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().trim().min(1).max(8_000),
      }),
    )
    .min(1)
    .max(30)
    .refine((m) => m[m.length - 1]?.role === 'user', 'the last message must be from the user'),
});

export type ChatRequestBody = z.infer<typeof bodySchema>;

/** Server-sent events: `meta`, then the agent's events (`step`, `text`, `tool_call`, `tool_result`, `done`), or `error`. */
export type ChatStreamEvent =
  | { type: 'meta'; provider: string; model: string }
  | AgentEvent
  | { type: 'error'; message: string };

export const formatSse = (event: ChatStreamEvent): string =>
  `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;

function openStream(reply: FastifyReply, corsOrigin: string): (event: ChatStreamEvent) => void {
  reply.hijack();
  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // disable proxy buffering (nginx)
    'Access-Control-Allow-Origin': corsOrigin,
    Vary: 'Origin',
  });
  return (event) => {
    if (!reply.raw.writableEnded) reply.raw.write(formatSse(event));
  };
}

export const chatRoutes: FastifyPluginAsync<ChatDeps> = async (app, deps) => {
  app.post('/chat', async (request, reply) => {
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'invalid request', issues: parsed.error.issues.map((i) => i.message) });
    }
    if (!deps.provider) {
      return reply
        .code(503)
        .send({ error: deps.unavailableReason ?? 'LLM provider is not configured' });
    }
    const provider = deps.provider;

    const send = openStream(reply, deps.corsOrigin);
    const abort = new AbortController();
    // The response closes early only if the client went away; stop the agent then.
    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) abort.abort();
    });
    const heartbeat = setInterval(() => {
      if (!reply.raw.writableEnded) reply.raw.write(': ping\n\n');
    }, HEARTBEAT_MS);

    const started = performance.now();
    send({ type: 'meta', provider: provider.name, model: provider.model });
    try {
      const result = await runAgent({
        provider,
        ctx: deps.createToolContext(),
        history: parsed.data.messages,
        emit: send,
        signal: abort.signal,
      });
      request.log.info(
        {
          toolSteps: result.toolSteps,
          stopReason: result.stopReason,
          citations: result.citations.length,
          unverifiedCitations: result.unverifiedCitations.length,
          tokens: result.usage,
          ms: Math.round(performance.now() - started),
        },
        'chat completed',
      );
    } catch (err) {
      if (!abort.signal.aborted) {
        request.log.error({ err }, 'chat failed');
        send({ type: 'error', message: err instanceof Error ? err.message : 'unexpected error' });
      }
    } finally {
      clearInterval(heartbeat);
      reply.raw.end();
    }
  });
};
