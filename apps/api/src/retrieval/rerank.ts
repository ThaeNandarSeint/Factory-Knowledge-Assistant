import type { SearchResult } from './hybridSearch.js';

/**
 * Optional second-stage reranker (e.g. a cross-encoder or a hosted rerank API).
 * It receives the fused candidates and returns them reordered (and possibly trimmed).
 */
export interface Reranker {
  readonly name: string;
  rerank(query: string, candidates: readonly SearchResult[]): Promise<SearchResult[]>;
}

/** Default: keep the RRF order. */
export class NoopReranker implements Reranker {
  readonly name = 'none';

  async rerank(_query: string, candidates: readonly SearchResult[]): Promise<SearchResult[]> {
    return [...candidates];
  }
}
