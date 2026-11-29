import type { SearchResult } from '../retrieval/hybridSearch.js';

export interface Citation {
  /** The bracketed text as written in the answer, without brackets. */
  label: string;
  title: string;
  docId: string;
  sourcePath: string;
  mimeType: string;
  /** Page the UI should open (first cited page); null for Markdown. */
  page: number | null;
  sectionHeading: string | null;
  snippet: string;
}

export interface CitationCheck {
  /** Citations that match a passage retrieved in this run, in order of first appearance. */
  citations: Citation[];
  /** Bracketed references that look like citations but match nothing retrieved. */
  unverified: string[];
}

type Source = Pick<
  SearchResult,
  | 'title'
  | 'docId'
  | 'sourcePath'
  | 'mimeType'
  | 'pageStart'
  | 'pageEnd'
  | 'sectionHeading'
  | 'snippet'
  | 'citation'
>;

const BRACKETS = /\[([^[\]\n]{3,200})\]/g;
const PAGES = /,\s*pp?\.\s*(\d+)(?:\s*[–-]\s*(\d+))?\s*$/;
const SECTION = /,\s*§\s*(.+)$/;

const norm = (s: string): string =>
  s.toLowerCase().replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();

/** Splits "Title, p. 2" / "Title, pp. 1–2" / "Title, § Steps" into parts. */
export function parseCitationLabel(label: string): {
  title: string;
  pages: [number, number] | null;
  section: string | null;
} {
  const pages = PAGES.exec(label);
  if (pages) {
    const start = Number(pages[1]);
    return {
      title: label.slice(0, pages.index).trim(),
      pages: [start, Number(pages[2] ?? start)],
      section: null,
    };
  }
  const section = SECTION.exec(label);
  if (section)
    return {
      title: label.slice(0, section.index).trim(),
      pages: null,
      section: section[1]?.trim() ?? null,
    };
  return { title: label.trim(), pages: null, section: null };
}

/**
 * Matches bracketed references in the answer against what search_docs actually returned.
 * A citation is verified when its title matches a retrieved document and its page range
 * overlaps a retrieved passage of that document (or, for Markdown, the section matches).
 * Bracketed text that names no retrieved title and has no page/section marker is ignored
 * (it is probably not meant as a citation, e.g. "[optional]").
 */
export function checkCitations(answer: string, sources: readonly Source[]): CitationCheck {
  const citations: Citation[] = [];
  const unverified: string[] = [];
  const seen = new Set<string>();

  for (const match of answer.matchAll(BRACKETS)) {
    const label = (match[1] ?? '').trim();
    if (seen.has(label)) continue;
    seen.add(label);

    const parsed = parseCitationLabel(label);
    const sameDoc = sources.filter((s) => norm(s.title) === norm(parsed.title));
    if (sameDoc.length === 0) {
      if (parsed.pages || parsed.section) unverified.push(label);
      continue;
    }

    const hit = sameDoc.find((s) => {
      if (parsed.pages) return parsed.pages[0] <= s.pageEnd && parsed.pages[1] >= s.pageStart;
      if (parsed.section) return norm(s.citation).includes(norm(parsed.section));
      return true; // title-only reference to a retrieved document
    });
    if (!hit) {
      unverified.push(label);
      continue;
    }
    citations.push({
      label,
      title: hit.title,
      docId: hit.docId,
      sourcePath: hit.sourcePath,
      mimeType: hit.mimeType,
      page:
        hit.mimeType === 'application/pdf'
          ? Math.max(parsed.pages?.[0] ?? hit.pageStart, hit.pageStart)
          : null,
      sectionHeading: hit.sectionHeading,
      snippet: hit.snippet,
    });
  }
  return { citations, unverified };
}
