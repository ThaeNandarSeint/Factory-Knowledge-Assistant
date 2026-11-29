/**
 * Ingestion pipeline: parse → chunk → embed → replace chunks (hash-based, idempotent).
 *
 * CLI (paths resolve against the directory you ran pnpm from):
 *   pnpm ingest ./data/docs            # default: DOCS_DIR
 *   pnpm ingest ./data/docs --force    # re-embed even if unchanged
 *   pnpm ingest ./data/docs --prune    # also delete DB documents whose files are gone
 */
import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig } from '../config.js';
import { createPool, type DbPool } from '../db/client.js';
import { chunkSegments } from './chunker.js';
import { createEmbedder, type Embedder } from './embed.js';
import { loadManifest, resolveMetadata, type Manifest } from './metadata.js';
import { parseMarkdown } from './parsers/markdown.js';
import { parsePdf } from './parsers/pdf.js';
import {
  deleteDocumentsNotIn,
  embeddingColumnDim,
  findDocument,
  replaceDocument,
} from './repository.js';
import type { Chunk, DocumentMetadata, ParsedDocument } from './types.js';

export interface IngestDeps {
  db: DbPool;
  embedder: Embedder;
  /** Root that source_path values are relative to. */
  docsDir: string;
  manifest: Manifest;
}

export interface IngestOptions {
  force?: boolean;
  /** Metadata that wins over manifest / file / folder (e.g. fields from the upload form). */
  overrides?: Partial<DocumentMetadata>;
}

export type IngestStatus = 'ingested' | 'unchanged' | 'failed';

export interface IngestResult {
  sourcePath: string;
  status: IngestStatus;
  title?: string;
  chunks?: number;
  pages?: number | null;
  error?: string;
}

const MIME: Record<string, 'application/pdf' | 'text/markdown'> = {
  '.pdf': 'application/pdf',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
};

export const isIngestible = (path: string): boolean => extname(path).toLowerCase() in MIME;

/** Paths inside docsDir are stored relative (posix separators); anything else stays absolute. */
export function toSourcePath(absPath: string, docsDir: string): string {
  const rel = relative(docsDir, absPath);
  const inside = rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
  return inside ? rel.split(sep).join('/') : absPath;
}

/** source_path prefix covered by an ingest root: '' for DOCS_DIR itself, 'sops/' for a sub-folder. */
export function prunePrefix(root: string, docsDir: string): string {
  if (resolve(root) === resolve(docsDir)) return '';
  const p = toSourcePath(root, docsDir);
  return isIngestible(p) ? p : `${p.replace(/\/$/, '')}/`;
}

export async function listFiles(root: string): Promise<string[]> {
  const info = await stat(root);
  if (info.isFile()) return isIngestible(root) ? [root] : [];
  const entries = await readdir(root, { withFileTypes: true, recursive: true });
  return entries
    .filter((e) => e.isFile() && !e.name.startsWith('.') && isIngestible(e.name))
    .map((e) => join(e.parentPath, e.name))
    .sort();
}

async function parseFile(path: string, bytes: Uint8Array): Promise<ParsedDocument> {
  return extname(path).toLowerCase() === '.pdf'
    ? parsePdf(bytes)
    : parseMarkdown(Buffer.from(bytes).toString('utf8'));
}

/** Text that is embedded: title and section give the vector context the chunk body lacks. */
export const embeddingInput = (meta: DocumentMetadata, chunk: Chunk): string =>
  [meta.title, chunk.sectionHeading ?? '', chunk.content].filter(Boolean).join('\n');

export async function ingestFile(
  deps: IngestDeps,
  absPath: string,
  options: IngestOptions = {},
): Promise<IngestResult> {
  const sourcePath = toSourcePath(absPath, deps.docsDir);
  try {
    const bytes = new Uint8Array(await readFile(absPath));
    const contentHash = createHash('sha256').update(bytes).digest('hex');

    const existing = await findDocument(deps.db, sourcePath);
    if (
      !options.force &&
      existing?.contentHash === contentHash &&
      existing.embeddingModel === deps.embedder.model
    ) {
      return { sourcePath, status: 'unchanged' };
    }

    const parsed = await parseFile(absPath, bytes);
    const meta: DocumentMetadata = {
      ...resolveMetadata(sourcePath, deps.manifest, parsed.embedded),
      ...Object.fromEntries(
        Object.entries(options.overrides ?? {}).filter(([, v]) => v !== undefined),
      ),
    };
    const chunks = chunkSegments(parsed.segments);
    const embeddings = await deps.embedder.embed(chunks.map((c) => embeddingInput(meta, c)));

    await replaceDocument(
      deps.db,
      {
        sourcePath,
        meta,
        mimeType: MIME[extname(absPath).toLowerCase()] ?? 'text/markdown',
        contentHash,
        pageCount: parsed.pageCount,
        embeddingModel: deps.embedder.model,
      },
      chunks,
      embeddings,
    );
    return {
      sourcePath,
      status: 'ingested',
      title: meta.title,
      chunks: chunks.length,
      pages: parsed.pageCount,
    };
  } catch (err) {
    return {
      sourcePath,
      status: 'failed',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Fails fast if the embedder's dimension does not match the vector column. */
export async function assertEmbeddingDim(db: DbPool, embedder: Embedder): Promise<void> {
  const columnDim = await embeddingColumnDim(db);
  if (columnDim !== embedder.dim) {
    throw new Error(
      `Embedding dimension mismatch: ${embedder.model} produces ${embedder.dim}, ` +
        `knowledge.chunks.embedding is vector(${columnDim}). Set EMBEDDING_DIM or alter the column.`,
    );
  }
}

export async function ingestPaths(
  deps: IngestDeps,
  roots: readonly string[],
  options: IngestOptions & { prune?: boolean } = {},
): Promise<{ results: IngestResult[]; pruned: string[] }> {
  await assertEmbeddingDim(deps.db, deps.embedder);
  const files = (await Promise.all(roots.map(listFiles))).flat();
  const results: IngestResult[] = [];
  for (const file of files) results.push(await ingestFile(deps, file, options));
  const pruned = options.prune
    ? await deleteDocumentsNotIn(
        deps.db,
        roots.map((r) => prunePrefix(r, deps.docsDir)),
        files.map((f) => toSourcePath(f, deps.docsDir)),
      )
    : [];
  return { results, pruned };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  // pnpm sets INIT_CWD to where the user ran the command, so relative paths behave as typed.
  const cwd = process.env['INIT_CWD'] ?? process.cwd();
  const config = loadConfig();
  const roots = argv.filter((a) => !a.startsWith('--')).map((p) => resolve(cwd, p));

  const db = createPool({
    connectionString: config.DATABASE_URL,
    applicationName: 'fka-ingest',
    max: 2,
  });
  try {
    const deps: IngestDeps = {
      db,
      embedder: createEmbedder(config),
      docsDir: config.DOCS_DIR,
      manifest: await loadManifest(join(config.DOCS_DIR, 'manifest.json')),
    };
    const started = performance.now();
    const { results, pruned } = await ingestPaths(
      deps,
      roots.length > 0 ? roots : [config.DOCS_DIR],
      {
        force: flags.has('--force'),
        prune: flags.has('--prune'),
      },
    );

    console.table(
      results.map((r) => ({
        file: r.sourcePath,
        status: r.status,
        chunks: r.chunks ?? '',
        pages: r.pages ?? '',
        error: r.error ?? '',
      })),
    );
    const count = (s: IngestStatus): number => results.filter((r) => r.status === s).length;
    console.log(
      `${count('ingested')} ingested, ${count('unchanged')} unchanged, ${count('failed')} failed` +
        `${pruned.length ? `, ${pruned.length} pruned` : ''} in ${Math.round(performance.now() - started)} ms ` +
        `(embedder: ${deps.embedder.model})`,
    );
    if (count('failed') > 0) process.exitCode = 1;
  } finally {
    await db.end();
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
