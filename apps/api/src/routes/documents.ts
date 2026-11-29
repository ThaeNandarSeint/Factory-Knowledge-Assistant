import { createReadStream } from 'node:fs';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { IngestResult } from '../ingestion/ingest.js';
import type { DocumentSummary } from '../ingestion/repository.js';
import { DOC_TYPES, type DocType, type DocumentMetadata } from '../ingestion/types.js';

export interface DocumentStore {
  list(): Promise<DocumentSummary[]>;
  get(docId: string): Promise<DocumentSummary | null>;
}

export interface DocumentsDeps {
  store: DocumentStore;
  docsDir: string;
  /** null when ingestion is unavailable (e.g. no embedding key): uploads answer 503. */
  ingest: ((absPath: string, overrides: Partial<DocumentMetadata>) => Promise<IngestResult>) | null;
  unavailableReason?: string;
  maxUploadBytes?: number;
}

const DEFAULT_MAX_UPLOAD = 20 * 1024 * 1024;
const UPLOAD_DIR = 'uploads';
const FOLDER: Record<DocType, string> = {
  sop: 'sops',
  work_instruction: 'work-instructions',
  defect_report: 'defect-reports',
  manual: 'manuals',
};
const UPLOAD_CONTENT_TYPES = ['application/pdf', 'text/markdown', 'application/octet-stream'];

const uploadQuery = z.object({
  filename: z.string().min(1).max(200),
  doc_type: z.enum(DOC_TYPES),
  station: z
    .string()
    .regex(/^ST[1-6]$/)
    .optional(),
  title: z.string().trim().min(3).max(200).optional(),
  replace: z.enum(['0', '1', 'true', 'false']).optional(),
});

/** "My SOP (v2).PDF" → "My-SOP-v2-.pdf"; null if the extension is not ingestible. */
export function safeFilename(name: string): string | null {
  const ext = extname(name).toLowerCase();
  if (!['.pdf', '.md', '.markdown'].includes(ext)) return null;
  const stem = basename(name, extname(name))
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+/, '')
    .slice(0, 100);
  return stem ? `${stem}${ext}` : null;
}

/** Absolute path for a stored source_path, or null if it would leave DOCS_DIR. */
export function resolveInside(docsDir: string, sourcePath: string): string | null {
  if (isAbsolute(sourcePath)) return null;
  const abs = resolve(docsDir, sourcePath);
  const rel = relative(docsDir, abs);
  return rel === '' || rel.startsWith('..') || isAbsolute(rel) ? null : abs;
}

function looksLike(ext: string, bytes: Buffer): boolean {
  if (ext === '.pdf') return bytes.subarray(0, 5).toString('latin1') === '%PDF-';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false,
  );

export const documentsRoutes: FastifyPluginAsync<DocumentsDeps> = async (app, deps) => {
  const maxBytes = deps.maxUploadBytes ?? DEFAULT_MAX_UPLOAD;
  // Raw-body uploads (the browser sends the File as the request body) — no multipart plugin.
  app.addContentTypeParser(
    UPLOAD_CONTENT_TYPES,
    { parseAs: 'buffer', bodyLimit: maxBytes },
    (_req, body, done) => done(null, body),
  );

  app.get('/documents', async () => ({ documents: await deps.store.list() }));

  app.get<{ Params: { id: string } }>('/documents/:id/file', async (request, reply) => {
    const doc = await deps.store.get(request.params.id);
    if (!doc) return reply.code(404).send({ error: 'document not found' });
    const abs = resolveInside(deps.docsDir, doc.sourcePath);
    if (!abs || !(await exists(abs))) return reply.code(404).send({ error: 'file not available' });

    const isPdf = doc.mimeType === 'application/pdf';
    const filename = basename(abs).replace(/"/g, '');
    return (
      reply
        // Markdown as text/plain so the browser shows it instead of downloading it.
        .type(isPdf ? 'application/pdf' : 'text/plain; charset=utf-8')
        .header('Content-Disposition', `inline; filename="${filename}"`)
        .header('X-Content-Type-Options', 'nosniff')
        .send(createReadStream(abs))
    );
  });

  app.post('/documents', async (request, reply) => {
    if (!deps.ingest) {
      return reply
        .code(503)
        .send({ error: deps.unavailableReason ?? 'ingestion is not available' });
    }
    const query = uploadQuery.safeParse(request.query);
    if (!query.success) {
      return reply.code(400).send({
        error: 'invalid upload parameters',
        issues: query.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      });
    }
    const body = request.body;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      return reply
        .code(400)
        .send({ error: `send the file as the request body (${UPLOAD_CONTENT_TYPES.join(', ')})` });
    }
    const name = safeFilename(query.data.filename);
    if (!name) return reply.code(400).send({ error: 'only .pdf and .md files can be uploaded' });
    if (!looksLike(extname(name), body)) {
      return reply.code(400).send({ error: `file content does not look like ${extname(name)}` });
    }

    const abs = join(deps.docsDir, UPLOAD_DIR, FOLDER[query.data.doc_type], name);
    const replace = query.data.replace === '1' || query.data.replace === 'true';
    if (!replace && (await exists(abs))) {
      return reply.code(409).send({
        error: `${UPLOAD_DIR}/${FOLDER[query.data.doc_type]}/${name} already exists; set replace=1 to overwrite`,
      });
    }

    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, body);
    const result = await deps.ingest(abs, {
      docType: query.data.doc_type,
      stationCode: query.data.station ?? null,
      ...(query.data.title ? { title: query.data.title } : {}),
    });
    if (result.status === 'failed') {
      if (!replace) await unlink(abs).catch(() => undefined);
      return reply
        .code(422)
        .send({ error: `ingestion failed: ${result.error ?? 'unknown error'}`, result });
    }
    request.log.info({ sourcePath: result.sourcePath, chunks: result.chunks }, 'document uploaded');
    return reply.code(201).send({ result });
  });
};
