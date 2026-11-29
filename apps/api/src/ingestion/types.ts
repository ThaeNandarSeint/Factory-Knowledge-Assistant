export const DOC_TYPES = ['sop', 'work_instruction', 'defect_report', 'manual'] as const;
export type DocType = (typeof DOC_TYPES)[number];

/** One line-sized unit of text from a parsed document, with the page it came from. */
export interface Segment {
  text: string;
  /** 1-based page number; Markdown documents are a single "page" 1. */
  page: number;
  /** Set when the line is a section heading (level 1 = document title, 2 = section, 3 = subsection). */
  headingLevel?: number;
}

export interface ParsedDocument {
  segments: Segment[];
  /** null for formats without pages (Markdown). */
  pageCount: number | null;
  /** Metadata found inside the file: PDF info dict or Markdown front matter. */
  embedded: Record<string, string>;
}

export interface DocumentMetadata {
  title: string;
  docType: DocType;
  stationCode: string | null;
}

export interface Chunk {
  index: number;
  content: string;
  sectionHeading: string | null;
  pageStart: number;
  pageEnd: number;
  tokenCount: number;
}

/** ~4 characters per token for English technical text (approximation agreed for this project). */
export const estimateTokens = (text: string): number => Math.max(1, Math.ceil(text.length / 4));
