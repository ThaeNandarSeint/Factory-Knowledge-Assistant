import type { DbPool } from '../db/client.js';
import { toVectorLiteral } from '../ingestion/embed.js';
import { buildFilterSql, type SearchFilters } from './filters.js';
import type { RankedHit } from './rrf.js';

/**
 * Cosine nearest neighbours via the HNSW index. Iterative index scans (pgvector ≥ 0.8) keep
 * scanning when metadata filters discard candidates, so filtered queries still fill `limit`.
 */
export async function vectorSearch(
  db: DbPool,
  queryEmbedding: readonly number[],
  filters: SearchFilters,
  limit: number,
): Promise<RankedHit[]> {
  const filter = buildFilterSql(filters, 3);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL hnsw.ef_search = 100');
    await client.query("SET LOCAL hnsw.iterative_scan = 'relaxed_order'");
    // relaxed_order can return rows slightly out of order; materialise then re-sort.
    const res = await client.query<{ chunk_id: string; distance: number }>(
      `WITH nearest AS MATERIALIZED (
         SELECT c.chunk_id, c.embedding <=> $1::vector AS distance
         FROM knowledge.chunks c
         WHERE c.embedding IS NOT NULL${filter.sql}
         ORDER BY c.embedding <=> $1::vector
         LIMIT $2
       )
       SELECT chunk_id, distance FROM nearest ORDER BY distance`,
      [toVectorLiteral(queryEmbedding), limit, ...filter.params],
    );
    await client.query('COMMIT');
    return res.rows.map((r) => ({ id: String(r.chunk_id), score: 1 - Number(r.distance) }));
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
