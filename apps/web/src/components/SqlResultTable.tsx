import { Alert, Badge, Button, Code, Group, ScrollArea, Stack, Table, Text } from '@mantine/core';
import { useState } from 'react';
import type { JsonValue, QueryOutcome } from '../api/types';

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

export function SqlResultTable({ outcome }: { outcome: QueryOutcome }) {
  const [showAll, setShowAll] = useState(false);

  if (!outcome.ok) {
    return (
      <Alert
        color="red"
        variant="light"
        title={outcome.stage === 'guard' ? 'Query rejected by the SQL guard' : 'Query failed'}
      >
        <Text size="sm" mb="xs">
          {outcome.error}
        </Text>
        <Code block>{outcome.sql ?? outcome.originalSql}</Code>
      </Alert>
    );
  }

  const rows = showAll ? outcome.rows : outcome.rows.slice(0, PREVIEW_ROWS);
  return (
    <Stack gap="xs">
      <Code block style={{ whiteSpace: 'pre-wrap' }}>
        {outcome.sql}
      </Code>
      <Group gap="xs">
        <Text size="xs" c="dimmed">
          {outcome.rowCount} row{outcome.rowCount === 1 ? '' : 's'} · {outcome.durationMs} ms ·{' '}
          {outcome.relations.join(', ')}
        </Text>
        {outcome.truncated && (
          <Badge size="xs" color="yellow" variant="light">
            row cap reached
          </Badge>
        )}
      </Group>
      {outcome.rowCount > 0 && (
        <ScrollArea.Autosize mah={360} type="auto">
          <Table striped highlightOnHover withTableBorder fz="xs" stickyHeader>
            <Table.Thead>
              <Table.Tr>
                {outcome.columns.map((c) => (
                  <Table.Th key={c.name}>{c.name}</Table.Th>
                ))}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((row, i) => (
                <Table.Tr key={i}>
                  {outcome.columns.map((c) => (
                    <Table.Td key={c.name} style={{ whiteSpace: 'nowrap' }}>
                      {formatCell(c.name, row[c.name] ?? null)}
                    </Table.Td>
                  ))}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea.Autosize>
      )}
      {outcome.rows.length > PREVIEW_ROWS && (
        <Button
          variant="subtle"
          size="compact-xs"
          onClick={() => setShowAll((v) => !v)}
          w="fit-content"
        >
          {showAll ? 'Show fewer rows' : `Show all ${outcome.rows.length} rows`}
        </Button>
      )}
    </Stack>
  );
}
