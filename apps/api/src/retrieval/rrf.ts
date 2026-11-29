/** A hit from one retriever, already sorted best-first. `score` is retriever-specific. */
export interface RankedHit {
  id: string;
  score: number;
}

export interface RankedList {
  name: string;
  hits: readonly RankedHit[];
  /** Optional weight for this list's contribution (default 1). */
  weight?: number;
}

export interface FusedHit {
  id: string;
  score: number;
  /** 1-based rank of the item in each input list; absent if the list did not return it. */
  ranks: Record<string, number>;
}

/** k = 60 from Cormack et al. (2009); dampens the advantage of the very top ranks. */
export const RRF_K = 60;

/**
 * Reciprocal rank fusion: score(d) = Σ_lists weight / (k + rank_list(d)).
 * Uses ranks only, so cosine similarity and ts_rank need no normalisation.
 * Ties are broken by best single rank, then id, so output is deterministic.
 */
export function reciprocalRankFusion(lists: readonly RankedList[], k: number = RRF_K): FusedHit[] {
  if (k <= 0) throw new Error('RRF k must be positive');
  const fused = new Map<string, FusedHit>();
  for (const list of lists) {
    const weight = list.weight ?? 1;
    const seen = new Set<string>();
    list.hits.forEach((hit, i) => {
      if (seen.has(hit.id)) return; // a duplicate within one list counts once, at its best rank
      seen.add(hit.id);
      const rank = i + 1;
      const entry = fused.get(hit.id) ?? { id: hit.id, score: 0, ranks: {} };
      entry.score += weight / (k + rank);
      entry.ranks[list.name] = rank;
      fused.set(hit.id, entry);
    });
  }
  const bestRank = (h: FusedHit): number => Math.min(...Object.values(h.ranks));
  return [...fused.values()].sort(
    (a, b) => b.score - a.score || bestRank(a) - bestRank(b) || a.id.localeCompare(b.id),
  );
}
