import { z } from 'zod';
import { renderSchemaForLlm } from '../../sql/schemaCatalog.js';
import type { AgentTool } from './types.js';

const schema = z.object({}).strict();

export const getDbSchemaTool: AgentTool<z.infer<typeof schema>> = {
  name: 'get_db_schema',
  description:
    'Describe the production database views you can query (columns, meaning, units). Call this ' +
    'before your first query_factory_db call in a conversation.',
  schema,
  async run() {
    return {
      ok: true,
      forModel: renderSchemaForLlm(),
      summary: '4 views',
      data: { kind: 'schema' },
    };
  },
};
