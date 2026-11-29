import type { DbPool } from '../db/client.js';
import { toVectorLiteral } from './embed.js';
import type { Chunk, DocumentMetadata } from './types.js';

export interface StoredDocument {
  docId: string;
  contentHash: string;
  embeddingModel: string | null;
}

export interface DocumentRecord {
  sourcePath: string;
  meta: DocumentMetadata;
  mimeType: 'application/pdf' | 'text/markdown';
  contentHash: string;
  pageCount: number | null;
  embeddingModel: string;
}

/** Dimension of knowledge.chunks.embedding (pgvector stores it as the column typmod). */
export async function embeddingColumnDim(db: DbPool): Promise<number> {
  const res = await db.query<{ dim: number }>(
    `SELECT atttypmod AS dim FROM pg_attribute
     WHERE attrelid = 'knowledge.chunks'::regclass AND attname = 'embedding'`,
  );
  const dim = res.rows[0]?.dim;
  if (dim === undefined) throw new Error('knowledge.chunks.embedding not found — run migrations');
  return dim;
}

export async function findDocument(db: DbPool, sourcePath: string): Promise<StoredDocument | null> {
  const res = await db.query<{
    doc_id: string;
    content_hash: string;
    embedding_model: string | null;
  }>(
    'SELECT doc_id, content_hash, embedding_model FROM knowledge.documents WHERE source_path = $1',
    [sourcePath],
  );
  const row = res.rows[0];
  return row
    ? { docId: row.doc_id, contentHash: row.content_hash, embeddingModel: row.embedding_model }
    : null;
}

/** Upserts the document and atomically replaces all of its chunks. Returns the doc_id. */
export async function replaceDocument(
  db: DbPool,
  doc: DocumentRecord,
  chunks: readonly Chunk[],
  embeddings: readonly (readonly number[])[],
): Promise<string> {
  if (chunks.length !== embeddings.length) throw new Error('chunks/embeddings length mismatch');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const upsert = await client.query<{ doc_id: string }>(
      `INSERT INTO knowledge.documents
         (source_path, title, doc_type, station_code, mime_type, content_hash, page_count, embedding_model)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (source_path) DO UPDATE SET
         title = EXCLUDED.title, doc_type = EXCLUDED.doc_type, station_code = EXCLUDED.station_code,
         mime_type = EXCLUDED.mime_type, content_hash = EXCLUDED.content_hash,
         page_count = EXCLUDED.page_count, embedding_model = EXCLUDED.embedding_model,
         updated_at = now()
       RETURNING doc_id`,
      [
        doc.sourcePath,
        doc.meta.title,
        doc.meta.docType,
        doc.meta.stationCode,
        doc.mimeType,
        doc.contentHash,
        doc.pageCount,
        doc.embeddingModel,
      ],
    );
    const docId = upsert.rows[0]?.doc_id;
    if (!docId) throw new Error(`upsert returned no doc_id for ${doc.sourcePath}`);

    await client.query('DELETE FROM knowledge.chunks WHERE doc_id = $1', [docId]);
    if (chunks.length > 0) {
      await client.query(
        `INSERT INTO knowledge.chunks
           (doc_id, chunk_index, doc_type, station_code, section_heading, page_start, page_end,
            content, token_count, embedding)
         SELECT $1, t.idx, $2, $3, t.heading, t.p_start, t.p_end, t.content, t.tokens, t.emb::vector
         FROM unnest($4::int[], $5::text[], $6::int[], $7::int[], $8::text[], $9::int[], $10::text[])
           AS t(idx, heading, p_start, p_end, content, tokens, emb)`,
        [
          docId,
          doc.meta.docType,
          doc.meta.stationCode,
          chunks.map((c) => c.index),
          chunks.map((c) => c.sectionHeading),
          chunks.map((c) => c.pageStart),
          chunks.map((c) => c.pageEnd),
          chunks.map((c) => c.content),
          chunks.map((c) => c.tokenCount),
          embeddings.map((e) => toVectorLiteral(e)),
        ],
      );
    }
    await client.query('COMMIT');
    return docId;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Deletes documents (and, by cascade, chunks) that live under one of `prefixes` but are not in
 * `keep`. Scoping by prefix means pruning one sub-folder never touches documents elsewhere.
 */
export async function deleteDocumentsNotIn(
  db: DbPool,
  prefixes: readonly string[],
  keep: readonly string[],
): Promise<string[]> {
  const res = await db.query<{ source_path: string }>(
    `DELETE FROM knowledge.documents
     WHERE EXISTS (SELECT 1 FROM unnest($1::text[]) AS p WHERE starts_with(source_path, p))
       AND NOT (source_path = ANY($2::text[]))
     RETURNING source_path`,
    [prefixes, keep],
  );
  return res.rows.map((r) => r.source_path);
}

export interface DocumentSummary {
  docId: string;
  title: string;
  docType: string;
  stationCode: string | null;
  sourcePath: string;
  mimeType: string;
  pageCount: number | null;
  chunkCount: number;
  embeddingModel: string | null;
  updatedAt: string;
}

interface DocumentRow {
  doc_id: string;
  title: string;
  doc_type: string;
  station_code: string | null;
  source_path: string;
  mime_type: string;
  page_count: number | null;
  chunk_count: number;
  embedding_model: string | null;
  updated_at: Date;
}

const toSummary = (r: DocumentRow): DocumentSummary => ({
  docId: r.doc_id,
  title: r.title,
  docType: r.doc_type,
  stationCode: r.station_code,
  sourcePath: r.source_path,
  mimeType: r.mime_type,
  pageCount: r.page_count,
  chunkCount: Number(r.chunk_count),
  embeddingModel: r.embedding_model,
  updatedAt: r.updated_at.toISOString(),
});

const SUMMARY_SQL = `
  SELECT d.doc_id, d.title, d.doc_type, d.station_code, d.source_path, d.mime_type, d.page_count,
         d.embedding_model, d.updated_at,
         (SELECT count(*) FROM knowledge.chunks c WHERE c.doc_id = d.doc_id)::int AS chunk_count
  FROM knowledge.documents d`;

export async function listDocuments(db: DbPool): Promise<DocumentSummary[]> {
  const res = await db.query<DocumentRow>(`${SUMMARY_SQL} ORDER BY d.doc_type, d.title`);
  return res.rows.map(toSummary);
}

export async function getDocumentById(db: DbPool, docId: string): Promise<DocumentSummary | null> {
  // Reject non-UUIDs before they reach Postgres (which would raise a cast error).
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(docId)) return null;
  const res = await db.query<DocumentRow>(`${SUMMARY_SQL} WHERE d.doc_id = $1`, [docId]);
  const row = res.rows[0];
  return row ? toSummary(row) : null;
}
