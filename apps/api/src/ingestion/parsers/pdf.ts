import { extractText, getDocumentProxy, getMeta } from 'unpdf';
import type { ParsedDocument, Segment } from '../types.js';

/** Lines this close to the top/bottom of a page are candidates for running headers/footers. */
const EDGE_LINES = 3;
const PAGE_NUMBER = /^(page\s+)?\d+(\s+(of|\/)\s+\d+)?$/i;

/** "Synthetic demo document Page 2 of 3" and "...Page 3 of 3" normalise to the same key. */
const normaliseForRepeat = (line: string): string => line.replace(/\d+/g, '#').trim().toLowerCase();

/**
 * Removes running headers/footers: page-number lines, and lines that recur in the top or
 * bottom EDGE_LINES of at least half the pages (only meaningful for 2+ pages).
 */
export function stripRunningLines(pages: readonly string[][]): string[][] {
  const counts = new Map<string, number>();
  for (const lines of pages) {
    const edge = new Set(
      [...lines.slice(0, EDGE_LINES), ...lines.slice(-EDGE_LINES)].map(normaliseForRepeat),
    );
    for (const key of edge) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const threshold = Math.max(2, Math.ceil(pages.length / 2));
  const repeated = new Set([...counts].filter(([, n]) => n >= threshold).map(([k]) => k));

  return pages.map((lines) =>
    lines.filter((line, i) => {
      if (PAGE_NUMBER.test(line.trim())) return false;
      const atEdge = i < EDGE_LINES || i >= lines.length - EDGE_LINES;
      return !(atEdge && repeated.has(normaliseForRepeat(line)));
    }),
  );
}

const SECTION = /^(\d{1,2})\.\s+(\S.{0,80})$/; // "8. SPEC_FAIL troubleshooting: what to check"
const SUBSECTION = /^(\d{1,2})\.(\d{1,2})\.?\s+(\S.{0,80})$/; // "6.2 Automated inspection"

/**
 * Numbered list items look like section headings ("1. Clean the ..."). A line is a heading only
 * if it continues the document's section numbering, is short, and does not read like a sentence.
 */
export function detectHeadings(lines: readonly { text: string; page: number }[]): Segment[] {
  let section = 0;
  return lines.map(({ text, page }) => {
    const sub = SUBSECTION.exec(text);
    if (sub && Number(sub[1]) === section && !/[.;]$/.test(text)) {
      return { text, page, headingLevel: 3 };
    }
    const sec = SECTION.exec(text);
    if (
      sec &&
      Number(sec[1]) === section + 1 &&
      !/[.;,]$/.test(text) &&
      !/\.\s/.test(sec[2] ?? '')
    ) {
      section += 1;
      return { text, page, headingLevel: 2 };
    }
    return { text, page };
  });
}

export async function parsePdf(bytes: Uint8Array): Promise<ParsedDocument> {
  // unpdf/pdf.js may detach the buffer it is given; pass a copy so callers can still hash theirs.
  const pdf = await getDocumentProxy(bytes.slice());
  const [{ text, totalPages }, meta] = await Promise.all([
    extractText(pdf, { mergePages: false }),
    getMeta(pdf),
  ]);

  const pageLines = text.map((pageText) =>
    pageText
      .split('\n')
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter((l) => l.length > 0),
  );
  const cleaned = stripRunningLines(pageLines);
  const lines = cleaned.flatMap((ls, i) => ls.map((t) => ({ text: t, page: i + 1 })));

  const info = meta.info;
  const embedded: Record<string, string> = {};
  const fields: [string, unknown][] = [
    ['title', info?.Title],
    ['subject', info?.Subject],
    ['keywords', info?.Keywords],
  ];
  for (const [key, v] of fields) {
    if (typeof v === 'string' && v.trim()) embedded[key] = v.trim();
  }

  return { segments: detectHeadings(lines), pageCount: totalPages, embedded };
}
