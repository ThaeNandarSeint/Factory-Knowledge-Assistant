/**
 * Wire types for the API. They mirror apps/api (routes/chat.ts, agent/agent.ts,
 * sql/executor.ts, ingestion/repository.ts); keep them in sync when the API changes.
 */

export type JsonValue = string | number | boolean | null | JsonValue[] | { [k: string]: JsonValue };

export interface SearchHit {
  chunkId: string;
  docId: string;
  title: string;
  docType: string;
  stationCode: string | null;
  sourcePath: string;
  mimeType: string;
  sectionHeading: string | null;
  pageStart: number;
  pageEnd: number;
  snippet: string;
  score: number;
  vectorRank: number | null;
  keywordRank: number | null;
  citation: string;
}

export type QueryOutcome =
  | {
      ok: true;
      originalSql: string;
      sql: string;
      columns: { name: string; type: string }[];
      rows: Record<string, JsonValue>[];
      rowCount: number;
      truncated: boolean;
      relations: string[];
      durationMs: number;
    }
  | {
      ok: false;
      originalSql: string;
      stage: 'guard' | 'database';
      code: string;
      error: string;
      sql?: string;
    };

export type ToolData =
  | { kind: 'search'; query: string; quality: 'good' | 'weak' | 'none'; results: SearchHit[] }
  | { kind: 'schema' }
  | { kind: 'sql'; outcome: QueryOutcome }
  | { kind: 'error'; message: string };

export interface Citation {
  label: string;
  title: string;
  docId: string;
  sourcePath: string;
  mimeType: string;
  page: number | null;
  sectionHeading: string | null;
  snippet: string;
}

export type StopReason = 'end' | 'tool_use' | 'max_tokens' | 'refusal' | 'other' | 'max_steps';

export type ChatEvent =
  | { type: 'meta'; provider: string; model: string }
  | { type: 'step'; step: number; toolsAllowed: boolean }
  | { type: 'text'; step: number; delta: string }
  | { type: 'tool_call'; step: number; id: string; name: string; input: unknown }
  | {
      type: 'tool_result';
      step: number;
      id: string;
      name: string;
      ok: boolean;
      summary: string;
      durationMs: number;
      data: ToolData;
    }
  | {
      type: 'done';
      answer: string;
      citations: Citation[];
      unverifiedCitations: string[];
      stopReason: StopReason;
      toolSteps: number;
      usage: { inputTokens: number; outputTokens: number };
      model: string;
    }
  | { type: 'error'; message: string };

export interface DocumentSummary {
  docId: string;
  title: string;
  docType: string;
  stationCode: string | null;
  sourcePath: string;
  mimeType: string;
  pageCount: number | null;
  chunkCount: number;
  embeddingModel: string | null;
  updatedAt: string;
}

export interface IngestResult {
  sourcePath: string;
  status: 'ingested' | 'unchanged' | 'failed';
  title?: string;
  chunks?: number;
  pages?: number | null;
  error?: string;
}

export const DOC_TYPES = ['sop', 'work_instruction', 'defect_report', 'manual'] as const;
export type DocType = (typeof DOC_TYPES)[number];
