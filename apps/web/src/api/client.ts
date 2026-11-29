import { SseParser } from './sse';
import type { ChatEvent, DocType, DocumentSummary, IngestResult } from './types';

export interface DbHealth {
  ok: boolean;
  latencyMs: number;
  pgvector?: string;
  error?: string;
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  uptimeS: number;
  checks: { db: DbHealth; dbReadOnly: DbHealth };
}

const API_BASE = '/api';

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    return body.error ?? `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

/** /health returns 503 with a JSON body when degraded, so parse the body regardless of status. */
export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const res = await fetch(`${API_BASE}/health`, { signal: signal ?? null });
  if (!(res.headers.get('content-type') ?? '').includes('application/json')) {
    throw new Error(`API unreachable (HTTP ${res.status})`);
  }
  return (await res.json()) as HealthResponse;
}

export interface ChatMessageInput {
  role: 'user' | 'assistant';
  content: string;
}

/** POSTs the conversation and calls `onEvent` for every server-sent event until the stream ends. */
export async function streamChat(
  messages: readonly ChatMessageInput[],
  onEvent: (event: ChatEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`${API_BASE}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify({ messages }),
    signal: signal ?? null,
  });
  if (!res.ok || !res.body) throw new Error(await errorMessage(res));

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  const parser = new SseParser();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    for (const message of parser.push(value)) onEvent(JSON.parse(message.data) as ChatEvent);
  }
}

export async function listDocuments(signal?: AbortSignal): Promise<DocumentSummary[]> {
  const res = await fetch(`${API_BASE}/documents`, { signal: signal ?? null });
  if (!res.ok) throw new Error(await errorMessage(res));
  return ((await res.json()) as { documents: DocumentSummary[] }).documents;
}

/** URL that opens the original file; PDFs jump to `page` in the browser's viewer. */
export function documentFileUrl(docId: string, page?: number | null): string {
  return `${API_BASE}/documents/${encodeURIComponent(docId)}/file${page ? `#page=${page}` : ''}`;
}

export interface UploadOptions {
  docType: DocType;
  station?: string | null;
  title?: string;
  replace?: boolean;
}

export async function uploadDocument(file: File, options: UploadOptions): Promise<IngestResult> {
  const params = new URLSearchParams({ filename: file.name, doc_type: options.docType });
  if (options.station) params.set('station', options.station);
  if (options.title?.trim()) params.set('title', options.title.trim());
  if (options.replace) params.set('replace', '1');
  const contentType = file.name.toLowerCase().endsWith('.pdf')
    ? 'application/pdf'
    : 'text/markdown';

  const res = await fetch(`${API_BASE}/documents?${params.toString()}`, {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body: file,
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  return ((await res.json()) as { result: IngestResult }).result;
}
