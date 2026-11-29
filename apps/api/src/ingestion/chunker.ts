import { estimateTokens, type Chunk, type Segment } from './types.js';

export interface ChunkOptions {
  /** Hard ceiling per chunk (except a single unsplittable sentence). */
  maxTokens: number;
  /** At a section boundary, close the chunk once it has at least this many tokens. */
  targetTokens: number;
  /** Share of a size-split chunk repeated at the start of the next chunk. */
  overlapRatio: number;
}

export const DEFAULT_CHUNK_OPTIONS: ChunkOptions = {
  maxTokens: 800,
  targetTokens: 500,
  overlapRatio: 0.15,
};

interface Unit {
  text: string;
  page: number;
  tokens: number;
  /** Heading path in effect for this unit, e.g. "6. Procedure > 6.2 Automated inspection". */
  heading: string | null;
  headingLevel?: number;
}

/** Splits an over-long line on sentence boundaries, then hard-wraps if a sentence is still too long. */
export function splitLongText(text: string, maxTokens: number): string[] {
  if (estimateTokens(text) <= maxTokens) return [text];
  const maxChars = maxTokens * 4;
  const sentences = text.match(/[^.!?]+[.!?]+(\s+|$)|[^.!?]+$/g) ?? [text];
  const pieces: string[] = [];
  let current = '';
  for (const s of sentences) {
    if (current && (current + s).length > maxChars) {
      pieces.push(current.trim());
      current = '';
    }
    if (s.length > maxChars) {
      for (let i = 0; i < s.length; i += maxChars) pieces.push(s.slice(i, i + maxChars).trim());
    } else {
      current += s;
    }
  }
  if (current.trim()) pieces.push(current.trim());
  return pieces.filter((p) => p.length > 0);
}

/** Attaches the active heading path to every segment and splits over-long segments. */
function toUnits(segments: readonly Segment[], maxTokens: number): Unit[] {
  const stack: { level: number; text: string }[] = [];
  const units: Unit[] = [];
  for (const seg of segments) {
    if (seg.headingLevel !== undefined) {
      while (stack.length > 0 && (stack[stack.length - 1]?.level ?? 0) >= seg.headingLevel)
        stack.pop();
      // The level-1 document title is not useful as a section heading.
      if (seg.headingLevel > 1) stack.push({ level: seg.headingLevel, text: seg.text });
    }
    const heading = stack.length > 0 ? stack.map((h) => h.text).join(' > ') : null;
    for (const text of splitLongText(seg.text, maxTokens)) {
      units.push({
        text,
        page: seg.page,
        tokens: estimateTokens(text),
        heading,
        ...(seg.headingLevel !== undefined ? { headingLevel: seg.headingLevel } : {}),
      });
    }
  }
  return units;
}

const sumTokens = (units: readonly Unit[]): number => units.reduce((n, u) => n + u.tokens, 0);

/**
 * Whole tail units worth at most `budget` tokens. If even the last unit is bigger than the
 * budget, its trailing words are used instead, so a split always carries some context.
 */
function overlapTail(units: readonly Unit[], budget: number): Unit[] {
  const tail: Unit[] = [];
  let used = 0;
  for (let i = units.length - 1; i >= 0; i -= 1) {
    const u = units[i];
    if (!u || used + u.tokens > budget) break;
    tail.unshift(u);
    used += u.tokens;
  }
  const last = units[units.length - 1];
  if (tail.length === 0 && last && last.headingLevel === undefined) {
    const maxChars = Math.floor(budget) * 4;
    const cut = last.text.length - maxChars;
    const suffix = last.text.slice(Math.max(0, last.text.indexOf(' ', cut) + 1)).trim();
    if (suffix) {
      // `last` is not a heading (checked above), so no headingLevel to carry.
      tail.push({
        text: suffix,
        page: last.page,
        heading: last.heading,
        tokens: estimateTokens(suffix),
      });
    }
  }
  return tail;
}

function toChunk(units: readonly Unit[], freshStart: number, index: number): Chunk {
  const content = units.map((u) => u.text).join('\n');
  // First heading in effect in the new (non-overlap) part; a chunk that opens with the
  // untitled title block takes the first section that follows it.
  const sectionHeading =
    units.slice(freshStart).find((u) => u.heading !== null)?.heading ??
    units.find((u) => u.heading !== null)?.heading ??
    null;
  return {
    index,
    content,
    sectionHeading,
    pageStart: Math.min(...units.map((u) => u.page)),
    pageEnd: Math.max(...units.map((u) => u.page)),
    tokenCount: estimateTokens(content),
  };
}

/**
 * Heading-aware packing:
 *  - sections (level ≤ 2 headings) are kept together while the chunk is under targetTokens;
 *  - once over target, a new section starts a new chunk (no overlap: the section is self-contained);
 *  - a chunk that would exceed maxTokens is split mid-section, and the next chunk repeats
 *    ~overlapRatio of it so a procedure step is never cut off from its context;
 *  - a heading is never left as the last line of a chunk.
 */
export function chunkSegments(
  segments: readonly Segment[],
  options: ChunkOptions = DEFAULT_CHUNK_OPTIONS,
): Chunk[] {
  const units = toUnits(segments, options.maxTokens);
  const chunks: Chunk[] = [];
  let current: Unit[] = [];
  let freshStart = 0; // index in `current` where non-overlap content begins

  const flush = (withOverlap: boolean): void => {
    if (current.length === 0) return;
    // Move trailing headings forward so they stay with their content.
    const carried: Unit[] = [];
    while (current.length > 1 && current[current.length - 1]?.headingLevel !== undefined) {
      const h = current.pop();
      if (h) carried.unshift(h);
    }
    chunks.push(toChunk(current, freshStart, chunks.length));
    const overlap = withOverlap
      ? overlapTail(current, sumTokens(current) * options.overlapRatio)
      : [];
    current = [...overlap, ...carried];
    freshStart = overlap.length;
  };

  for (const unit of units) {
    const size = sumTokens(current);
    const sectionStart = unit.headingLevel !== undefined && unit.headingLevel <= 2;
    if (sectionStart && size >= options.targetTokens) {
      flush(false);
    } else if (current.length > freshStart && size + unit.tokens > options.maxTokens) {
      flush(true);
    }
    current.push(unit);
  }

  // Merge a small tail into the previous chunk when it fits, rather than emitting a stub.
  const tailTokens = sumTokens(current.slice(freshStart));
  const previous = chunks[chunks.length - 1];
  if (current.length > freshStart) {
    if (
      previous &&
      tailTokens < options.targetTokens / 4 &&
      previous.tokenCount + tailTokens <= options.maxTokens
    ) {
      const fresh = current.slice(freshStart);
      const content = `${previous.content}\n${fresh.map((u) => u.text).join('\n')}`;
      chunks[chunks.length - 1] = {
        ...previous,
        content,
        pageEnd: Math.max(previous.pageEnd, ...fresh.map((u) => u.page)),
        tokenCount: estimateTokens(content),
      };
    } else {
      chunks.push(toChunk(current, freshStart, chunks.length));
    }
  }
  return chunks;
}
