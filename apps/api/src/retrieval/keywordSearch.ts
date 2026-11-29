import type { DbPool } from '../db/client.js';
import { buildFilterSql, type SearchFilters } from './filters.js';
import type { RankedHit } from './rrf.js';

/**
 * Postgres full-text search over the weighted tsvector (heading = A, body = B).
 *
 * Questions are natural language, so an AND query (plainto/websearch_to_tsquery) usually
 * matches nothing. Instead the question is normalised with to_tsvector (stemming, stopwords)
 * and its lexemes are OR-ed; ts_rank_cd then rewards chunks that match more of them, closer
 * together. Lexemes are quoted so tokens like "04b" or "spec" cannot inject tsquery operators.
 */
export async function keywordSearch(
  db: DbPool,
  query: string,
  filters: SearchFilters,
  limit: number,
): Promise<RankedHit[]> {
  const filter = buildFilterSql(filters, 3);
  const res = await db.query<{ chunk_id: string; rank: number }>(
    `WITH q AS (
       SELECT NULLIF(
         array_to_string(
           ARRAY(SELECT quote_literal(lex) FROM unnest(tsvector_to_array(to_tsvector('english', $1))) AS lex),
           ' | '),
         '')::tsquery AS tsq
     )
     SELECT c.chunk_id, ts_rank_cd(c.tsv, q.tsq) AS rank
     FROM knowledge.chunks c, q
     WHERE q.tsq IS NOT NULL AND c.tsv @@ q.tsq${filter.sql}
     ORDER BY rank DESC, c.chunk_id
     LIMIT $2`,
    [query, limit, ...filter.params],
  );
  return res.rows.map((r) => ({ id: String(r.chunk_id), score: Number(r.rank) }));
}
