import { z } from 'zod';
import type { AgentTool } from './types.js';

/** Rows the model sees; the UI gets the full (≤200-row) result. */
const MODEL_ROW_LIMIT = 50;
/** One failed attempt plus one retry, as specified; further calls are refused. */
export const MAX_SQL_FAILURES = 2;

const schema = z
  .object({
    sql: z.string().min(1).max(4000).describe('One PostgreSQL SELECT over the factory views.'),
    purpose: z
      .string()
      .max(200)
      .optional()
      .describe('What this query answers, for the trace shown to the user.'),
  })
  .strict();

type Args = z.infer<typeof schema>;

export const queryFactoryDbTool: AgentTool<Args> = {
  name: 'query_factory_db',
  description:
    'Run one read-only SELECT against the production views (see get_db_schema) and get the rows back. ' +
    'Results are capped at 200 rows: aggregate rather than list. Every number in your answer must ' +
    'come from these results.',
  schema,
  async run(args, ctx) {
    if (ctx.state.sqlFailures >= MAX_SQL_FAILURES) {
      const message =
        'SQL retry budget used up for this question. Do not query again; tell the user the data could not be retrieved.';
      return {
        ok: false,
        forModel: JSON.stringify({ error: message }),
        summary: 'not run: retry budget used up',
        data: { kind: 'error', message },
      };
    }

    const outcome = await ctx.runSql(args.sql);
    if (!outcome.ok) {
      ctx.state.sqlFailures += 1;
      const retryLeft = ctx.state.sqlFailures < MAX_SQL_FAILURES;
      return {
        ok: false,
        forModel: JSON.stringify({
          error: outcome.error,
          rejected_by: outcome.stage,
          next_step: retryLeft
            ? 'Fix the query and call query_factory_db once more.'
            : 'Do not retry. Tell the user the data could not be retrieved and why.',
        }),
        summary: `${outcome.stage === 'guard' ? 'rejected' : 'failed'}: ${outcome.error}`,
        data: { kind: 'sql', outcome },
      };
    }

    return {
      ok: true,
      forModel: JSON.stringify({
        sql: outcome.sql,
        row_count: outcome.rowCount,
        truncated: outcome.truncated,
        rows_shown: Math.min(outcome.rowCount, MODEL_ROW_LIMIT),
        rows: outcome.rows.slice(0, MODEL_ROW_LIMIT),
      }),
      summary: `${outcome.rowCount} row${outcome.rowCount === 1 ? '' : 's'} in ${outcome.durationMs} ms${outcome.truncated ? ' (capped)' : ''}`,
      data: { kind: 'sql', outcome },
    };
  },
};
