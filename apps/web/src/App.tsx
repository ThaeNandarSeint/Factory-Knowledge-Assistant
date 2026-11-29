import { AppShell, Container, Group, SegmentedControl, Text, Title } from '@mantine/core';
import { useEffect, useState } from 'react';
import { ChatPanel } from './components/ChatPanel';
import { DocumentsPage } from './components/DocumentsPage';
import { HealthBadge } from './components/HealthBadge';

type Page = 'chat' | 'documents';

/** Tiny hash router: #/documents or (default) chat. No router dependency. */
const pageFromHash = (): Page =>
  window.location.hash.startsWith('#/documents') ? 'documents' : 'chat';

export function App() {
  const [page, setPage] = useState<Page>(pageFromHash);

  useEffect(() => {
    const onHash = (): void => setPage(pageFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const navigate = (next: Page): void => {
    window.location.hash = next === 'documents' ? '#/documents' : '#/';
  };

  return (
    <AppShell header={{ height: 60 }} padding="md">
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            <Title order={4} style={{ whiteSpace: 'nowrap' }} visibleFrom="sm">
              Factory Knowledge Assistant
            </Title>
            <Title order={5} style={{ whiteSpace: 'nowrap' }} hiddenFrom="sm">
              FKA
            </Title>
            <Text size="xs" c="dimmed" visibleFrom="sm">
              synthetic demo data
            </Text>
          </Group>
          <Group gap="md" wrap="nowrap">
            <SegmentedControl
              size="sm"
              value={page}
              onChange={(v) => navigate(v as Page)}
              data={[
                { value: 'chat', label: 'Chat' },
                { value: 'documents', label: 'Documents' },
              ]}
            />
            <HealthBadge />
          </Group>
        </Group>
      </AppShell.Header>
      <AppShell.Main>
        <Container size={page === 'chat' ? 860 : 'lg'} px={0}>
          {/* Keep the chat mounted so switching pages does not lose the conversation. */}
          <div hidden={page !== 'chat'}>
            <ChatPanel />
          </div>
          {page === 'documents' && <DocumentsPage />}
        </Container>
      </AppShell.Main>
    </AppShell>
  );
}
