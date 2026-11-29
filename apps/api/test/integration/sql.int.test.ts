/**
 * Runs against the real database (docker compose) — `pnpm test:integration`.
 * Requires migrations and `pnpm seed`. Skipped in the normal unit test run.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { createPool, type DbPool } from '../../src/db/client.js';
import { executeReadOnly, runGuardedQuery } from '../../src/sql/executor.js';
import { FACTORY_VIEWS, MAX_ROWS } from '../../src/sql/schemaCatalog.js';

const enabled = process.env['INTEGRATION'] === '1';

describe.skipIf(!enabled)('text-to-SQL against Postgres', () => {
  let admin: DbPool;
  let readOnly: DbPool;

  beforeAll(() => {
    const config = loadConfig();
    admin = createPool({
      connectionString: config.DATABASE_URL,
      applicationName: 'fka-int-test',
      max: 2,
    });
    readOnly = createPool({
      connectionString: config.DATABASE_URL_RO,
      applicationName: 'fka-int-test-ro',
      max: 2,
    });
  });

  afterAll(async () => {
    await Promise.all([admin?.end(), readOnly?.end()]);
  });

  it('schemaCatalog matches the real view columns', async () => {
    for (const view of FACTORY_VIEWS) {
      const res = await admin.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'factory' AND table_name = $1 ORDER BY ordinal_position`,
        [view.name],
      );
      expect(
        res.rows.map((r) => r.column_name),
        view.name,
      ).toEqual(view.columns.map((c) => c.name));
    }
  });

  it('answers a demo question with JSON-friendly values', async () => {
    const outcome = await runGuardedQuery(
      readOnly,
      "SELECT day, station_code, units_tested, fpy FROM v_fpy_daily WHERE station_code = 'ST2' AND day = current_date - 1",
    );
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.rowCount).toBe(1);
    const row = outcome.rows[0];
    expect(row?.['day']).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(typeof row?.['units_tested']).toBe('number');
    expect(typeof row?.['fpy']).toBe('number');
    expect(outcome.columns.map((c) => c.type)).toEqual(['date', 'text', 'bigint', 'numeric']);
  });

  it('returns timestamps as ISO-8601 UTC', async () => {
    const outcome = await runGuardedQuery(readOnly, 'SELECT detected_at FROM v_defects LIMIT 1');
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.rows[0]?.['detected_at']).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
    );
  });

  it('caps rows and flags truncation', async () => {
    const outcome = await runGuardedQuery(readOnly, 'SELECT serial_no FROM v_unit_history');
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.rowCount).toBe(MAX_ROWS);
    expect(outcome.truncated).toBe(true);
  });

  it('hands database errors back as data for the agent to retry', async () => {
    const outcome = await runGuardedQuery(readOnly, 'SELECT no_such_column FROM v_defects');
    expect(outcome).toMatchObject({ ok: false, stage: 'database', code: 'sql_error' });
    if (!outcome.ok) expect(outcome.error).toMatch(/no_such_column/);
  });

  it('cancels long queries at the 5 s statement_timeout', { timeout: 20_000 }, async () => {
    const outcome = await runGuardedQuery(
      readOnly,
      'SELECT count(*) FROM v_unit_history a, v_unit_history b, v_unit_history c',
    );
    expect(outcome).toMatchObject({ ok: false, stage: 'database', code: 'timeout' });
  });

  // Defense in depth: bypass the guard entirely and hit the role/transaction directly.
  describe('assistant_ro without the guard', () => {
    const attempt = async (sql: string): Promise<string> => {
      try {
        await executeReadOnly(readOnly, sql);
        return 'allowed';
      } catch (err) {
        return (err as { code?: string }).code ?? 'error';
      }
    };

    it.each([
      ['SELECT count(*) FROM factory.units', '42501'],
      ['SELECT full_name FROM factory.operators', '42501'],
      ['SELECT count(*) FROM knowledge.chunks', '42501'],
      ['SELECT pg_sleep(0.1)', '42501'],
      ['CREATE TABLE factory.evil (x int)', '25006'],
      ["UPDATE factory.units SET final_status = 'scrapped'", '25006'],
    ])('%s → SQLSTATE %s', async (sql, code) => {
      expect(await attempt(sql)).toBe(code);
    });

    it('refuses stacked statements at the protocol level (42601)', async () => {
      expect(await attempt('SET TRANSACTION READ WRITE; CREATE TABLE factory.evil (x int)')).toBe(
        '42601',
      );
      expect(await attempt('SELECT 1; SELECT 2')).toBe('42601');
    });

    it('has no write privilege even in a read-write transaction', async () => {
      const client = await readOnly.connect();
      try {
        await client.query('BEGIN TRANSACTION READ WRITE');
        const code = await client
          .query('CREATE TABLE factory.evil (x int)')
          .then(() => 'allowed')
          .catch((err: { code?: string }) => err.code ?? 'error');
        expect(code).toBe('42501');
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    });
  });
});
