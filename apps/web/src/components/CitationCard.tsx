import { Group, Paper, Text } from '@mantine/core';
import { documentFileUrl } from '../api/client';
import type { Citation } from '../api/types';
import { docAccent, MONO } from '../theme';
import { IconExternal } from './icons';

interface Props {
  citation: Citation;
  index: number;
}

/** A source the answer cites; the whole card opens the document at the cited page. */
export function CitationCard({ citation, index }: Props) {
  const isPdf = citation.mimeType === 'application/pdf';
  const location = isPdf
    ? `p. ${citation.page ?? 1}`
    : `§ ${citation.sectionHeading?.split(' > ').pop() ?? 'document'}`;
  const accent = docAccent(citation.title);

  return (
    <Paper
      component="a"
      href={documentFileUrl(citation.docId, citation.page)}
      target="_blank"
      rel="noopener noreferrer"
      className="app-surface app-source"
      p="sm"
      radius="md"
      style={{
        borderLeftColor: `var(--mantine-color-${accent.color}-6)`,
        textDecoration: 'none',
        color: 'inherit',
        display: 'block',
      }}
      aria-label={`Open ${citation.title}, ${location}`}
    >
      <Group justify="space-between" gap="xs" wrap="nowrap" mb={4}>
        <Text size="10px" ff={MONO} c="dimmed" tt="uppercase" fw={600}>
          [{index}] {accent.kind} · {location}
        </Text>
        <Text c="dimmed" span style={{ display: 'flex' }}>
          <IconExternal size={13} />
        </Text>
      </Group>
      <Text fw={600} size="sm" lineClamp={2} mb={4}>
        {citation.title}
      </Text>
      <Text size="xs" c="dimmed" lineClamp={3} style={{ lineHeight: 1.5 }}>
        {citation.snippet}
      </Text>
    </Paper>
  );
}
