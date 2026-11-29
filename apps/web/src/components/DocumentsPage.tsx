import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Checkbox,
  FileInput,
  Group,
  Loader,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useCallback, useEffect, useState } from 'react';
import { documentFileUrl, listDocuments, uploadDocument } from '../api/client';
import { MONO } from '../theme';
import { IconUpload } from './icons';
import { DOC_TYPES, type DocType, type DocumentSummary, type IngestResult } from '../api/types';

const TYPE_LABEL: Record<string, string> = {
  sop: 'SOP',
  work_instruction: 'Work instruction',
  defect_report: 'Defect report',
  manual: 'Manual',
};
const TYPE_COLOR: Record<string, string> = {
  sop: 'blue',
  work_instruction: 'teal',
  defect_report: 'orange',
  manual: 'gray',
};
const STATIONS = ['ST1', 'ST2', 'ST3', 'ST4', 'ST5', 'ST6'];
const MAX_UPLOAD_MB = 20;

function UploadCard({ onUploaded }: { onUploaded: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [docType, setDocType] = useState<DocType>('sop');
  const [station, setStation] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<
    { ok: true; value: IngestResult } | { ok: false; error: string } | null
  >(null);

  const tooBig = file !== null && file.size > MAX_UPLOAD_MB * 1024 * 1024;

  const submit = async (): Promise<void> => {
    if (!file || tooBig) return;
    setBusy(true);
    setResult(null);
    try {
      const value = await uploadDocument(file, { docType, station, title, replace });
      setResult({ ok: true, value });
      setFile(null);
      setTitle('');
      onUploaded();
    } catch (err) {
      setResult({ ok: false, error: err instanceof Error ? err.message : 'Upload failed' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card radius="md" padding="lg" className="app-surface">
      <Title order={4} mb="xs">
        Upload a document
      </Title>
      <Text size="sm" c="dimmed" mb="md">
        PDF or Markdown, up to {MAX_UPLOAD_MB} MB. It is chunked, embedded and searchable as soon as
        the upload finishes.
      </Text>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
        <FileInput
          label="File"
          placeholder="Choose a .pdf or .md file"
          accept=".pdf,.md,.markdown,application/pdf,text/markdown"
          value={file}
          onChange={setFile}
          clearable
          error={tooBig ? `Larger than ${MAX_UPLOAD_MB} MB` : undefined}
        />
        <Select
          label="Document type"
          data={DOC_TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] ?? t }))}
          value={docType}
          onChange={(v) => v && setDocType(v as DocType)}
          allowDeselect={false}
        />
        <Select
          label="Station"
          placeholder="All stations"
          data={STATIONS}
          value={station}
          onChange={setStation}
          clearable
        />
        <TextInput
          label="Title"
          placeholder="Taken from the file if empty"
          value={title}
          onChange={(e) => setTitle(e.currentTarget.value)}
        />
      </SimpleGrid>
      <Group justify="space-between" mt="md">
        <Checkbox
          label="Replace an existing upload with the same name"
          checked={replace}
          onChange={(e) => setReplace(e.currentTarget.checked)}
        />
        <Button
          onClick={() => void submit()}
          loading={busy}
          disabled={!file || tooBig}
          leftSection={<IconUpload size={16} />}
        >
          Upload and ingest
        </Button>
      </Group>
      {result?.ok && (
        <Alert
          mt="md"
          color="teal"
          variant="light"
          title={result.value.status === 'unchanged' ? 'Already up to date' : 'Ingested'}
        >
          {result.value.title ?? result.value.sourcePath}
          {result.value.chunks !== undefined ? ` · ${result.value.chunks} chunks` : ''}
          {result.value.pages ? ` · ${result.value.pages} pages` : ''}
        </Alert>
      )}
      {result && !result.ok && (
        <Alert mt="md" color="red" variant="light" title="Upload failed">
          {result.error}
        </Alert>
      )}
    </Card>
  );
}

export function DocumentsPage() {
  const [docs, setDocs] = useState<DocumentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  const load = useCallback(() => {
    const ctrl = new AbortController();
    listDocuments(ctrl.signal)
      .then((d) => {
        setDocs(d);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!ctrl.signal.aborted)
          setError(err instanceof Error ? err.message : 'Could not load documents');
      });
    return () => ctrl.abort();
  }, []);

  useEffect(() => load(), [load]);

  const q = filter.trim().toLowerCase();
  const visible = (docs ?? []).filter(
    (d) =>
      !q ||
      d.title.toLowerCase().includes(q) ||
      (d.stationCode ?? '').toLowerCase() === q ||
      d.docType.includes(q),
  );

  return (
    <Stack gap="lg" py="xl" px="md" maw={1100} mx="auto">
      <div>
        <Title order={2} fz={26}>
          Documents
        </Title>
        <Text c="dimmed" size="sm" mt={4}>
          The SOPs, work instructions, defect reports and manuals the assistant searches.
        </Text>
        {docs && (
          <Group gap="xl" mt="md">
            {[
              ['Documents', docs.length],
              ['Pages', docs.reduce((n, d) => n + (d.pageCount ?? 0), 0)],
              ['Chunks', docs.reduce((n, d) => n + d.chunkCount, 0)],
            ].map(([label, value]) => (
              <div key={label}>
                <Text fz={22} fw={650} style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {value}
                </Text>
                <Text size="10px" c="dimmed" tt="uppercase" ff={MONO} fw={700}>
                  {label}
                </Text>
              </div>
            ))}
          </Group>
        )}
      </div>
      <UploadCard onUploaded={() => load()} />

      <Card radius="md" padding="lg" className="app-surface">
        <Group justify="space-between" mb="md">
          <Title order={4}>Library</Title>
          <TextInput
            placeholder="Filter by title, type or station"
            value={filter}
            onChange={(e) => setFilter(e.currentTarget.value)}
            w={260}
            size="sm"
          />
        </Group>
        {error && (
          <Alert color="red" variant="light">
            {error}
          </Alert>
        )}
        {!docs && !error && <Loader size="sm" />}
        {docs && (
          <Table.ScrollContainer minWidth={640}>
            <Table highlightOnHover verticalSpacing="xs" fz="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Title</Table.Th>
                  <Table.Th>Type</Table.Th>
                  <Table.Th>Station</Table.Th>
                  <Table.Th ta="right">Pages</Table.Th>
                  <Table.Th ta="right">Chunks</Table.Th>
                  <Table.Th>Updated</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {visible.map((d) => (
                  <Table.Tr key={d.docId}>
                    <Table.Td>
                      <Anchor
                        href={documentFileUrl(d.docId)}
                        target="_blank"
                        rel="noopener noreferrer"
                        size="sm"
                      >
                        {d.title}
                      </Anchor>
                      <Text size="xs" c="dimmed">
                        {d.sourcePath}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Badge size="sm" variant="light" color={TYPE_COLOR[d.docType] ?? 'gray'}>
                        {TYPE_LABEL[d.docType] ?? d.docType}
                      </Badge>
                    </Table.Td>
                    <Table.Td>
                      {d.stationCode ?? (
                        <Text span c="dimmed" size="sm">
                          all
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td ta="right">{d.pageCount ?? '—'}</Table.Td>
                    <Table.Td ta="right">{d.chunkCount}</Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {new Date(d.updatedAt).toLocaleString()}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
        {docs && visible.length === 0 && (
          <Text size="sm" c="dimmed" mt="sm">
            {docs.length === 0
              ? 'No documents yet. Run `pnpm ingest` or upload one above.'
              : 'No documents match the filter.'}
          </Text>
        )}
      </Card>
    </Stack>
  );
}
