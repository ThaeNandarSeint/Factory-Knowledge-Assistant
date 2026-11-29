import {
  ActionIcon,
  Alert,
  Box,
  CopyButton,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  Title,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { visibleText, type AssistantTurn } from '../chat/state';
import type { ChatController } from '../chat/useChat';
import { MONO } from '../theme';
import { AnswerText } from './AnswerText';
import { CitationCard } from './CitationCard';
import {
  IconAlert,
  IconArrowUp,
  IconBook,
  IconChart,
  IconCheck,
  IconCopy,
  IconLayers,
  IconLogo,
  IconStop,
} from './icons';
import { SqlResultTable } from './SqlResultTable';
import { ToolTrace } from './ToolTrace';

const THREAD_WIDTH = 780;

const EXAMPLES: { kind: string; icon: ReactNode; question: string }[] = [
  {
    kind: 'Procedure',
    icon: <IconBook size={16} />,
    question: "What's the rework procedure for a failed fiber alignment at station 3?",
  },
  {
    kind: 'Production data',
    icon: <IconChart size={16} />,
    question: 'What was FPY at station 2 yesterday?',
  },
  {
    kind: 'Data + procedure',
    icon: <IconLayers size={16} />,
    question: 'Station 4 had many SPEC_FAIL defects this week — what does the SOP say to check?',
  },
];

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <Text size="10px" fw={700} c="dimmed" tt="uppercase" ff={MONO} style={{ letterSpacing: 0.8 }}>
      {children}
    </Text>
  );
}

function AssistantAvatar({ busy }: { busy: boolean }) {
  return (
    <Box
      w={28}
      h={28}
      bg="signal.5"
      c="dark.9"
      className={busy ? 'app-pulse' : undefined}
      style={{ borderRadius: 6, display: 'grid', placeItems: 'center', flexShrink: 0 }}
    >
      <IconLogo size={17} />
    </Box>
  );
}

function AssistantMessage({ turn }: { turn: AssistantTurn }) {
  const text = visibleText(turn);
  const final = turn.status !== 'streaming';
  const sqlResults = turn.tools.flatMap((t) =>
    t.data?.kind === 'sql' && t.data.outcome.ok ? [{ id: t.id, outcome: t.data.outcome }] : [],
  );

  return (
    <Group align="flex-start" gap="sm" wrap="nowrap">
      <AssistantAvatar busy={!final} />
      <Stack gap="sm" style={{ flex: 1, minWidth: 0 }} pt={3}>
        <Group gap={8}>
          <Text size="sm" fw={600}>
            Assistant
          </Text>
          {turn.provider === 'demo' && (
            <Text size="11px" c="dimmed" ff={MONO}>
              demo mode · no LLM
            </Text>
          )}
        </Group>

        <ToolTrace tools={turn.tools} streaming={!final} />

        {text ? (
          <AnswerText text={text} citations={turn.citations} final={final} />
        ) : (
          !final && (
            <Text size="sm" c="dimmed" className="app-pulse">
              {turn.tools.length > 0 ? 'Working on it…' : 'Thinking…'}
            </Text>
          )
        )}

        {turn.status === 'error' && (
          <Alert
            color="red"
            variant="light"
            icon={<IconAlert size={18} />}
            title={turn.error === 'Stopped.' ? 'Stopped' : 'Something went wrong'}
          >
            {turn.error === 'Stopped.' ? 'You stopped this answer.' : turn.error}
          </Alert>
        )}
        {turn.stopReason === 'max_steps' && (
          <Text size="xs" c="dimmed">
            Stopped after the maximum number of tool steps; the answer may be incomplete.
          </Text>
        )}

        {turn.unverifiedCitations.length > 0 && (
          <Alert color="orange" variant="light" icon={<IconAlert size={18} />} title="Unverified">
            <Text size="sm">
              These references do not match any passage retrieved for this answer:{' '}
              {turn.unverifiedCitations.join('; ')}
            </Text>
          </Alert>
        )}

        {sqlResults.length > 0 && final && (
          <Stack gap={6} mt={4}>
            <SectionLabel>Data used</SectionLabel>
            {sqlResults.map((r) => (
              <SqlResultTable key={r.id} outcome={r.outcome} />
            ))}
          </Stack>
        )}

        {turn.citations.length > 0 && (
          <Stack gap={6} mt={4}>
            <SectionLabel>Sources · {turn.citations.length}</SectionLabel>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
              {turn.citations.map((c, i) => (
                <CitationCard key={c.label} citation={c} index={i + 1} />
              ))}
            </SimpleGrid>
          </Stack>
        )}

        {final && turn.status !== 'error' && (
          <Group gap="xs" mt={-2}>
            {text && (
              <CopyButton value={text}>
                {({ copied, copy }) => (
                  <Tooltip label={copied ? 'Copied' : 'Copy answer'} withArrow>
                    <ActionIcon
                      variant="subtle"
                      color="gray"
                      size="sm"
                      onClick={copy}
                      aria-label="Copy answer"
                    >
                      {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                    </ActionIcon>
                  </Tooltip>
                )}
              </CopyButton>
            )}
            {turn.model && (
              <Text size="11px" c="dimmed" ff={MONO}>
                {turn.model}
                {turn.usage && turn.usage.inputTokens > 0
                  ? ` · ${turn.usage.inputTokens.toLocaleString()} in / ${turn.usage.outputTokens.toLocaleString()} out`
                  : ''}
              </Text>
            )}
          </Group>
        )}
      </Stack>
    </Group>
  );
}

function UserMessage({ content }: { content: string }) {
  return (
    <Group justify="flex-end">
      <Paper
        radius="lg"
        px="md"
        py={10}
        maw="82%"
        className="app-surface"
        style={{ borderBottomRightRadius: 6 }}
      >
        <Text style={{ whiteSpace: 'pre-wrap' }}>{content}</Text>
      </Paper>
    </Group>
  );
}

function EmptyState({ onAsk }: { onAsk: (q: string) => void }) {
  return (
    <Box pos="relative" py={48}>
      <Box className="app-blueprint" pos="absolute" inset={0} style={{ zIndex: 0 }} />
      <Stack gap="lg" pos="relative" style={{ zIndex: 1 }}>
        <Stack gap={8} align="center" ta="center">
          <Box
            w={48}
            h={48}
            bg="signal.5"
            c="dark.9"
            style={{ borderRadius: 11, display: 'grid', placeItems: 'center' }}
          >
            <IconLogo size={28} />
          </Box>
          <Title order={2} mt="xs" fz={{ base: 22, sm: 28 }}>
            What do you need to know on the line?
          </Title>
          <Text c="dimmed" maw={520}>
            Ask about procedures, defects or production numbers. Answers cite the SOPs and reports
            they use, and every figure comes from a read-only query you can inspect.
          </Text>
        </Stack>
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm" mt="sm">
          {EXAMPLES.map((e) => (
            <UnstyledButton
              key={e.question}
              onClick={() => onAsk(e.question)}
              className="app-surface app-example"
              p="md"
              style={{ borderRadius: 'var(--mantine-radius-md)' }}
            >
              <Group gap={6} mb={8} c="signal.7">
                {e.icon}
                <Text size="10px" fw={700} tt="uppercase" ff={MONO} c="dimmed">
                  {e.kind}
                </Text>
              </Group>
              <Text size="sm" style={{ lineHeight: 1.45 }}>
                {e.question}
              </Text>
            </UnstyledButton>
          ))}
        </SimpleGrid>
      </Stack>
    </Box>
  );
}

function Composer({ chat }: { chat: ChatController }) {
  const [input, setInput] = useState('');
  const submit = (): void => {
    if (!input.trim() || chat.streaming) return;
    void chat.send(input);
    setInput('');
  };

  return (
    <Box
      pos="sticky"
      bottom={0}
      pt="sm"
      pb="md"
      style={{
        zIndex: 10,
        background: 'linear-gradient(to bottom, transparent, var(--app-bg) 30%)',
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Group
          className="app-surface app-composer"
          align="flex-end"
          gap="xs"
          wrap="nowrap"
          p={8}
          pl={14}
          style={{ borderRadius: 14, boxShadow: '0 6px 24px rgba(0,0,0,0.06)' }}
        >
          <Textarea
            aria-label="Question"
            placeholder="Ask about an SOP, a defect or a station's numbers…"
            variant="unstyled"
            value={input}
            onChange={(e) => setInput(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            autosize
            minRows={1}
            maxRows={7}
            style={{ flex: 1 }}
            styles={{ input: { fontSize: 15, paddingTop: 6, paddingBottom: 6 } }}
          />
          {chat.streaming ? (
            <Tooltip label="Stop" withArrow>
              <ActionIcon
                size={36}
                radius="md"
                variant="default"
                onClick={chat.stop}
                aria-label="Stop"
              >
                <IconStop size={16} />
              </ActionIcon>
            </Tooltip>
          ) : (
            <ActionIcon
              type="submit"
              size={36}
              radius="md"
              disabled={!input.trim()}
              aria-label="Send"
            >
              <IconArrowUp size={18} />
            </ActionIcon>
          )}
        </Group>
      </form>
      <Text size="11px" c="dimmed" ta="center" mt={6} visibleFrom="sm">
        Enter to send · Shift+Enter for a new line · synthetic data only
      </Text>
    </Box>
  );
}

export function ChatPanel({ chat }: { chat: ChatController }) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const { turns } = chat;

  useEffect(() => {
    if (turns.length > 0) bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns]);

  return (
    <Box
      maw={THREAD_WIDTH}
      mx="auto"
      px="md"
      style={{
        minHeight: 'calc(100dvh - var(--app-shell-header-offset, 0px))',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <Stack gap={28} pt="xl" pb="lg" style={{ flex: 1 }}>
        {turns.length === 0 && <EmptyState onAsk={(q) => void chat.send(q)} />}
        {turns.map((turn) => (
          <div key={turn.id} id={`turn-${turn.id}`} style={{ scrollMarginTop: 72 }}>
            {turn.role === 'user' ? (
              <UserMessage content={turn.content} />
            ) : (
              <AssistantMessage turn={turn} />
            )}
          </div>
        ))}
        <div ref={bottomRef} />
      </Stack>
      <Composer chat={chat} />
    </Box>
  );
}
