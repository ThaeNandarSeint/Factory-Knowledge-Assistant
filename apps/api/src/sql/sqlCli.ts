/**
 * Try the guard + read-only executor from the terminal:
 *   pnpm sql "SELECT station_code, fpy FROM v_fpy_daily WHERE day = current_date - 1"
 *   pnpm sql --schema        # print the schema description the LLM sees
 */
import { pathToFileURL } from 'node:url';
import { loadConfig } from '../config.js';
import { createPool } from '../db/client.js';
import { runGuardedQuery } from './executor.js';
import { renderSchemaForLlm } from './schemaCatalog.js';

const PREVIEW_ROWS = 25;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--schema')) {
    console.log(renderSchemaForLlm());
    return;
  }
  const sql = args.join(' ').trim();
  if (!sql) throw new Error('usage: pnpm sql "<SELECT …>" | pnpm sql --schema');

  const config = loadConfig();
  const pool = createPool({
    connectionString: config.DATABASE_URL_RO,
    applicationName: 'fka-sql-cli',
    max: 1,
  });
  try {
    const outcome = await runGuardedQuery(pool, sql);
    if (!outcome.ok) {
      console.log(`\nREJECTED at ${outcome.stage} (${outcome.code}): ${outcome.error}`);
      if (outcome.sql) console.log(`executed SQL: ${outcome.sql}`);
      process.exitCode = 2;
      return;
    }
    console.log(`\nexecuted SQL: ${outcome.sql}`);
    console.log(
      `${outcome.rowCount} row(s) in ${outcome.durationMs} ms${outcome.truncated ? ' (row cap reached)' : ''}; ` +
        `views: ${outcome.relations.join(', ') || '-'}\n`,
    );
    console.table(outcome.rows.slice(0, PREVIEW_ROWS));
    if (outcome.rowCount > PREVIEW_ROWS) console.log(`… ${outcome.rowCount - PREVIEW_ROWS} more`);
  } finally {
    await pool.end();
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
