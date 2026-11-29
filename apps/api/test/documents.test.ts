import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Queryable } from '../src/db/client.js';
import type { IngestResult } from '../src/ingestion/ingest.js';
import type { DocumentSummary } from '../src/ingestion/repository.js';
import type { DocumentMetadata } from '../src/ingestion/types.js';
import { resolveInside, safeFilename, type DocumentsDeps } from '../src/routes/documents.js';
import { buildServer } from '../src/server.js';

const db: Queryable = {
  query: async () => {
    throw new Error('not used');
  },
};
const config = { LOG_LEVEL: 'silent', CORS_ORIGIN: 'http://localhost:5173' } as const;
const DOC_ID = '11111111-2222-3333-4444-555555555555';
const PDF = Buffer.from('%PDF-1.3\n%fake\n');

const summary = (overrides: Partial<DocumentSummary> = {}): DocumentSummary => ({
  docId: DOC_ID,
  title: 'SOP-ST4-001 Optical Specification Test',
  docType: 'sop',
  stationCode: 'ST4',
  sourcePath: 'sops/SOP-ST4-001.pdf',
  mimeType: 'application/pdf',
  pageCount: 2,
  chunkCount: 2,
  embeddingModel: 'fake-hash-v1',
  updatedAt: '2026-11-29T00:00:00.000Z',
  ...overrides,
});

let docsDir: string;
let ingested: { absPath: string; overrides: Partial<DocumentMetadata> }[];

async function app(
  overrides: Partial<DocumentsDeps> = {},
  doc: DocumentSummary | null = summary(),
) {
  return buildServer({
    config,
    db,
    dbReadOnly: db,
    documents: {
      docsDir,
      store: {
        list: async () => (doc ? [doc] : []),
        get: async (id) => (doc && id === doc.docId ? doc : null),
      },
      ingest: async (absPath, meta): Promise<IngestResult> => {
        ingested.push({ absPath, overrides: meta });
        return { sourcePath: absPath, status: 'ingested', title: 'T', chunks: 1, pages: 1 };
      },
      ...overrides,
    },
  });
}

beforeEach(async () => {
  docsDir = await mkdtemp(join(tmpdir(), 'fka-docs-'));
  ingested = [];
  await mkdir(join(docsDir, 'sops'), { recursive: true });
  await writeFile(join(docsDir, 'sops', 'SOP-ST4-001.pdf'), PDF);
});

afterEach(async () => {
  await rm(docsDir, { recursive: true, force: true });
});

describe('GET /documents', () => {
  it('lists documents', async () => {
    const res = await (await app()).inject({ method: 'GET', url: '/documents' });
    expect(res.json()).toEqual({ documents: [summary()] });
  });
});

describe('GET /documents/:id/file', () => {
  it('serves a PDF inline', async () => {
    const res = await (await app()).inject({ method: 'GET', url: `/documents/${DOC_ID}/file` });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe('inline; filename="SOP-ST4-001.pdf"');
    expect(res.rawPayload.equals(PDF)).toBe(true);
  });

  it('serves Markdown as plain text', async () => {
    await mkdir(join(docsDir, 'work-instructions'));
    await writeFile(join(docsDir, 'work-instructions', 'WI.md'), '# Hi');
    const doc = summary({ sourcePath: 'work-instructions/WI.md', mimeType: 'text/markdown' });
    const res = await (
      await app({}, doc)
    ).inject({ method: 'GET', url: `/documents/${DOC_ID}/file` });
    expect(res.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(res.body).toBe('# Hi');
  });

  it('404s for unknown ids, missing files and paths outside DOCS_DIR', async () => {
    expect(
      (await (await app()).inject({ method: 'GET', url: '/documents/nope/file' })).statusCode,
    ).toBe(404);
    for (const sourcePath of ['sops/missing.pdf', '../../etc/passwd', '/etc/passwd']) {
      const res = await (
        await app({}, summary({ sourcePath }))
      ).inject({ method: 'GET', url: `/documents/${DOC_ID}/file` });
      expect(res.statusCode, sourcePath).toBe(404);
    }
  });
});

describe('POST /documents', () => {
  const upload = async (
    url: string,
    payload: Buffer | string,
    contentType = 'application/pdf',
    deps: Partial<DocumentsDeps> = {},
  ) =>
    (await app(deps)).inject({
      method: 'POST',
      url,
      payload,
      headers: { 'content-type': contentType },
    });

  it('stores the file under uploads/<type folder> and ingests it with form metadata', async () => {
    const res = await upload(
      '/documents?filename=My SOP (v2).pdf&doc_type=sop&station=ST3&title=Alignment%20check',
      PDF,
    );
    expect(res.statusCode).toBe(201);
    const target = join(docsDir, 'uploads', 'sops', 'My-SOP-v2-.pdf');
    expect((await readFile(target)).equals(PDF)).toBe(true);
    expect(ingested).toEqual([
      {
        absPath: target,
        overrides: { docType: 'sop', stationCode: 'ST3', title: 'Alignment check' },
      },
    ]);
  });

  it('rejects bad parameters, empty bodies, wrong extensions and mismatched content', async () => {
    expect((await upload('/documents?filename=a.pdf&doc_type=memo', PDF)).statusCode).toBe(400);
    expect(
      (await upload('/documents?filename=a.pdf&doc_type=sop&station=ST9', PDF)).statusCode,
    ).toBe(400);
    expect((await upload('/documents?filename=a.exe&doc_type=sop', PDF)).statusCode).toBe(400);
    expect((await upload('/documents?filename=a.pdf&doc_type=sop', 'not a pdf')).statusCode).toBe(
      400,
    );
    expect(
      (
        await upload(
          '/documents?filename=a.md&doc_type=sop',
          Buffer.from([0xff, 0xfe, 0x00]),
          'text/markdown',
        )
      ).statusCode,
    ).toBe(400);
    expect(ingested).toEqual([]);
  });

  it('refuses to overwrite unless replace=1', async () => {
    expect((await upload('/documents?filename=a.pdf&doc_type=sop', PDF)).statusCode).toBe(201);
    expect((await upload('/documents?filename=a.pdf&doc_type=sop', PDF)).statusCode).toBe(409);
    expect((await upload('/documents?filename=a.pdf&doc_type=sop&replace=1', PDF)).statusCode).toBe(
      201,
    );
  });

  it('removes the file and answers 422 when ingestion fails', async () => {
    const res = await upload('/documents?filename=bad.pdf&doc_type=sop', PDF, 'application/pdf', {
      ingest: async (absPath) => ({ sourcePath: absPath, status: 'failed', error: 'parse error' }),
    });
    expect(res.statusCode).toBe(422);
    await expect(readFile(join(docsDir, 'uploads', 'sops', 'bad.pdf'))).rejects.toThrow();
  });

  it('answers 503 when ingestion is unavailable', async () => {
    const res = await upload('/documents?filename=a.pdf&doc_type=sop', PDF, 'application/pdf', {
      ingest: null,
      unavailableReason: 'OPENAI_API_KEY is required',
    });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'OPENAI_API_KEY is required' });
  });

  it('enforces the upload size limit', async () => {
    const res = await upload(
      '/documents?filename=a.pdf&doc_type=sop',
      Buffer.concat([PDF, Buffer.alloc(2048)]),
      'application/pdf',
      {
        maxUploadBytes: 1024,
      },
    );
    expect(res.statusCode).toBe(413);
  });
});

describe('path helpers', () => {
  it('sanitises file names', () => {
    expect(safeFilename('../../etc/passwd.pdf')).toBe('passwd.pdf');
    expect(safeFilename('Report.PDF')).toBe('Report.pdf');
    expect(safeFilename('notes.txt')).toBeNull();
    expect(safeFilename('.pdf')).toBeNull();
  });

  it('keeps resolved paths inside the docs dir', () => {
    expect(resolveInside('/d', 'sops/a.pdf')).toBe('/d/sops/a.pdf');
    expect(resolveInside('/d', '../x')).toBeNull();
    expect(resolveInside('/d', '/etc/passwd')).toBeNull();
    expect(resolveInside('/d', '')).toBeNull();
  });
});
