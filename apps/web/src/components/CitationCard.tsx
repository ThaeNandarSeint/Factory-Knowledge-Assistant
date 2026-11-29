import { Anchor, Badge, Card, Group, Text } from '@mantine/core';
import { documentFileUrl } from '../api/client';
import type { Citation } from '../api/types';

interface Props {
  citation: Citation;
  index: number;
}

export function CitationCard({ citation, index }: Props) {
  const isPdf = citation.mimeType === 'application/pdf';
  const location = isPdf
    ? `p. ${citation.page ?? 1}`
    : (citation.sectionHeading?.split(' > ').pop() ?? 'document');

  return (
    <Card withBorder padding="sm" radius="md">
      <Group gap="xs" wrap="nowrap" mb={6} align="flex-start">
        <Badge size="sm" variant="light" circle>
          {index}
        </Badge>
        <Text fw={600} size="sm" lineClamp={2} style={{ flex: 1 }}>
          {citation.title}
        </Text>
        <Badge size="sm" variant="outline" color="gray" style={{ flexShrink: 0 }}>
          {isPdf ? location : `§ ${location}`}
        </Badge>
      </Group>
      <Text size="sm" c="dimmed" lineClamp={3} mb={8}>
        {citation.snippet}
      </Text>
      <Anchor
        href={documentFileUrl(citation.docId, citation.page)}
        target="_blank"
        rel="noopener noreferrer"
        size="sm"
      >
        {isPdf ? `Open PDF at page ${citation.page ?? 1} ↗` : 'Open document ↗'}
      </Anchor>
    </Card>
  );
}
