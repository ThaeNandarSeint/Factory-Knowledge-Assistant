import { z } from 'zod';
import { DOC_TYPES } from '../../ingestion/types.js';
import type { SearchResult } from '../../retrieval/hybridSearch.js';
import type { AgentTool, RetrievalQuality } from './types.js';

const MAX_CONTENT_CHARS = 1_600;

const schema = z
  .object({
    query: z
      .string()
      .min(3)
      .max(500)
      .describe(
        'What to look for, in plain words. Include defect codes or station names when known.',
      ),
    station: z
      .string()
      .regex(/^ST[1-6]$/)
      .optional()
      .describe(
        "Restrict to one station ('ST1'..'ST6'); station-agnostic documents are still included.",
      ),
    doc_types: z
      .array(z.enum(DOC_TYPES))
      .min(1)
      .optional()
      .describe('Restrict to document types: sop, work_instruction, defect_report, manual.'),
    k: z
      .number()
      .int()
      .min(1)
      .max(8)
      .optional()
      .describe('Number of passages to return (default 5).'),
  })
  .strict();

type Args = z.infer<typeof schema>;

/**
 * "good" when the top hits are found by both vector and keyword search — the two retrievers
 * agree. "weak" when they don't: the passages may be off-topic and must be checked.
 */
export function assessQuality(results: readonly SearchResult[]): RetrievalQuality {
  if (results.length === 0) return 'none';
  const agreed = results
    .slice(0, 3)
    .some((r) => (r.vectorRank ?? 99) <= 10 && (r.keywordRank ?? 99) <= 10);
  return agreed ? 'good' : 'weak';
}

export const searchDocsTool: AgentTool<Args> = {
  name: 'search_docs',
  description:
    'Search the controlled documents (SOPs, work instructions, defect reports, manuals) with hybrid ' +
    'semantic + keyword search. Returns passages with a ready-made `citation` to copy verbatim into ' +
    'the answer. Use for procedures, limits, troubleshooting steps, root causes and who owns a process.',
  schema,
  async run(args, ctx) {
    const results = await ctx.search({
      query: args.query,
      k: args.k ?? 5,
      filters: {
        ...(args.station ? { stationCode: args.station } : {}),
        ...(args.doc_types ? { docTypes: args.doc_types } : {}),
      },
    });
    const quality = assessQuality(results);
    const forModel = {
      retrieval_quality: quality,
      note:
        quality === 'good'
          ? undefined
          : 'Matches are weak or missing. Only use a passage if it clearly answers the question; otherwise say you do not know.',
      results: results.map((r) => ({
        citation: r.citation,
        doc_type: r.docType,
        station: r.stationCode,
        section: r.sectionHeading,
        content:
          r.content.length > MAX_CONTENT_CHARS
            ? `${r.content.slice(0, MAX_CONTENT_CHARS)}…`
            : r.content,
      })),
    };
    return {
      ok: true,
      forModel: JSON.stringify(forModel),
      summary: `${results.length} passage${results.length === 1 ? '' : 's'} (${quality} match)`,
      data: {
        kind: 'search',
        query: args.query,
        quality,
        results: results.map(({ content: _content, ...rest }) => rest),
      },
    };
  },
};
