import type { DbPool } from '../db/client.js';
import { lexicalTokens, type Embedder } from '../ingestion/embed.js';
import type { DocType } from '../ingestion/types.js';
import type { SearchFilters } from './filters.js';
import { keywordSearch } from './keywordSearch.js';
import type { Reranker } from './rerank.js';
import { reciprocalRankFusion } from './rrf.js';
import { vectorSearch } from './vectorSearch.js';

export interface SearchDeps {
  db: DbPool;
  embedder: Embedder;
  reranker: Reranker;
}

export interface SearchRequest {
  query: string;
  k?: number;
  filters?: SearchFilters;
  /** Candidates fetched from each retriever before fusion. */
  candidates?: number;
}

export interface SearchResult {
  chunkId: string;
  docId: string;
  title: string;
  docType: DocType;
  stationCode: string | null;
  sourcePath: string;
  mimeType: string;
  sectionHeading: string | null;
  pageStart: number;
  pageEnd: number;
  content: string;
  snippet: string;
  /** RRF score (higher is better). */
  score: number;
  vectorRank: number | null;
  keywordRank: number | null;
  /** Ready-to-quote citation, e.g. "[SOP-ST4-001 Optical Specification Test, p. 2]". */
  citation: string;
}

interface ChunkRow {
  chunk_id: string;
  doc_id: string;
  title: string;
  doc_type: DocType;
  station_code: string | null;
  source_path: string;
  mime_type: string;
  section_heading: string | null;
  page_start: number;
  page_end: number;
  content: string;
}

/** PDFs cite pages; Markdown has no pages, so it cites the section instead. */
export function formatCitation(
  row: Pick<ChunkRow, 'title' | 'mime_type' | 'page_start' | 'page_end' | 'section_heading'>,
): string {
  if (row.mime_type === 'application/pdf') {
    const pages =
      row.page_start === row.page_end
        ? `p. ${row.page_start}`
        : `pp. ${row.page_start}–${row.page_end}`;
    return `[${row.title}, ${pages}]`;
  }
  const section = row.section_heading?.split(' > ').pop();
  return section ? `[${row.title}, § ${section}]` : `[${row.title}]`;
}

/**
 * The best-matching line plus the one after it, trimmed for display. The line's own matches
 * count double so the snippet starts on the relevant line, not the one before it.
 */
export function bestSnippet(content: string, query: string, maxChars = 280): string {
  const queryTokens = new Set(lexicalTokens(query));
  const matches = (s: string): number => lexicalTokens(s).filter((t) => queryTokens.has(t)).length;
  const lines = content.split('\n');
  let best = 0;
  let bestScore = -1;
  lines.forEach((line, i) => {
    const score = 2 * matches(line) + matches(lines[i + 1] ?? '');
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  const text = lines
    .slice(best, best + 2)
    .join(' ')
    .trim();
  return text.length > maxChars ? `${text.slice(0, maxChars - 1).trimEnd()}…` : text;
}

async function loadChunks(db: DbPool, ids: readonly string[]): Promise<Map<string, ChunkRow>> {
  const res = await db.query<ChunkRow>(
    `SELECT c.chunk_id::text AS chunk_id, c.doc_id, d.title, d.doc_type, d.station_code, d.source_path,
            d.mime_type, c.section_heading, c.page_start, c.page_end, c.content
     FROM knowledge.chunks c JOIN knowledge.documents d USING (doc_id)
     WHERE c.chunk_id = ANY($1::bigint[])`,
    [ids],
  );
  return new Map(res.rows.map((r) => [r.chunk_id, r]));
}

/** Hybrid retrieval: vector + full-text in parallel → RRF → optional rerank → top k. */
export async function hybridSearch(
  deps: SearchDeps,
  request: SearchRequest,
): Promise<SearchResult[]> {
  const query = request.query.trim();
  if (!query) return [];
  const k = request.k ?? 5;
  const candidates = Math.max(request.candidates ?? 30, k);
  const filters = request.filters ?? {};

  const [embedding] = await deps.embedder.embed([query]);
  if (!embedding) throw new Error('embedder returned no vector for the query');

  const [vectorHits, keywordHits] = await Promise.all([
    vectorSearch(deps.db, embedding, filters, candidates),
    keywordSearch(deps.db, query, filters, candidates),
  ]);
  const fused = reciprocalRankFusion([
    { name: 'vector', hits: vectorHits },
    { name: 'keyword', hits: keywordHits },
  ]).slice(0, candidates);

  const rows = await loadChunks(
    deps.db,
    fused.map((f) => f.id),
  );
  const results: SearchResult[] = fused.flatMap((f) => {
    const row = rows.get(f.id);
    if (!row) return [];
    return [
      {
        chunkId: row.chunk_id,
        docId: row.doc_id,
        title: row.title,
        docType: row.doc_type,
        stationCode: row.station_code,
        sourcePath: row.source_path,
        mimeType: row.mime_type,
        sectionHeading: row.section_heading,
        pageStart: row.page_start,
        pageEnd: row.page_end,
        content: row.content,
        snippet: bestSnippet(row.content, query),
        score: f.score,
        vectorRank: f.ranks['vector'] ?? null,
        keywordRank: f.ranks['keyword'] ?? null,
        citation: formatCitation(row),
      },
    ];
  });

  const reranked = await deps.reranker.rerank(query, results);
  return reranked.slice(0, k);
}
