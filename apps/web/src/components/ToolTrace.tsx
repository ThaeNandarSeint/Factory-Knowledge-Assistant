import { Accordion, Badge, Code, Group, Loader, Stack, Text, UnstyledButton } from '@mantine/core';
import { useState } from 'react';
import type { ToolRun } from '../chat/state';
import { SqlResultTable } from './SqlResultTable';

const LABELS: Record<string, string> = {
  search_docs: 'Search documents',
  get_db_schema: 'Read database schema',
  query_factory_db: 'Query production data',
};

function describeInput(run: ToolRun): string {
  const input = (run.input ?? {}) as Record<string, unknown>;
  if (run.name === 'search_docs') {
    const filters = [
      input['station'],
      ...(Array.isArray(input['doc_types']) ? input['doc_types'] : []),
    ].filter(Boolean);
    return `“${String(input['query'] ?? '')}”${filters.length ? ` · ${filters.join(', ')}` : ''}`;
  }
  if (run.name === 'query_factory_db')
    return String(input['purpose'] ?? input['sql'] ?? '').slice(0, 120);
  return '';
}

function StatusIcon({ status }: { status: ToolRun['status'] }) {
  if (status === 'running') return <Loader size={12} />;
  return (
    <Text span c={status === 'ok' ? 'teal' : 'red'} fw={700} size="sm" w={12} ta="center">
      {status === 'ok' ? '✓' : '✕'}
    </Text>
  );
}

function ToolDetails({ run }: { run: ToolRun }) {
  const data = run.data;
  if (!data)
    return (
      <Text size="sm" c="dimmed">
        Running…
      </Text>
    );
  switch (data.kind) {
    case 'search':
      return (
        <Stack gap={6}>
          <Group gap="xs">
            <Text size="xs" c="dimmed">
              Retrieval quality
            </Text>
            <Badge
              size="xs"
              color={data.quality === 'good' ? 'teal' : data.quality === 'weak' ? 'yellow' : 'red'}
              variant="light"
            >
              {data.quality}
            </Badge>
          </Group>
          {data.results.map((r, i) => (
            <div key={r.chunkId}>
              <Text size="sm" fw={500}>
                {i + 1}. {r.citation}
              </Text>
              <Text size="xs" c="dimmed">
                vector #{r.vectorRank ?? '–'} · keyword #{r.keywordRank ?? '–'} · RRF{' '}
                {r.score.toFixed(4)}
                {r.sectionHeading ? ` · ${r.sectionHeading}` : ''}
              </Text>
            </div>
          ))}
        </Stack>
      );
    case 'sql':
      return <SqlResultTable outcome={data.outcome} />;
    case 'schema':
      return (
        <Text size="sm" c="dimmed">
          Returned the descriptions of the four factory views.
        </Text>
      );
    case 'error':
      return (
        <Text size="sm" c="red">
          {data.message}
        </Text>
      );
  }
}

export function ToolTrace({ tools, streaming }: { tools: readonly ToolRun[]; streaming: boolean }) {
  const [open, setOpen] = useState(false);
  if (tools.length === 0) return null;
  const running = tools.find((t) => t.status === 'running');
  const failed = tools.filter((t) => t.status === 'error').length;

  return (
    <div>
      <UnstyledButton onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <Group gap={6}>
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            aria-hidden="true"
            style={{
              transform: open ? 'rotate(90deg)' : 'none',
              transition: 'transform 120ms',
              color: 'var(--mantine-color-dimmed)',
            }}
          >
            <path
              d="M3 1.5 L7 5 L3 8.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
          <Text size="xs" c="dimmed" fw={500}>
            Tool trace · {tools.length} call{tools.length === 1 ? '' : 's'}
            {failed > 0 ? ` · ${failed} failed` : ''}
          </Text>
          {streaming && running && (
            <Group gap={4}>
              <Loader size={10} />
              <Text size="xs" c="dimmed">
                {LABELS[running.name] ?? running.name}…
              </Text>
            </Group>
          )}
        </Group>
      </UnstyledButton>
      {/* Plain conditional render: Collapse fixes its height, which clips accordion panels opened later. */}
      {open && (
        <Accordion multiple variant="contained" mt="xs" chevronPosition="right">
          {tools.map((run) => (
            <Accordion.Item key={run.id} value={run.id}>
              <Accordion.Control>
                <Group gap="xs" wrap="nowrap">
                  <StatusIcon status={run.status} />
                  <Code>{run.name}</Code>
                  <Text size="xs" c="dimmed" lineClamp={1} style={{ flex: 1 }}>
                    {describeInput(run)}
                  </Text>
                  {run.summary && (
                    <Text
                      size="xs"
                      c={run.status === 'error' ? 'red' : 'dimmed'}
                      lineClamp={1}
                      maw={260}
                    >
                      {run.summary}
                    </Text>
                  )}
                  {run.durationMs !== undefined && (
                    <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
                      {run.durationMs} ms
                    </Text>
                  )}
                </Group>
              </Accordion.Control>
              <Accordion.Panel>
                <ToolDetails run={run} />
              </Accordion.Panel>
            </Accordion.Item>
          ))}
        </Accordion>
      )}
    </div>
  );
}
