import { Badge, Box, Group, Loader, Stack, Text, UnstyledButton } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import type { ToolRun } from '../chat/state';
import { MONO } from '../theme';
import { IconCheck, IconChevron, IconDatabase, IconSearch, IconTable, IconX } from './icons';
import { SqlResultTable } from './SqlResultTable';

const LABELS: Record<string, string> = {
  search_docs: 'Searched documents',
  get_db_schema: 'Read database schema',
  query_factory_db: 'Queried production data',
};

const ICONS: Record<string, ReactNode> = {
  search_docs: <IconSearch size={13} />,
  get_db_schema: <IconTable size={13} />,
  query_factory_db: <IconDatabase size={13} />,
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
    return String(input['purpose'] ?? input['sql'] ?? '').slice(0, 140);
  return '';
}

function StatusDot({ status }: { status: ToolRun['status'] }) {
  const color =
    status === 'running'
      ? 'var(--mantine-color-signal-5)'
      : status === 'ok'
        ? 'var(--mantine-color-teal-6)'
        : 'var(--mantine-color-red-6)';
  return (
    <Box
      w={18}
      h={18}
      style={{
        borderRadius: 999,
        border: `1.5px solid ${color}`,
        color,
        display: 'grid',
        placeItems: 'center',
        background: 'var(--app-bg)',
        flexShrink: 0,
      }}
    >
      {status === 'running' ? (
        <Loader size={9} color="signal.5" />
      ) : status === 'ok' ? (
        <IconCheck size={11} strokeWidth={2.6} />
      ) : (
        <IconX size={11} strokeWidth={2.6} />
      )}
    </Box>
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
        <Stack gap={8}>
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
              <Text size="11px" c="dimmed" ff={MONO}>
                vec #{r.vectorRank ?? '–'} · kw #{r.keywordRank ?? '–'} · rrf {r.score.toFixed(4)}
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

function TraceStep({ run, last }: { run: ToolRun; last: boolean }) {
  const [open, setOpen] = useState(false);
  const detail = describeInput(run);
  return (
    <Group align="flex-start" gap={10} wrap="nowrap" pos="relative">
      {!last && (
        <Box
          pos="absolute"
          left={8.5}
          top={20}
          bottom={-6}
          w={1}
          style={{ background: 'var(--app-line)' }}
        />
      )}
      <StatusDot status={run.status} />
      <Box style={{ flex: 1, minWidth: 0 }} pb={last ? 0 : 10}>
        <UnstyledButton
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          disabled={!run.data}
          w="100%"
        >
          <Group gap={6} wrap="nowrap">
            <Text c="dimmed" span style={{ display: 'flex' }}>
              {ICONS[run.name]}
            </Text>
            <Text size="sm" fw={500} style={{ flexShrink: 0 }}>
              {LABELS[run.name] ?? run.name}
            </Text>
            {run.summary && (
              <Text size="xs" c={run.status === 'error' ? 'red' : 'dimmed'} truncate>
                · {run.summary}
              </Text>
            )}
            <Box style={{ flex: 1 }} />
            {run.durationMs !== undefined && (
              <Text size="11px" c="dimmed" ff={MONO} style={{ flexShrink: 0 }}>
                {run.durationMs} ms
              </Text>
            )}
            {run.data && (
              <Text c="dimmed" span style={{ display: 'flex', flexShrink: 0 }}>
                <IconChevron
                  size={13}
                  style={{
                    transform: open ? 'rotate(90deg)' : 'none',
                    transition: 'transform 120ms',
                  }}
                />
              </Text>
            )}
          </Group>
          {detail && (
            <Text size="xs" c="dimmed" ff={MONO} lineClamp={open ? undefined : 1} mt={2}>
              {detail}
            </Text>
          )}
        </UnstyledButton>
        {open && (
          <Box mt="xs" mb={4}>
            <ToolDetails run={run} />
          </Box>
        )}
      </Box>
    </Group>
  );
}

export function ToolTrace({ tools, streaming }: { tools: readonly ToolRun[]; streaming: boolean }) {
  const [open, setOpen] = useState(false);
  if (tools.length === 0) return null;
  const running = tools.find((t) => t.status === 'running');
  const failed = tools.filter((t) => t.status === 'error').length;
  const expanded = open || (streaming && tools.length > 0);

  return (
    <Box
      className="app-surface"
      style={{ borderRadius: 'var(--mantine-radius-md)', background: 'transparent' }}
      px="sm"
      py={8}
    >
      <UnstyledButton onClick={() => setOpen((o) => !o)} aria-expanded={expanded} w="100%">
        <Group gap={8} wrap="nowrap">
          <IconChevron
            size={13}
            style={{
              transform: expanded ? 'rotate(90deg)' : 'none',
              transition: 'transform 120ms',
              color: 'var(--mantine-color-dimmed)',
              flexShrink: 0,
            }}
          />
          <Text size="xs" fw={600} c="dimmed" ff={MONO} tt="uppercase">
            {streaming && running ? 'Working' : 'Steps'} · {tools.length}
            {failed > 0 ? ` · ${failed} failed` : ''}
          </Text>
          {!expanded && (
            <Text size="xs" c="dimmed" truncate>
              {[...new Set(tools.map((t) => LABELS[t.name] ?? t.name))].join(' → ')}
            </Text>
          )}
        </Group>
      </UnstyledButton>
      {expanded && (
        <Stack gap={0} mt={10}>
          {tools.map((run, i) => (
            <TraceStep key={run.id} run={run} last={i === tools.length - 1} />
          ))}
        </Stack>
      )}
    </Box>
  );
}
