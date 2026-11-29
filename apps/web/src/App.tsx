import {
  ActionIcon,
  AppShell,
  Badge,
  Box,
  Burger,
  Button,
  Group,
  NavLink,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
  useComputedColorScheme,
  useMantineColorScheme,
} from '@mantine/core';
import { useDisclosure, useMediaQuery } from '@mantine/hooks';
import { useEffect, useState } from 'react';
import { useChat, type ChatController } from './chat/useChat';
import { ChatPanel } from './components/ChatPanel';
import { DocumentsPage } from './components/DocumentsPage';
import { HealthBadge } from './components/HealthBadge';
import { IconChat, IconFiles, IconLogo, IconMoon, IconPlus, IconSun } from './components/icons';
import { MONO } from './theme';

type Page = 'chat' | 'documents';

/** Tiny hash router: #/documents or (default) chat. No router dependency. */
const pageFromHash = (): Page =>
  window.location.hash.startsWith('#/documents') ? 'documents' : 'chat';

const navigate = (next: Page): void => {
  window.location.hash = next === 'documents' ? '#/documents' : '#/';
};

function Brand() {
  return (
    <Group gap={10} wrap="nowrap">
      <Box
        w={32}
        h={32}
        bg="signal.5"
        c="dark.9"
        style={{ borderRadius: 7, display: 'grid', placeItems: 'center', flexShrink: 0 }}
      >
        <IconLogo size={20} />
      </Box>
      <div style={{ lineHeight: 1.15 }}>
        <Text fw={700} size="sm">
          Factory Knowledge
        </Text>
        <Text size="10px" c="dimmed" ff={MONO} tt="uppercase" style={{ letterSpacing: 1 }}>
          Assistant
        </Text>
      </div>
    </Group>
  );
}

function ColorSchemeToggle() {
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme('light');
  const next = scheme === 'dark' ? 'light' : 'dark';
  return (
    <Tooltip label={`Switch to ${next} mode`} withArrow>
      <ActionIcon
        variant="subtle"
        color="gray"
        size="lg"
        aria-label={`Switch to ${next} mode`}
        onClick={() => setColorScheme(next)}
      >
        {scheme === 'dark' ? <IconSun /> : <IconMoon />}
      </ActionIcon>
    </Tooltip>
  );
}

function Sidebar({
  page,
  chat,
  onNavigate,
}: {
  page: Page;
  chat: ChatController;
  onNavigate: () => void;
}) {
  const questions = chat.turns.filter((t) => t.role === 'user');

  return (
    <>
      <AppShell.Section p="md" pb="xs" visibleFrom="sm">
        <Brand />
      </AppShell.Section>

      <AppShell.Section px="md" pt="xs">
        <Button
          fullWidth
          variant="default"
          justify="flex-start"
          leftSection={<IconPlus size={16} />}
          onClick={() => {
            chat.reset();
            navigate('chat');
            onNavigate();
          }}
        >
          New conversation
        </Button>
        <Stack gap={2} mt="md">
          <NavLink
            label="Chat"
            leftSection={<IconChat size={17} />}
            active={page === 'chat'}
            variant="light"
            color="signal"
            onClick={() => {
              navigate('chat');
              onNavigate();
            }}
            style={{ borderRadius: 'var(--mantine-radius-sm)' }}
          />
          <NavLink
            label="Documents"
            leftSection={<IconFiles size={17} />}
            active={page === 'documents'}
            variant="light"
            color="signal"
            onClick={() => {
              navigate('documents');
              onNavigate();
            }}
            style={{ borderRadius: 'var(--mantine-radius-sm)' }}
          />
        </Stack>
      </AppShell.Section>

      <AppShell.Section grow component={ScrollArea} px="md" mt="lg">
        {questions.length > 0 && (
          <>
            <Text size="10px" fw={700} c="dimmed" tt="uppercase" ff={MONO} px={10} mb={4}>
              This conversation
            </Text>
            {questions.map((q) => (
              <button
                key={q.id}
                type="button"
                className="app-navq"
                title={q.content}
                onClick={() => {
                  navigate('chat');
                  onNavigate();
                  requestAnimationFrame(() =>
                    document
                      .getElementById(`turn-${q.id}`)
                      ?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
                  );
                }}
              >
                {q.content}
              </button>
            ))}
          </>
        )}
      </AppShell.Section>

      <AppShell.Section p="md" style={{ borderTop: '1px solid var(--app-line)' }}>
        <Group justify="space-between" wrap="nowrap">
          <HealthBadge />
          <ColorSchemeToggle />
        </Group>
        <Badge mt="sm" variant="outline" color="gray" size="sm" radius="sm" ff={MONO} fw={500}>
          synthetic demo data
        </Badge>
      </AppShell.Section>
    </>
  );
}

export function App() {
  const [page, setPage] = useState<Page>(pageFromHash);
  const [navOpen, { toggle, close }] = useDisclosure(false);
  const chat = useChat();
  // Mantine's `sm` breakpoint is 48em; the top bar only exists on small screens.
  const isMobile = useMediaQuery('(max-width: 47.99em)') ?? false;

  useEffect(() => {
    const onHash = (): void => setPage(pageFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  return (
    <AppShell
      header={{ height: 56, collapsed: !isMobile }}
      navbar={{ width: 272, breakpoint: 'sm', collapsed: { mobile: !navOpen } }}
      padding={0}
      styles={{
        header: { background: 'var(--app-bg)', borderColor: 'var(--app-line)' },
        navbar: { background: 'var(--app-sidebar)', borderColor: 'var(--app-line)' },
      }}
    >
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            <Burger opened={navOpen} onClick={toggle} size="sm" aria-label="Toggle navigation" />
            <Brand />
          </Group>
          <ActionIcon
            variant="default"
            size="lg"
            aria-label="New conversation"
            onClick={() => {
              chat.reset();
              navigate('chat');
            }}
          >
            <IconPlus size={16} />
          </ActionIcon>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar>
        <Sidebar page={page} chat={chat} onNavigate={close} />
      </AppShell.Navbar>

      <AppShell.Main>
        {/* Keep the chat mounted so switching pages does not lose scroll position. */}
        <div hidden={page !== 'chat'}>
          <ChatPanel chat={chat} />
        </div>
        {page === 'documents' && <DocumentsPage />}
      </AppShell.Main>
    </AppShell>
  );
}
