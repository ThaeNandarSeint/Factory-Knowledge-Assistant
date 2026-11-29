import type { ChatMessage, LlmProvider, StopReason, ToolResultMessage } from '../llm/types.js';
import type { SearchResult } from '../retrieval/hybridSearch.js';
import { checkCitations, type Citation } from './citations.js';
import { buildSystemPrompt } from './prompts.js';
import { getDbSchemaTool } from './tools/getDbSchema.js';
import { queryFactoryDbTool } from './tools/queryFactoryDb.js';
import { searchDocsTool } from './tools/searchDocs.js';
import {
  errorOutput,
  toToolSpec,
  type AgentTool,
  type ToolContext,
  type ToolData,
  type ToolOutput,
} from './tools/types.js';

export const MAX_TOOL_STEPS = 6;

export const DEFAULT_TOOLS: readonly AgentTool[] = [
  searchDocsTool,
  getDbSchemaTool,
  queryFactoryDbTool,
];

export interface HistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** Streamed to the client as SSE events (`event: <type>`). */
export type AgentEvent =
  | { type: 'step'; step: number; toolsAllowed: boolean }
  | { type: 'text'; step: number; delta: string }
  | { type: 'tool_call'; step: number; id: string; name: string; input: unknown }
  | {
      type: 'tool_result';
      step: number;
      id: string;
      name: string;
      ok: boolean;
      summary: string;
      durationMs: number;
      data: ToolData;
    }
  | {
      type: 'done';
      answer: string;
      citations: Citation[];
      unverifiedCitations: string[];
      stopReason: StopReason | 'max_steps';
      toolSteps: number;
      usage: { inputTokens: number; outputTokens: number };
      model: string;
    };

export interface AgentRunOptions {
  provider: LlmProvider;
  ctx: ToolContext;
  history: readonly HistoryMessage[];
  emit: (event: AgentEvent) => void;
  tools?: readonly AgentTool[];
  maxToolSteps?: number;
  signal?: AbortSignal;
  now?: Date;
}

export type AgentRunResult = Extract<AgentEvent, { type: 'done' }>;

const REFUSAL_TEXT = "I can't help with that request.";

async function runTool(
  tools: readonly AgentTool[],
  name: string,
  input: unknown,
  ctx: ToolContext,
): Promise<ToolOutput> {
  const tool = tools.find((t) => t.name === name);
  if (!tool)
    return errorOutput(`unknown tool "${name}"; available: ${tools.map((t) => t.name).join(', ')}`);
  const parsed = tool.schema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join('.') || '(args)'}: ${i.message}`)
      .join('; ');
    return errorOutput(`invalid arguments for ${name}: ${issues}`);
  }
  try {
    return await tool.run(parsed.data, ctx);
  } catch (err) {
    return errorOutput(`${name} failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Tool-calling loop. Each step is one model call; at most `maxToolSteps` steps may call tools,
 * after which the model is asked once more with tools disabled so it must answer with what it has.
 */
export async function runAgent(options: AgentRunOptions): Promise<AgentRunResult> {
  const { provider, ctx, emit, signal } = options;
  const tools = options.tools ?? DEFAULT_TOOLS;
  const maxToolSteps = options.maxToolSteps ?? MAX_TOOL_STEPS;
  const specs = tools.map(toToolSpec);
  const system = buildSystemPrompt(options.now);

  const messages: ChatMessage[] = options.history.map((m) =>
    m.role === 'user'
      ? { role: 'user', content: m.content }
      : { role: 'assistant', content: m.content, toolCalls: [] },
  );
  const retrieved: Omit<SearchResult, 'content'>[] = [];
  const usage = { inputTokens: 0, outputTokens: 0 };
  let toolSteps = 0;

  for (let step = 1; ; step += 1) {
    signal?.throwIfAborted();
    const toolsAllowed = toolSteps < maxToolSteps;
    emit({ type: 'step', step, toolsAllowed });

    const turn = await provider.complete(
      { system, messages, tools: specs, allowTools: toolsAllowed, ...(signal ? { signal } : {}) },
      (e) => emit({ type: 'text', step, delta: e.text }),
    );
    usage.inputTokens += turn.usage.inputTokens;
    usage.outputTokens += turn.usage.outputTokens;
    messages.push({
      role: 'assistant',
      content: turn.text,
      toolCalls: turn.toolCalls,
      native: turn.native,
      nativeProvider: provider.name,
    });

    // A refusal or a truncated turn must not run tools (inputs may be cut off).
    const finished =
      turn.stopReason === 'refusal' ||
      turn.stopReason === 'max_tokens' ||
      turn.toolCalls.length === 0 ||
      !toolsAllowed;
    if (finished) {
      const answer = turn.stopReason === 'refusal' && !turn.text ? REFUSAL_TEXT : turn.text;
      const { citations, unverified } = checkCitations(answer, retrieved);
      const done: AgentRunResult = {
        type: 'done',
        answer,
        citations,
        unverifiedCitations: unverified,
        stopReason: !toolsAllowed && turn.toolCalls.length > 0 ? 'max_steps' : turn.stopReason,
        toolSteps,
        usage,
        model: turn.model,
      };
      emit(done);
      return done;
    }

    toolSteps += 1;
    const results: ToolResultMessage[] = [];
    for (const call of turn.toolCalls) {
      emit({ type: 'tool_call', step, id: call.id, name: call.name, input: call.input });
      const started = performance.now();
      const output = await runTool(tools, call.name, call.input, ctx);
      // Remember what was retrieved so citations in the answer can be verified.
      if (output.data.kind === 'search') retrieved.push(...output.data.results);
      emit({
        type: 'tool_result',
        step,
        id: call.id,
        name: call.name,
        ok: output.ok,
        summary: output.summary,
        durationMs: Math.round(performance.now() - started),
        data: output.data,
      });
      results.push({
        toolCallId: call.id,
        name: call.name,
        content: output.forModel,
        isError: !output.ok,
      });
    }
    messages.push({ role: 'tool_results', results });
  }
}
