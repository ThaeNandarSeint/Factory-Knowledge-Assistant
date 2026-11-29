/**
 * Provider-neutral chat + tool-calling types. Adapters (OpenAI, Anthropic, demo) translate
 * to and from their native formats; the agent loop only sees these.
 */

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema for the arguments object. */
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  /** Parsed arguments as returned by the model — untrusted, validated by the tool. */
  input: unknown;
}

export interface ToolResultMessage {
  toolCallId: string;
  name: string;
  /** What the model reads (JSON text). */
  content: string;
  isError: boolean;
}

export type ChatMessage =
  | { role: 'user'; content: string }
  | {
      role: 'assistant';
      content: string;
      toolCalls: ToolCall[];
      /**
       * The provider's own representation of this turn (e.g. Anthropic content blocks incl.
       * thinking). Replayed unchanged to the same provider so nothing is lost between steps.
       */
      native?: unknown;
      nativeProvider?: string;
    }
  | { role: 'tool_results'; results: ToolResultMessage[] };

export interface LlmRequest {
  system: string;
  messages: readonly ChatMessage[];
  tools: readonly ToolSpec[];
  /** false = the model must answer in text now (tool_choice "none"); tools stay declared. */
  allowTools: boolean;
  signal?: AbortSignal;
}

export type StopReason = 'end' | 'tool_use' | 'max_tokens' | 'refusal' | 'other';

export interface LlmTurn {
  text: string;
  toolCalls: ToolCall[];
  stopReason: StopReason;
  native?: unknown;
  usage: { inputTokens: number; outputTokens: number };
  /** Model that actually produced the turn (differs when a fallback served it). */
  model: string;
}

export type LlmStreamEvent = { type: 'text_delta'; text: string };

export interface LlmProvider {
  readonly name: 'openai' | 'anthropic' | 'demo' | 'scripted';
  readonly model: string;
  complete(request: LlmRequest, onEvent: (event: LlmStreamEvent) => void): Promise<LlmTurn>;
}

/** Parses tool-call JSON from a provider; keeps the raw text when it is not valid JSON. */
export function parseToolArguments(raw: string): unknown {
  if (raw.trim() === '') return {};
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return { __invalid_json: raw };
  }
}
