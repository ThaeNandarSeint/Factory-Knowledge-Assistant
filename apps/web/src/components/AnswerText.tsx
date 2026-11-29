import { Code, List, Table, Text, Title, Tooltip } from '@mantine/core';
import { Fragment, type ReactNode } from 'react';
import { documentFileUrl } from '../api/client';
import type { Citation } from '../api/types';
import { looksLikeCitation, parseBlocks, parseInline } from '../chat/markdown';

interface Props {
  text: string;
  citations: readonly Citation[];
  /** While streaming, unknown citations are not flagged yet (they are checked at the end). */
  final: boolean;
}

function CitationChip({
  label,
  citation,
  final,
}: {
  label: string;
  citation?: Citation;
  final: boolean;
}) {
  if (citation) {
    return (
      <a
        className="app-cite"
        href={documentFileUrl(citation.docId, citation.page)}
        target="_blank"
        rel="noopener noreferrer"
        title={`${citation.title}${citation.page ? ` · page ${citation.page}` : ''}`}
      >
        {label}
      </a>
    );
  }
  if (!final)
    return (
      <span className="app-cite" data-state="pending">
        {label}
      </span>
    );
  return (
    <Tooltip label="Not found among the passages retrieved for this answer" withArrow>
      <span className="app-cite" data-state="unverified">
        {label}
      </span>
    </Tooltip>
  );
}

function InlineText({
  text,
  citations,
  final,
}: {
  text: string;
  citations: readonly Citation[];
  final: boolean;
}) {
  const byLabel = new Map(citations.map((c) => [c.label, c]));
  const nodes: ReactNode[] = parseInline(
    text,
    (label) => byLabel.has(label) || looksLikeCitation(label),
  ).map((part, i) => {
    switch (part.kind) {
      case 'bold':
        return <strong key={i}>{part.value}</strong>;
      case 'italic':
        return <em key={i}>{part.value}</em>;
      case 'code':
        return <Code key={i}>{part.value}</Code>;
      case 'cite':
        return (
          <CitationChip
            key={i}
            label={part.value}
            citation={byLabel.get(part.value)}
            final={final}
          />
        );
      case 'text':
        return <Fragment key={i}>{part.value}</Fragment>;
    }
  });
  return <>{nodes}</>;
}

export function AnswerText({ text, citations, final }: Props) {
  return (
    <div>
      {parseBlocks(text).map((block, i) => {
        switch (block.kind) {
          case 'heading':
            return (
              <Title key={i} order={Math.min(block.level + 2, 6) as 3 | 4 | 5 | 6} mt="sm" mb={4}>
                <InlineText text={block.text} citations={citations} final={final} />
              </Title>
            );
          case 'paragraph':
            return (
              <Text key={i} mb="xs" style={{ lineHeight: 1.65 }}>
                <InlineText text={block.text} citations={citations} final={final} />
              </Text>
            );
          case 'list':
            return (
              <List key={i} type={block.ordered ? 'ordered' : 'unordered'} mb="xs" spacing={4}>
                {block.items.map((item, j) => (
                  <List.Item key={j}>
                    <InlineText text={item} citations={citations} final={final} />
                  </List.Item>
                ))}
              </List>
            );
          case 'table':
            return (
              <Table key={i} withTableBorder striped mb="xs" fz="sm" className="app-surface">
                <Table.Thead>
                  <Table.Tr>
                    {block.header.map((h, j) => (
                      <Table.Th key={j}>{h}</Table.Th>
                    ))}
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {block.rows.map((row, r) => (
                    <Table.Tr key={r}>
                      {row.map((cell, c) => (
                        <Table.Td key={c}>
                          <InlineText text={cell} citations={citations} final={final} />
                        </Table.Td>
                      ))}
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            );
        }
      })}
    </div>
  );
}
