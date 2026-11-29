import type { ChatEvent, Citation, StopReason, ToolData } from '../api/types';

export interface ToolRun {
  id: string;
  step: number;
  name: string;
  input: unknown;
  status: 'running' | 'ok' | 'error';
  summary?: string;
  durationMs?: number;
  data?: ToolData;
}

export interface UserTurn {
  id: string;
  role: 'user';
  content: string;
}

export interface AssistantTurn {
  id: string;
  role: 'assistant';
  status: 'streaming' | 'done' | 'error';
  /** Text streamed per model step; the last step with text is the answer while streaming. */
  stepText: Record<number, string>;
  currentStep: number;
  tools: ToolRun[];
  answer?: string;
  citations: Citation[];
  unverifiedCitations: string[];
  stopReason?: StopReason;
  provider?: string;
  model?: string;
  usage?: { inputTokens: number; outputTokens: number };
  error?: string;
}

export type Turn = UserTurn | AssistantTurn;

export type ChatAction =
  | { type: 'send'; userId: string; assistantId: string; content: string }
  | { type: 'event'; turnId: string; event: ChatEvent }
  | { type: 'fail'; turnId: string; message: string }
  | { type: 'reset' };

export const newAssistantTurn = (id: string): AssistantTurn => ({
  id,
  role: 'assistant',
  status: 'streaming',
  stepText: {},
  currentStep: 0,
  tools: [],
  citations: [],
  unverifiedCitations: [],
});

function applyEvent(turn: AssistantTurn, event: ChatEvent): AssistantTurn {
  switch (event.type) {
    case 'meta':
      return { ...turn, provider: event.provider, model: event.model };
    case 'step':
      return { ...turn, currentStep: event.step };
    case 'text':
      return {
        ...turn,
        stepText: {
          ...turn.stepText,
          [event.step]: (turn.stepText[event.step] ?? '') + event.delta,
        },
      };
    case 'tool_call':
      return {
        ...turn,
        tools: [
          ...turn.tools,
          {
            id: event.id,
            step: event.step,
            name: event.name,
            input: event.input,
            status: 'running',
          },
        ],
      };
    case 'tool_result':
      return {
        ...turn,
        tools: turn.tools.map((t) =>
          t.id === event.id
            ? {
                ...t,
                status: event.ok ? 'ok' : 'error',
                summary: event.summary,
                durationMs: event.durationMs,
                data: event.data,
              }
            : t,
        ),
      };
    case 'done':
      return {
        ...turn,
        status: 'done',
        answer: event.answer,
        citations: event.citations,
        unverifiedCitations: event.unverifiedCitations,
        stopReason: event.stopReason,
        usage: event.usage,
        model: event.model,
      };
    case 'error':
      return { ...turn, status: 'error', error: event.message };
  }
}

export function chatReducer(turns: Turn[], action: ChatAction): Turn[] {
  switch (action.type) {
    case 'send':
      return [
        ...turns,
        { id: action.userId, role: 'user', content: action.content },
        newAssistantTurn(action.assistantId),
      ];
    case 'event':
      return turns.map((t) =>
        t.id === action.turnId && t.role === 'assistant' ? applyEvent(t, action.event) : t,
      );
    case 'fail':
      return turns.map((t) =>
        t.id === action.turnId && t.role === 'assistant' && t.status === 'streaming'
          ? { ...t, status: 'error', error: action.message }
          : t,
      );
    case 'reset':
      return [];
  }
}

/** Text to show for an assistant turn: the final answer, or the latest streamed step. */
export function visibleText(turn: AssistantTurn): string {
  if (turn.answer !== undefined) return turn.answer;
  const steps = Object.keys(turn.stepText)
    .map(Number)
    .sort((a, b) => b - a);
  for (const step of steps) {
    if (step === turn.currentStep && turn.stepText[step]) return turn.stepText[step] ?? '';
  }
  return '';
}

/** Conversation sent to the API: user questions and finished answers only. */
export interface HistoryEntry {
  role: 'user' | 'assistant';
  content: string;
}

export function toHistory(turns: readonly Turn[]): HistoryEntry[] {
  return turns.flatMap((t): HistoryEntry[] => {
    if (t.role === 'user') return [{ role: 'user', content: t.content }];
    return t.status === 'done' && t.answer ? [{ role: 'assistant', content: t.answer }] : [];
  });
}
