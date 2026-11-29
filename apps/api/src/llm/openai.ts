import OpenAI from 'openai';
import {
  parseToolArguments,
  type ChatMessage,
  type LlmProvider,
  type LlmRequest,
  type LlmStreamEvent,
  type LlmTurn,
  type StopReason,
  type ToolSpec,
} from './types.js';

type OpenAiMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;

export function toOpenAiMessages(
  system: string,
  messages: readonly ChatMessage[],
): OpenAiMessage[] {
  const out: OpenAiMessage[] = [{ role: 'system', content: system }];
  for (const m of messages) {
    switch (m.role) {
      case 'user':
        out.push({ role: 'user', content: m.content });
        break;
      case 'assistant':
        out.push({
          role: 'assistant',
          content: m.content || null,
          ...(m.toolCalls.length > 0
            ? {
                tool_calls: m.toolCalls.map((c) => ({
                  id: c.id,
                  type: 'function' as const,
                  function: { name: c.name, arguments: JSON.stringify(c.input) },
                })),
              }
            : {}),
        });
        break;
      case 'tool_results':
        for (const r of m.results)
          out.push({ role: 'tool', tool_call_id: r.toolCallId, content: r.content });
        break;
    }
  }
  return out;
}

export const toOpenAiTools = (
  tools: readonly ToolSpec[],
): OpenAI.Chat.Completions.ChatCompletionTool[] =>
  tools.map((t) => ({
    type: 'function' as const,
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));

interface PartialCall {
  id: string;
  name: string;
  args: string;
}

/** Tool calls arrive as fragments keyed by index; this folds one delta into the accumulator. */
export function accumulateToolCallDelta(
  acc: Map<number, PartialCall>,
  delta: {
    index: number;
    id?: string | null;
    function?: { name?: string | null; arguments?: string | null } | null;
  },
): void {
  const current = acc.get(delta.index) ?? { id: '', name: '', args: '' };
  if (delta.id) current.id = delta.id;
  if (delta.function?.name) current.name += delta.function.name;
  if (delta.function?.arguments) current.args += delta.function.arguments;
  acc.set(delta.index, current);
}

const mapFinish = (reason: string | null): StopReason =>
  reason === 'stop'
    ? 'end'
    : reason === 'tool_calls'
      ? 'tool_use'
      : reason === 'length'
        ? 'max_tokens'
        : reason === 'content_filter'
          ? 'refusal'
          : 'other';

export class OpenAiProvider implements LlmProvider {
  readonly name = 'openai' as const;
  private readonly client: OpenAI;

  constructor(
    apiKey: string,
    readonly model: string,
    private readonly maxTokens = 16_000,
  ) {
    this.client = new OpenAI({ apiKey, maxRetries: 2 });
  }

  async complete(request: LlmRequest, onEvent: (e: LlmStreamEvent) => void): Promise<LlmTurn> {
    const stream = await this.client.chat.completions.create(
      {
        model: this.model,
        stream: true,
        stream_options: { include_usage: true },
        max_completion_tokens: this.maxTokens,
        messages: toOpenAiMessages(request.system, request.messages),
        tools: toOpenAiTools(request.tools),
        tool_choice: request.allowTools ? 'auto' : 'none',
      },
      { signal: request.signal },
    );

    let text = '';
    let finish: string | null = null;
    let model = this.model;
    const usage = { inputTokens: 0, outputTokens: 0 };
    const calls = new Map<number, PartialCall>();

    for await (const chunk of stream) {
      model = chunk.model || model;
      if (chunk.usage) {
        usage.inputTokens = chunk.usage.prompt_tokens;
        usage.outputTokens = chunk.usage.completion_tokens;
      }
      const choice = chunk.choices[0];
      if (!choice) continue;
      if (choice.delta.content) {
        text += choice.delta.content;
        onEvent({ type: 'text_delta', text: choice.delta.content });
      }
      for (const d of choice.delta.tool_calls ?? []) accumulateToolCallDelta(calls, d);
      if (choice.finish_reason) finish = choice.finish_reason;
    }

    const toolCalls = [...calls.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, c]) => ({ id: c.id, name: c.name, input: parseToolArguments(c.args) }));
    return { text, toolCalls, stopReason: mapFinish(finish), usage, model };
  }
}
