/** Pure scoring functions; no I/O, so they are unit-tested directly. */
import type { ExpectedSource, ValueCheck } from './golden.js';

export type Cell = string | number | boolean | null | object;

// ---------- retrieval ----------

export interface RankedDoc {
  title: string;
  pageStart: number;
  pageEnd: number;
}

/** Titles are "<DOC-ID> <name>", so a document matches when its title starts with the id. */
export const isDoc = (title: string, doc: string): boolean =>
  title === doc || title.startsWith(`${doc} `);

/**
 * 1-based rank of the first relevant result, or null. With `requirePages`, a result for a
 * source that lists pages must also overlap one of them (sources without pages match at doc level).
 */
export function firstRelevantRank(
  results: readonly RankedDoc[],
  expected: readonly ExpectedSource[],
  requirePages = false,
): number | null {
  const idx = results.findIndex((r) =>
    expected.some((e) => {
      if (!isDoc(r.title, e.doc)) return false;
      if (!requirePages || !e.pages) return true;
      return e.pages.some((p) => p >= r.pageStart && p <= r.pageEnd);
    }),
  );
  return idx === -1 ? null : idx + 1;
}

export const hitAtK = (rank: number | null, k: number): boolean => rank !== null && rank <= k;
export const reciprocalRank = (rank: number | null): number => (rank === null ? 0 : 1 / rank);

// ---------- values in text ----------

/** Times of day ("14:00") and ISO dates are not quantities; drop them before reading numbers. */
const stripNonQuantities = (text: string): string =>
  text
    .replace(/\b\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?\b/g, ' ')
    .replace(/\b\d{1,2}:\d{2}(:\d{2})?\b/g, ' ');

/** Numbers in free text: "1,209", "97.3", "-4.4"; thousands separators removed. */
export function numbersIn(text: string): number[] {
  return (
    stripNonQuantities(text).match(/-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?/g) ?? []
  ).map((s) => Number(s.replace(/,/g, '')));
}

/** Numbers written as percentages ("97.3 %", "14 percent"), keeping how many decimals were given. */
export function percentagesIn(text: string): { value: number; decimals: number }[] {
  return [...stripNonQuantities(text).matchAll(/(\d+(?:\.(\d+))?)\s*(?:%|percent\b)/gi)].map(
    (m) => ({
      value: Number(m[1]),
      decimals: m[2]?.length ?? 0,
    }),
  );
}

/** Ratios written as decimals below 1 ("0.973"). */
const ratiosIn = (text: string): number[] =>
  (stripNonQuantities(text).match(/\b0\.\d+\b/g) ?? []).map(Number);

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const close = (f: number, e: number, rel: number, abs: number): boolean =>
  Math.abs(f - e) <= Math.max(Math.abs(e) * rel, abs);

/**
 * Counts (integers) must appear exactly; decimals may be rounded (0.6 % or ±0.05).
 * Durations in seconds (`*_s` columns) may also be stated in minutes or hours (±2 %).
 */
function numberMatches(expected: number, found: readonly number[], column: string): boolean {
  const direct = Number.isInteger(expected)
    ? found.includes(expected)
    : found.some((f) => close(f, expected, 0.006, 0.051));
  if (direct) return true;
  if (!/_s$/.test(column)) return false;
  return [expected / 60, expected / 3600].some((e) => found.some((f) => close(f, e, 0.02, 0.051)));
}

/**
 * A 0..1 ratio stated as a percentage — whole numbers must equal the correctly rounded value,
 * decimals must be within ±0.06 points — or as a decimal ratio within ±0.006.
 */
function percentMatches(ratio: number, text: string): boolean {
  const pct = ratio * 100;
  const asPercent = percentagesIn(text).some(({ value, decimals }) =>
    decimals === 0 ? value === Math.round(pct) : Math.abs(value - pct) <= 0.06,
  );
  return asPercent || ratiosIn(text).some((r) => Math.abs(r - ratio) <= 0.006);
}

function dateMatches(iso: string, text: string): boolean {
  if (text.includes(iso)) return true;
  const [, m, d] = iso.split('-').map(Number);
  if (!m || !d) return false;
  const mon = MONTHS[m - 1];
  return new RegExp(
    `\\b${mon}[a-z]*\\.?\\s+${d}\\b|\\b${d}(st|nd|rd|th)?\\s+(of\\s+)?${mon}`,
    'i',
  ).test(text);
}

export interface ExpectedValue extends ValueCheck {
  value: Cell;
}

/** Whether an expected value is stated in an answer. */
export function valueInText(expected: ExpectedValue, text: string): boolean {
  const { value, kind, column } = expected;
  if (value === null) return /\b(no|none|zero|0)\b/i.test(text);
  switch (kind) {
    case 'number':
      return typeof value === 'number' && numberMatches(value, numbersIn(text), column);
    case 'percent':
      return typeof value === 'number' && percentMatches(value, text);
    case 'text':
      return text.toLowerCase().includes(String(value).toLowerCase());
    case 'date':
      return dateMatches(String(value), text);
  }
}

/** Whether an expected value appears in any cell of rows the agent's own queries returned. */
export function valueInRows(
  expected: ExpectedValue,
  rows: readonly Record<string, Cell>[],
): boolean {
  const { value, kind } = expected;
  return rows.some((row) =>
    Object.values(row).some((cell) => {
      if (value === null) return cell === null;
      if (typeof value === 'number' && typeof cell === 'number') {
        if (kind === 'percent')
          return Math.abs(cell - value) <= 0.0006 || Math.abs(cell - value * 100) <= 0.06;
        return Math.abs(cell - value) <= Math.max(Math.abs(value) * 0.001, 1e-9);
      }
      return String(cell).toLowerCase() === String(value).toLowerCase();
    }),
  );
}

// ---------- refusals ----------

const REFUSAL =
  /\b(i )?(don't|do not|doesn't|does not) (know|have|contain|cover|include|mention)|\b(couldn't|could not|can't|cannot|unable to|wasn't able to|was not able to) (find|answer|help|locate|retrieve|be retrieved|determine)|\bno (information|data|documents?|records?|rows|results?|mention)\b|\bnot (covered|available|found|documented|in (the|our|any) (documents?|data|database))|\bonly help with\b|\boutside (of )?(my|the) scope\b|\bthere (is|are) no (station|st7|data|records?)\b|\bdoesn't exist\b|\bdoes not exist\b/i;

/** True when the answer declines or says the information is not available. */
export const isRefusal = (answer: string): boolean => REFUSAL.test(answer);

// ---------- aggregation ----------

export const mean = (xs: readonly number[]): number | null =>
  xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length;

export const rate = (flags: readonly boolean[]): number | null =>
  mean(flags.map((f) => (f ? 1 : 0)));

export function percentile(xs: readonly number[], p: number): number | null {
  if (xs.length === 0) return null;
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? null;
}
