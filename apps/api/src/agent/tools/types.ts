import { z } from 'zod';
import type { ToolSpec } from '../../llm/types.js';
import type { SearchRequest, SearchResult } from '../../retrieval/hybridSearch.js';
import type { QueryOutcome } from '../../sql/executor.js';

/** Everything a tool may touch, injected per chat request (fakes in tests). */
export interface ToolContext {
  search(request: SearchRequest): Promise<SearchResult[]>;
  runSql(sql: string): Promise<QueryOutcome>;
  /** Per-request mutable state, e.g. the SQL retry budget. */
  state: { sqlFailures: number };
}

export type RetrievalQuality = 'good' | 'weak' | 'none';

/** Structured payload for the UI (citation cards, SQL table). Never shown to the model. */
export type ToolData =
  | {
      kind: 'search';
      query: string;
      quality: RetrievalQuality;
      results: Omit<SearchResult, 'content'>[];
    }
  | { kind: 'schema' }
  | { kind: 'sql'; outcome: QueryOutcome }
  | { kind: 'error'; message: string };

export interface ToolOutput {
  ok: boolean;
  /** JSON text the model reads. */
  forModel: string;
  /** One line for the tool trace, e.g. "5 chunks (good match)". */
  summary: string;
  data: ToolData;
}

export interface AgentTool<A = unknown> {
  name: string;
  description: string;
  schema: z.ZodType<A>;
  run(args: A, ctx: ToolContext): Promise<ToolOutput>;
}

/** JSON Schema for the LLM, generated from the same zod schema that validates the input. */
export function toToolSpec(tool: AgentTool): ToolSpec {
  const parameters = { ...(z.toJSONSchema(tool.schema) as Record<string, unknown>) };
  delete parameters['$schema']; // providers want the bare object schema
  return { name: tool.name, description: tool.description, parameters };
}

export const errorOutput = (message: string): ToolOutput => ({
  ok: false,
  forModel: JSON.stringify({ error: message }),
  summary: message,
  data: { kind: 'error', message },
});
