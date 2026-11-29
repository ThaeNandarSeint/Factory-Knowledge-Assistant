import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  CopyButton,
  Group,
  Paper,
  ScrollArea,
  Table,
  Text,
} from '@mantine/core';
import { useState } from 'react';
import type { JsonValue, QueryOutcome } from '../api/types';
import { MONO } from '../theme';
import { IconAlert, IconCheck, IconCopy, IconDatabase } from './icons';

const PREVIEW_ROWS = 15;

/** fpy and *_rate columns hold 0..1 ratios; show them as percentages. */
export function formatCell(column: string, value: JsonValue): string {
  if (value === null) return '—';
  if (typeof value === 'number') {
    if (/(^|_)(fpy|rate|yield)$/.test(column) && value >= 0 && value <= 1)
      return `${(value * 100).toFixed(1)} %`;
    return Number.isInteger(value)
      ? value.toLocaleString()
      : value.toLocaleString(undefined, { maximumFractionDigits: 3 });
  }
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value))
    return value.replace('T', ' ').slice(0, 19) + ' UTC';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function SqlBlock({ sql }: { sql: string }) {
  return (
    <Box pos="relative">
      <pre className="app-code">{sql}</pre>
      <CopyButton value={sql}>
        {({ copied, copy }) => (
          <ActionIcon
            onClick={copy}
            variant="subtle"
            color="gray"
            size="sm"
            pos="absolute"
            top={6}
            right={6}
            aria-label="Copy SQL"
          >
            {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
          </ActionIcon>
        )}
      </CopyButton>
    </Box>
  );
}

export function SqlResultTable({ outcome }: { outcome: QueryOutcome }) {
  const [showAll, setShowAll] = useState(false);
  const [showSql, setShowSql] = useState(false);

  if (!outcome.ok) {
    return (
      <Alert
        color="red"
        variant="light"
        icon={<IconAlert size={18} />}
        title={outcome.stage === 'guard' ? 'Query rejected by the SQL guard' : 'Query failed'}
      >
        <Text size="sm" mb="xs">
          {outcome.error}
        </Text>
        <SqlBlock sql={outcome.sql ?? outcome.originalSql} />
      </Alert>
    );
  }

  const rows = showAll ? outcome.rows : outcome.rows.slice(0, PREVIEW_ROWS);
  return (
    <Paper className="app-surface" radius="md" style={{ overflow: 'hidden' }}>
      <Group
        justify="space-between"
        gap="xs"
        px="sm"
        py={8}
        wrap="nowrap"
        style={{ borderBottom: '1px solid var(--app-line)' }}
      >
        <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
          <Text c="dimmed" span style={{ display: 'flex', flexShrink: 0 }}>
            <IconDatabase size={15} />
          </Text>
          <Text size="xs" ff={MONO} truncate>
            {outcome.relations.join(', ')}
          </Text>
          <Text size="xs" c="dimmed" ff={MONO} style={{ flexShrink: 0 }}>
            {outcome.rowCount} row{outcome.rowCount === 1 ? '' : 's'} · {outcome.durationMs} ms
          </Text>
          {outcome.truncated && (
            <Badge size="xs" color="yellow" variant="light" style={{ flexShrink: 0 }}>
              row cap
            </Badge>
          )}
        </Group>
        <Button
          variant="subtle"
          color="gray"
          size="compact-xs"
          onClick={() => setShowSql((v) => !v)}
          style={{ flexShrink: 0 }}
        >
          {showSql ? 'Hide SQL' : 'SQL'}
        </Button>
      </Group>
      {showSql && (
        <Box p="xs" style={{ borderBottom: '1px solid var(--app-line)' }}>
          <SqlBlock sql={outcome.sql} />
        </Box>
      )}
      {outcome.rowCount > 0 && (
        <ScrollArea.Autosize mah={340} type="auto">
          <Table striped highlightOnHover fz="xs" stickyHeader verticalSpacing={6}>
            <Table.Thead>
              <Table.Tr>
                {outcome.columns.map((c) => (
                  <Table.Th
                    key={c.name}
                    ff={MONO}
                    fw={600}
                    ta={typeof outcome.rows[0]?.[c.name] === 'number' ? 'right' : undefined}
                    style={{ whiteSpace: 'nowrap' }}
                  >
                    {c.name}
                  </Table.Th>
                ))}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((row, i) => (
                <Table.Tr key={i}>
                  {outcome.columns.map((c) => {
                    const v = row[c.name] ?? null;
                    return (
                      <Table.Td
                        key={c.name}
                        ta={typeof v === 'number' ? 'right' : undefined}
                        style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}
                      >
                        {formatCell(c.name, v)}
                      </Table.Td>
                    );
                  })}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea.Autosize>
      )}
      {outcome.rows.length > PREVIEW_ROWS && (
        <Box px="sm" py={6} style={{ borderTop: '1px solid var(--app-line)' }}>
          <Button
            variant="subtle"
            size="compact-xs"
            color="gray"
            onClick={() => setShowAll((v) => !v)}
          >
            {showAll ? 'Show fewer rows' : `Show all ${outcome.rows.length} rows`}
          </Button>
        </Box>
      )}
    </Paper>
  );
}
