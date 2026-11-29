import {
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Loader,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  Title,
} from '@mantine/core';
import { useEffect, useReducer, useRef, useState } from 'react';
import { streamChat } from '../api/client';
import { chatReducer, toHistory, visibleText, type AssistantTurn, type Turn } from '../chat/state';
import { AnswerText } from './AnswerText';
import { CitationCard } from './CitationCard';
import { SqlResultTable } from './SqlResultTable';
import { ToolTrace } from './ToolTrace';

const EXAMPLES = [
  "What's the rework procedure for a failed fiber alignment at station 3?",
  'What was FPY at station 2 yesterday?',
  'Station 4 had many SPEC_FAIL defects this week — what does the SOP say to check?',
];

function AssistantMessage({ turn }: { turn: AssistantTurn }) {
  const text = visibleText(turn);
  const final = turn.status !== 'streaming';
  const sqlResults = turn.tools.flatMap((t) =>
    t.data?.kind === 'sql' && t.data.outcome.ok ? [{ id: t.id, outcome: t.data.outcome }] : [],
  );

  return (
    <Paper withBorder radius="md" p="md">
      <Stack gap="sm">
        {turn.provider === 'demo' && (
          <Badge color="gray" variant="light" size="sm" w="fit-content">
            demo mode · no LLM
          </Badge>
        )}
        <ToolTrace tools={turn.tools} streaming={!final} />

        {text ? (
          <AnswerText text={text} citations={turn.citations} final={final} />
        ) : (
          !final && (
            <Group gap="xs">
              <Loader size="xs" type="dots" />
              <Text size="sm" c="dimmed">
                {turn.tools.length > 0 ? 'Working on it…' : 'Thinking…'}
              </Text>
            </Group>
          )
        )}

        {turn.status === 'error' && (
          <Alert color="red" variant="light" title="Something went wrong">
            {turn.error}
          </Alert>
        )}
        {turn.stopReason === 'max_steps' && (
          <Text size="xs" c="dimmed">
            Stopped after the maximum number of tool steps; the answer may be incomplete.
          </Text>
        )}

        {sqlResults.length > 0 && final && (
          <Stack gap="xs">
            <Text size="xs" fw={600} c="dimmed" tt="uppercase">
              Data used
            </Text>
            {sqlResults.map((r) => (
              <SqlResultTable key={r.id} outcome={r.outcome} />
            ))}
          </Stack>
        )}

        {turn.citations.length > 0 && (
          <Stack gap="xs">
            <Text size="xs" fw={600} c="dimmed" tt="uppercase">
              Sources
            </Text>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              {turn.citations.map((c, i) => (
                <CitationCard key={c.label} citation={c} index={i + 1} />
              ))}
            </SimpleGrid>
          </Stack>
        )}
        {turn.unverifiedCitations.length > 0 && (
          <Alert color="orange" variant="light" title="Unverified citations">
            <Text size="sm">
              These references do not match any passage retrieved for this answer:{' '}
              {turn.unverifiedCitations.join('; ')}
            </Text>
          </Alert>
        )}

        {final && turn.model && (
          <Text size="xs" c="dimmed">
            {turn.model}
            {turn.usage && turn.usage.inputTokens > 0
              ? ` · ${turn.usage.inputTokens.toLocaleString()} in / ${turn.usage.outputTokens.toLocaleString()} out tokens`
              : ''}
          </Text>
        )}
      </Stack>
    </Paper>
  );
}

function UserMessage({ content }: { content: string }) {
  return (
    <Group justify="flex-end">
      <Paper radius="md" px="md" py="sm" bg="var(--mantine-primary-color-light)" maw="85%">
        <Text style={{ whiteSpace: 'pre-wrap' }}>{content}</Text>
      </Paper>
    </Group>
  );
}

export function ChatPanel() {
  const [turns, dispatch] = useReducer(chatReducer, [] as Turn[]);
  const [input, setInput] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const streaming = turns.some((t) => t.role === 'assistant' && t.status === 'streaming');

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const send = async (raw: string): Promise<void> => {
    const content = raw.trim();
    if (!content || streaming) return;
    const userId = crypto.randomUUID();
    const assistantId = crypto.randomUUID();
    const history = [...toHistory(turns), { role: 'user' as const, content }];
    dispatch({ type: 'send', userId, assistantId, content });
    setInput('');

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
  };

  return (
    <Stack gap="md" pb={120}>
      {turns.length === 0 && (
        <Stack gap="sm" mt="xl">
          <Title order={3}>Ask about procedures, defects or production data</Title>
          <Text c="dimmed" size="sm">
            Answers cite the SOPs, work instructions and defect reports they use, and every number
            comes from a read-only query you can inspect.
          </Text>
          <Stack gap="xs" mt="xs">
            {EXAMPLES.map((q) => (
              <Button
                key={q}
                variant="default"
                justify="flex-start"
                onClick={() => void send(q)}
                styles={{ label: { whiteSpace: 'normal', textAlign: 'left' } }}
                h="auto"
                py={8}
              >
                {q}
              </Button>
            ))}
          </Stack>
        </Stack>
      )}

      {turns.map((turn) =>
        turn.role === 'user' ? (
          <UserMessage key={turn.id} content={turn.content} />
        ) : (
          <AssistantMessage key={turn.id} turn={turn} />
        ),
      )}
      <div ref={bottomRef} />

      <Box
        pos="fixed"
        bottom={0}
        left={0}
        right={0}
        py="md"
        style={{
          background: 'var(--mantine-color-body)',
          borderTop: '1px solid var(--mantine-color-default-border)',
          zIndex: 10,
        }}
      >
        <Box maw={860} mx="auto" px="md">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send(input);
            }}
          >
            <Group align="flex-end" gap="sm" wrap="nowrap">
              <Textarea
                aria-label="Question"
                placeholder="Ask a question… (Enter to send, Shift+Enter for a new line)"
                value={input}
                onChange={(e) => setInput(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void send(input);
                  }
                }}
                autosize
                minRows={1}
                maxRows={6}
                style={{ flex: 1 }}
              />
              {streaming ? (
                <Button color="gray" variant="light" onClick={() => abortRef.current?.abort()}>
                  Stop
                </Button>
              ) : (
                <Button type="submit" disabled={!input.trim()}>
                  Send
                </Button>
              )}
            </Group>
          </form>
          {turns.length > 0 && !streaming && (
            <Button
              variant="subtle"
              size="compact-xs"
              color="gray"
              mt={6}
              onClick={() => dispatch({ type: 'reset' })}
            >
              New conversation
            </Button>
          )}
        </Box>
      </Box>
    </Stack>
  );
}
