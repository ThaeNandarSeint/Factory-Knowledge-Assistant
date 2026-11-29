import Anthropic from '@anthropic-ai/sdk';
import type {
  ChatMessage,
  LlmProvider,
  LlmRequest,
  LlmStreamEvent,
  LlmTurn,
  StopReason,
  ToolCall,
  ToolSpec,
} from './types.js';

type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
type MessageParam = Anthropic.Beta.BetaMessageParam;
type ContentBlockParam = Anthropic.Beta.BetaContentBlockParam;

/** Server-side refusal fallback: on a policy decline the API re-runs on a suitable model. */
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const MAX_STREAM_RETRIES = 2;

/**
 * Neutral history → Anthropic messages. Assistant turns produced by this provider are replayed
 * from their native content (thinking, fallback and tool_use blocks unchanged); tool results go
 * back as one user message per step, all results together.
 */
export function toAnthropicMessages(messages: readonly ChatMessage[]): MessageParam[] {
  return messages.map((m): MessageParam => {
    switch (m.role) {
      case 'user':
        return { role: 'user', content: m.content };
      case 'assistant': {
        if (m.nativeProvider === 'anthropic' && Array.isArray(m.native)) {
          return { role: 'assistant', content: m.native as ContentBlockParam[] };
        }
        const blocks: ContentBlockParam[] = [];
        if (m.content) blocks.push({ type: 'text', text: m.content });
        for (const call of m.toolCalls) {
          blocks.push({
            type: 'tool_use',
            id: call.id,
            name: call.name,
            input: call.input as Record<string, unknown>,
          });
        }
        return { role: 'assistant', content: blocks.length > 0 ? blocks : m.content };
      }
      case 'tool_results':
        return {
          role: 'user',
          content: m.results.map((r) => ({
            type: 'tool_result' as const,
            tool_use_id: r.toolCallId,
            content: r.content,
            is_error: r.isError,
          })),
        };
    }
  });
}

export function toAnthropicTools(tools: readonly ToolSpec[]): Anthropic.Beta.BetaTool[] {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters as Anthropic.Beta.BetaTool.InputSchema,
    // Stream tool input as generated; the agent validates every input with zod before running.
    eager_input_streaming: true,
  }));
}

export function mapStopReason(reason: string | null | undefined): StopReason {
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence':
      return 'end';
    case 'tool_use':
      return 'tool_use';
    case 'max_tokens':
      return 'max_tokens';
    case 'refusal':
      return 'refusal';
    default:
      return 'other';
  }
}

export class AnthropicProvider implements LlmProvider {
  readonly name = 'anthropic' as const;
  private readonly client: Anthropic;

  constructor(
    apiKey: string,
    readonly model: string,
    private readonly effort: Effort,
    private readonly maxTokens = 64_000,
  ) {
    this.client = new Anthropic({ apiKey });
  }

  async complete(request: LlmRequest, onEvent: (e: LlmStreamEvent) => void): Promise<LlmTurn> {
    for (let attempt = 0; ; attempt += 1) {
      const stream = this.client.beta.messages.stream(
        {
          model: this.model,
          max_tokens: this.maxTokens,
          system: request.system,
          messages: toAnthropicMessages(request.messages),
          tools: toAnthropicTools(request.tools),
          tool_choice: request.allowTools ? { type: 'auto' } : { type: 'none' },
          output_config: { effort: this.effort },
          betas: [FALLBACK_BETA],
          fallbacks: 'default',
        },
        { signal: request.signal },
      );
      stream.on('text', (text) => onEvent({ type: 'text_delta', text }));

      let message: Anthropic.Beta.BetaMessage;
      try {
        message = await stream.finalMessage();
      } catch (err) {
        // API errors (auth, rate limit, 400 …) are real failures. A tool input that could not be
        // parsed, or a dropped connection, is re-issued a couple of times.
        if (
          err instanceof Anthropic.APIError ||
          request.signal?.aborted ||
          attempt >= MAX_STREAM_RETRIES
        )
          throw err;
        continue;
      }
      return this.toTurn(message);
    }
  }

  private toTurn(message: Anthropic.Beta.BetaMessage): LlmTurn {
    const text = message.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');
    const toolCalls: ToolCall[] = message.content
      .filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use')
      .map((b) => ({ id: b.id, name: b.name, input: b.input }));
    return {
      text,
      toolCalls,
      stopReason: mapStopReason(message.stop_reason),
      native: message.content,
      usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens },
      model: message.model,
    };
  }
}
