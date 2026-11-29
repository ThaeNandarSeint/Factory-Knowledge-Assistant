import { useCallback, useEffect, useReducer, useRef } from 'react';
import { streamChat } from '../api/client';
import { chatReducer, toHistory, type Turn } from './state';

export interface ChatController {
  turns: Turn[];
  streaming: boolean;
  send: (raw: string) => Promise<void>;
  stop: () => void;
  reset: () => void;
}

/** Conversation state + streaming, shared by the chat panel and the sidebar. */
export function useChat(): ChatController {
  const [turns, dispatch] = useReducer(chatReducer, [] as Turn[]);
  const abortRef = useRef<AbortController | null>(null);
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const streaming = turns.some((t) => t.role === 'assistant' && t.status === 'streaming');

  useEffect(() => () => abortRef.current?.abort(), []);

  const send = useCallback(async (raw: string): Promise<void> => {
    const content = raw.trim();
    const current = turnsRef.current;
    if (!content || current.some((t) => t.role === 'assistant' && t.status === 'streaming')) return;
    const userId = crypto.randomUUID();
    const assistantId = crypto.randomUUID();
    const history = [...toHistory(current), { role: 'user' as const, content }];
    dispatch({ type: 'send', userId, assistantId, content });

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await streamChat(
        history,
        (event) => dispatch({ type: 'event', turnId: assistantId, event }),
        controller.signal,
      );
      // A stream that ends without `done` (e.g. a dropped connection) must not spin forever.
      dispatch({ type: 'fail', turnId: assistantId, message: 'The response ended unexpectedly.' });
    } catch (err) {
      const message = controller.signal.aborted
        ? 'Stopped.'
        : err instanceof Error
          ? err.message
          : 'Request failed';
      dispatch({ type: 'fail', turnId: assistantId, message });
    }
  }, []);

  const stop = useCallback(() => abortRef.current?.abort(), []);
  const reset = useCallback(() => {
    abortRef.current?.abort();
    dispatch({ type: 'reset' });
  }, []);

  return { turns, streaming, send, stop, reset };
}
