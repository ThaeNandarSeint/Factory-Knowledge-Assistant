import { describe, expect, it } from 'vitest';
import { RRF_K, reciprocalRankFusion } from '../src/retrieval/rrf.js';

const hits = (...ids: string[]) => ids.map((id, i) => ({ id, score: 1 - i * 0.1 }));

describe('reciprocalRankFusion', () => {
  it('returns an empty list for no input', () => {
    expect(reciprocalRankFusion([])).toEqual([]);
    expect(reciprocalRankFusion([{ name: 'v', hits: [] }])).toEqual([]);
  });

  it('computes 1/(k + rank) and sums across lists', () => {
    const [top] = reciprocalRankFusion([
      { name: 'vector', hits: hits('a', 'b') },
      { name: 'keyword', hits: hits('a') },
    ]);
    expect(top?.id).toBe('a');
    expect(top?.score).toBeCloseTo(2 / (RRF_K + 1), 10);
    expect(top?.ranks).toEqual({ vector: 1, keyword: 1 });
  });

  it('rewards agreement over a single top rank', () => {
    // c is 2nd in both lists; a is 1st in one list only.
    const fused = reciprocalRankFusion([
      { name: 'vector', hits: hits('a', 'c', 'x') },
      { name: 'keyword', hits: hits('b', 'c', 'y') },
    ]);
    expect(fused[0]?.id).toBe('c');
  });

  it('ignores raw scores (only ranks matter)', () => {
    const a = reciprocalRankFusion([
      {
        name: 'v',
        hits: [
          { id: 'p', score: 1000 },
          { id: 'q', score: 999 },
        ],
      },
    ]);
    const b = reciprocalRankFusion([
      {
        name: 'v',
        hits: [
          { id: 'p', score: 0.2 },
          { id: 'q', score: 0.1 },
        ],
      },
    ]);
    expect(a).toEqual(b);
  });

  it('counts a duplicate within one list only once, at its best rank', () => {
    const [top] = reciprocalRankFusion([{ name: 'v', hits: hits('a', 'a', 'b') }]);
    expect(top?.score).toBeCloseTo(1 / (RRF_K + 1), 10);
  });

  it('applies list weights', () => {
    const fused = reciprocalRankFusion([
      { name: 'vector', hits: hits('a'), weight: 1 },
      { name: 'keyword', hits: hits('b'), weight: 2 },
    ]);
    expect(fused.map((f) => f.id)).toEqual(['b', 'a']);
  });

  it('breaks ties deterministically by best rank then id', () => {
    const fused = reciprocalRankFusion([
      { name: 'vector', hits: hits('b', 'a') },
      { name: 'keyword', hits: hits('a', 'b') },
    ]);
    expect(fused.map((f) => f.id)).toEqual(['a', 'b']);
  });

  it('rejects a non-positive k', () => {
    expect(() => reciprocalRankFusion([], 0)).toThrow();
  });
});
