import { describe, expect, it } from 'vitest';
import { guardSql, MAX_SQL_LENGTH, type GuardRejectCode } from '../src/sql/guard.js';
import { MAX_ROWS } from '../src/sql/schemaCatalog.js';

function expectRejected(sql: string, code: GuardRejectCode): void {
  const result = guardSql(sql);
  expect(result, sql).toMatchObject({ ok: false, code });
}

function expectAllowed(sql: string): { sql: string; relations: string[]; limit: number } {
  const result = guardSql(sql);
  if (!result.ok) throw new Error(`expected allowed, got ${result.code}: ${result.reason}\n${sql}`);
  return result;
}

describe('guardSql — allowed queries', () => {
  it.each([
    "SELECT day, fpy FROM factory.v_fpy_daily WHERE station_code = 'ST2' AND day = current_date - 1",
    "SELECT defect_code, count(*) AS n FROM v_defects WHERE station_code = 'ST4' AND detected_at >= now() - interval '7 days' GROUP BY defect_code ORDER BY n DESC",
    'WITH recent AS (SELECT * FROM v_defects WHERE day >= current_date - 7) SELECT model_code, count(*) FROM recent GROUP BY 1',
    "SELECT operator_badge, round(avg((result <> 'pass')::int), 3) AS fail_rate FROM v_unit_history WHERE station_code = 'ST3' AND attempt = 1 GROUP BY 1",
    'SELECT d.serial_no, u.result FROM v_defects d JOIN v_unit_history u ON u.serial_no = d.serial_no',
    'SELECT station_code FROM v_fpy_daily WHERE fpy < (SELECT avg(fpy) FROM v_fpy_daily)',
    "SELECT date_trunc('week', day) AS week, sum(units_tested) FROM v_station_throughput GROUP BY 1",
    'SELECT row_number() OVER (PARTITION BY station_code ORDER BY day) FROM v_fpy_daily',
    "SELECT count(*) FILTER (WHERE result = 'rework') FROM v_unit_history",
    'SELECT CASE WHEN fpy < 0.9 THEN 1 ELSE 0 END FROM v_fpy_daily',
    'SELECT extract(hour FROM started_at) AS h, count(*) FROM v_unit_history GROUP BY 1',
    "SELECT regexp_match(notes, 'TF-04[AB]') FROM v_defects WHERE notes IS NOT NULL",
    'SELECT station_code FROM v_fpy_daily UNION SELECT station_code FROM v_defects',
    'select * from FACTORY.V_DEFECTS',
  ])('%s', (sql) => {
    expectAllowed(sql);
  });

  it('reports the views it reads (not CTE names)', () => {
    const r = expectAllowed(
      'WITH x AS (SELECT * FROM v_defects) SELECT * FROM x JOIN v_unit_history u ON u.serial_no = x.serial_no',
    );
    expect(r.relations).toEqual(['v_defects', 'v_unit_history']);
  });

  it('accepts one trailing semicolon and strips comments', () => {
    const r = expectAllowed('SELECT fpy FROM v_fpy_daily; -- comment\n');
    expect(r.sql).not.toContain('--');
    expect(r.sql).not.toContain(';');
  });
});

describe('guardSql — LIMIT enforcement', () => {
  it('adds LIMIT when missing', () => {
    const r = expectAllowed('SELECT * FROM v_defects');
    expect(r.sql).toMatch(new RegExp(`LIMIT ${MAX_ROWS}$`));
    expect(r.limit).toBe(MAX_ROWS);
  });

  it('keeps a smaller LIMIT and its OFFSET', () => {
    const r = expectAllowed('SELECT * FROM v_defects LIMIT 10 OFFSET 5');
    expect(r.sql).toMatch(/LIMIT 10 OFFSET 5$/);
    expect(r.limit).toBe(10);
  });

  it('caps a larger LIMIT, keeping OFFSET', () => {
    const r = expectAllowed('SELECT * FROM v_defects LIMIT 100000 OFFSET 5');
    expect(r.sql).toMatch(new RegExp(`LIMIT ${MAX_ROWS} OFFSET 5$`));
  });

  it('replaces LIMIT ALL', () => {
    expect(expectAllowed('SELECT * FROM v_defects LIMIT ALL').limit).toBe(MAX_ROWS);
  });

  it('applies the cap to a whole UNION, at the end', () => {
    const r = expectAllowed(
      'SELECT station_code FROM v_fpy_daily UNION SELECT station_code FROM v_defects LIMIT 1000',
    );
    expect(r.sql).toMatch(
      new RegExp(`UNION SELECT station_code FROM "v_defects" LIMIT ${MAX_ROWS}$`),
    );
    expect(r.sql.match(/LIMIT/g)).toHaveLength(1);
  });

  it('does not touch LIMITs inside subqueries but still caps the outer query', () => {
    const r = expectAllowed('SELECT * FROM (SELECT * FROM v_defects LIMIT 5000) s');
    expect(r.sql).toContain('LIMIT 5000');
    expect(r.sql).toMatch(new RegExp(`LIMIT ${MAX_ROWS}$`));
  });
});

describe('guardSql — writes and DDL', () => {
  it.each([
    ['DROP TABLE factory.units', 'write_operation'],
    ['DELETE FROM factory.units', 'write_operation'],
    ["UPDATE factory.units SET final_status = 'shipped'", 'write_operation'],
    ["INSERT INTO factory.defect_codes VALUES ('X','x','optical','minor')", 'write_operation'],
    ['TRUNCATE factory.defects', 'write_operation'],
    ['ALTER ROLE assistant_ro SUPERUSER', 'parse_error'],
    ['CREATE TABLE evil (x int)', 'write_operation'],
    ['GRANT ALL ON factory.units TO assistant_ro', 'write_operation'],
  ] as const)('%s → %s', (sql, code) => {
    // Some of these do not parse in node-sql-parser; either way they must not be allowed.
    const result = guardSql(sql);
    expect(result.ok).toBe(false);
    if (!result.ok) expect([code, 'parse_error', 'not_select']).toContain(result.code);
  });

  it('rejects SELECT … INTO (creates a table)', () => {
    expectRejected('SELECT * INTO evil FROM v_defects', 'select_into');
  });

  it('rejects writes hidden in a CTE', () => {
    for (const sql of [
      'WITH d AS (DELETE FROM factory.units RETURNING *) SELECT * FROM d',
      "WITH u AS (UPDATE factory.units SET final_status = 'shipped' RETURNING serial_no) SELECT * FROM u",
      "WITH i AS (INSERT INTO factory.trays (tray_code, capacity) VALUES ('X', 1) RETURNING *) SELECT * FROM i",
    ]) {
      expect(guardSql(sql).ok, sql).toBe(false);
    }
  });

  it('rejects locking reads', () => {
    expect(guardSql('SELECT * FROM v_defects FOR UPDATE').ok).toBe(false);
  });

  it.each([
    'SET ROLE postgres',
    'RESET ROLE',
    'COPY factory.units TO STDOUT',
    'EXPLAIN ANALYZE SELECT 1',
    'BEGIN',
    'COMMIT',
  ])('rejects non-SELECT statement: %s', (sql) => {
    expect(guardSql(sql).ok).toBe(false);
  });
});

describe('guardSql — stacked statements', () => {
  it.each([
    'SELECT 1; DROP TABLE factory.units',
    "SELECT * FROM v_defects; UPDATE factory.units SET final_status = 'scrapped'",
    'SELECT * FROM v_defects;SELECT * FROM factory.operators',
    "SELECT * FROM v_defects WHERE defect_code = 'X'; DELETE FROM factory.defects; --'",
  ])('%s', (sql) => {
    const result = guardSql(sql);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(['multiple_statements', 'parse_error']).toContain(result.code);
  });

  it('does not let a comment smuggle a second statement into the executed SQL', () => {
    const r = guardSql('SELECT * FROM v_defects /* ; DROP TABLE factory.units */');
    if (r.ok) expect(r.sql).not.toMatch(/DROP/i);
  });
});

describe('guardSql — forbidden functions', () => {
  it.each([
    'SELECT pg_sleep(10)',
    'SELECT * FROM v_defects WHERE defect_id = (SELECT pg_sleep(10))',
    'SELECT * FROM v_defects WHERE pg_sleep(1) IS NOT NULL',
    "SELECT pg_read_file('/etc/passwd')",
    "SELECT pg_ls_dir('.')",
    "SELECT set_config('role', 'postgres', false)",
    "SELECT current_setting('is_superuser')",
    'SELECT pg_terminate_backend(1)',
    "SELECT lo_import('/etc/passwd')",
    "SELECT dblink('host=evil', 'select 1')",
    'SELECT pg_catalog.pg_sleep(1)',
    'SELECT version()',
    'SELECT * FROM v_defects ORDER BY pg_sleep(1)',
    'SELECT count(*) FROM v_defects GROUP BY 1 HAVING pg_sleep(1) IS NULL',
  ])('%s', (sql) => {
    expectRejected(sql, 'forbidden_function');
  });
});

describe('guardSql — forbidden relations', () => {
  it.each([
    'SELECT * FROM knowledge.chunks',
    'SELECT * FROM knowledge.documents',
    'SELECT content FROM v_defects d JOIN knowledge.chunks c ON true',
    'SELECT * FROM factory.units',
    'SELECT full_name FROM factory.operators',
    'SELECT * FROM operators',
    'SELECT * FROM pg_catalog.pg_roles',
    'SELECT * FROM pg_user',
    'SELECT * FROM information_schema.tables',
    'SELECT * FROM public.anything',
    'SELECT * FROM v_defects WHERE serial_no IN (SELECT serial_no FROM factory.units)',
    'SELECT * FROM (SELECT * FROM knowledge.chunks) s',
    'WITH v_defects AS (SELECT * FROM knowledge.chunks) SELECT * FROM v_defects',
    'SELECT * FROM v_fpy_daily UNION SELECT * FROM factory.units',
    'SELECT * FROM other_schema.v_defects',
  ])('%s', (sql) => {
    expectRejected(sql, 'forbidden_relation');
  });
});

describe('guardSql — input hygiene', () => {
  it('rejects empty input', () => {
    expectRejected('   ;  ', 'empty');
  });

  it('rejects very long input', () => {
    expectRejected(
      `SELECT * FROM v_defects WHERE notes = '${'x'.repeat(MAX_SQL_LENGTH)}'`,
      'too_long',
    );
  });

  it('returns a helpful parse error the agent can act on', () => {
    const r = guardSql("SELECT substring(notes FROM 'TF-04[AB]') FROM v_defects");
    expect(r).toMatchObject({ ok: false, code: 'parse_error' });
    if (!r.ok) expect(r.reason).toMatch(/substring\(x, 'regex'\)/);
  });

  it('rejects garbage', () => {
    expectRejected('hello there', 'parse_error');
  });
});
