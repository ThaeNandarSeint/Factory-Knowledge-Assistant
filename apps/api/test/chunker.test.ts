import { describe, expect, it } from 'vitest';
import { chunkSegments, splitLongText, type ChunkOptions } from '../src/ingestion/chunker.js';
import { estimateTokens, type Segment } from '../src/ingestion/types.js';

const OPTS: ChunkOptions = { maxTokens: 100, targetTokens: 60, overlapRatio: 0.15 };

/** A line of roughly `tokens` tokens (4 chars each). */
const line = (label: string, tokens: number): string =>
  `${label} ${'word '.repeat(tokens)}`.slice(0, tokens * 4);

const h2 = (text: string, page = 1): Segment => ({ text, page, headingLevel: 2 });
const h3 = (text: string, page = 1): Segment => ({ text, page, headingLevel: 3 });
const p = (text: string, page = 1): Segment => ({ text, page });

describe('chunkSegments', () => {
  it('returns nothing for an empty document', () => {
    expect(chunkSegments([], OPTS)).toEqual([]);
  });

  it('keeps a small document in one chunk with its first section heading', () => {
    const chunks = chunkSegments([p('Title block'), h2('1. Purpose'), p(line('a', 10))], OPTS);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.sectionHeading).toBe('1. Purpose');
    expect(chunks[0]?.index).toBe(0);
  });

  it('starts a new chunk at a section boundary once the target is reached', () => {
    const chunks = chunkSegments(
      [h2('1. A'), p(line('a', 70)), h2('2. B'), p(line('b', 30))],
      OPTS,
    );
    expect(chunks.map((c) => c.sectionHeading)).toEqual(['1. A', '2. B']);
    // No overlap across a section boundary: chunk 2 starts with its own heading.
    expect(chunks[1]?.content.startsWith('2. B')).toBe(true);
  });

  it('merges small sections while under target', () => {
    const chunks = chunkSegments(
      [h2('1. A'), p(line('a', 20)), h2('2. B'), p(line('b', 20))],
      OPTS,
    );
    expect(chunks).toHaveLength(1);
  });

  it('splits an oversized section with ~15% overlap and stays within limits', () => {
    const segs: Segment[] = [h2('5. Procedure')];
    for (let i = 0; i < 12; i += 1) segs.push(p(line(`step${i}`, 15)));
    const chunks = chunkSegments(segs, OPTS);

    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.tokenCount).toBeLessThanOrEqual(OPTS.maxTokens * (1 + OPTS.overlapRatio) + 1);
      expect(c.sectionHeading).toBe('5. Procedure');
    }
    // Chunk N+1 opens with the tail of chunk N, sized at most ~15% of chunk N.
    for (let i = 0; i + 1 < chunks.length; i += 1) {
      const overlap = chunks[i + 1]?.content.split('\n')[0] ?? '';
      expect(overlap.length).toBeGreaterThan(0);
      expect(chunks[i]?.content.endsWith(overlap)).toBe(true);
      expect(estimateTokens(overlap)).toBeLessThanOrEqual(
        (chunks[i]?.tokenCount ?? 0) * OPTS.overlapRatio + 1,
      );
    }
  });

  it('overlaps with whole lines when they fit the budget', () => {
    const segs: Segment[] = [h2('5. Procedure')];
    for (let i = 0; i < 30; i += 1) segs.push(p(line(`s${i}`, 6)));
    const chunks = chunkSegments(segs, OPTS);
    const lastLines = chunks[0]?.content.split('\n').slice(-2).join('\n') ?? '';
    expect(chunks[1]?.content.startsWith(lastLines)).toBe(true);
  });

  it('never ends a chunk with a heading', () => {
    const segs: Segment[] = [h2('1. A'), p(line('a', 90)), h3('1.1 Sub'), p(line('b', 40))];
    const chunks = chunkSegments(segs, OPTS);
    for (const c of chunks.slice(0, -1)) {
      expect(c.content.split('\n').pop()).not.toBe('1.1 Sub');
    }
    expect(chunks.some((c) => c.content.includes('1.1 Sub\nb'))).toBe(true);
  });

  it('tracks nested heading paths', () => {
    const chunks = chunkSegments([h2('6. Procedure'), h3('6.2 Inspect'), p(line('x', 10))], OPTS);
    expect(chunks[0]?.sectionHeading).toBe('6. Procedure');
    const deep = chunkSegments(
      [h2('6. Procedure'), p(line('a', 70)), h3('6.2 Inspect'), p(line('x', 60))],
      OPTS,
    );
    expect(deep.at(-1)?.sectionHeading).toBe('6. Procedure > 6.2 Inspect');
  });

  it('records the page span of each chunk', () => {
    const chunks = chunkSegments(
      [h2('1. A', 1), p(line('a', 40), 1), p(line('b', 30), 2), h2('2. B', 2), p(line('c', 30), 3)],
      OPTS,
    );
    expect(chunks.map((c) => [c.pageStart, c.pageEnd])).toEqual([
      [1, 2],
      [2, 3],
    ]);
  });

  it('merges a tiny trailing piece into the previous chunk', () => {
    const chunks = chunkSegments([h2('1. A'), p(line('a', 70)), h2('2. B'), p('short')], OPTS);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.content.endsWith('short')).toBe(true);
  });

  it('is deterministic', () => {
    const segs = [h2('1. A'), p(line('a', 300)), h2('2. B'), p(line('b', 50))];
    expect(chunkSegments(segs, OPTS)).toEqual(chunkSegments(segs, OPTS));
  });
});

describe('splitLongText', () => {
  it('leaves short text alone', () => {
    expect(splitLongText('One. Two.', 100)).toEqual(['One. Two.']);
  });

  it('splits on sentences, then hard-wraps a giant sentence', () => {
    const sentence = 'This is a sentence. ';
    const pieces = splitLongText(sentence.repeat(20), 20);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.every((s) => estimateTokens(s) <= 20)).toBe(true);
    const giant = splitLongText('x'.repeat(250), 20);
    expect(giant.every((s) => s.length <= 80)).toBe(true);
    expect(giant.join('')).toBe('x'.repeat(250));
  });
});
