/**
 * Seeds the `factory` schema with deterministic synthetic production data.
 *
 *   pnpm seed                       # 60 days ending now, seed 42
 *   pnpm seed --seed 7 --days 30 --end 2026-11-28T18:00:00Z
 *
 * Re-running replaces all factory data (TRUNCATE … RESTART IDENTITY).
 */
import pg from 'pg';
import { DEFECT_CODES, PRODUCT_MODELS, STATIONS, TRAY_CAPACITY, TRAY_COUNT } from './lib/domain.js';
import { parseArgs, requireEnv } from './lib/env.js';
import { simulate, type Simulation } from './lib/simulate.js';

type PgType = 'bigint' | 'smallint' | 'integer' | 'text' | 'timestamptz';
type Cell = string | number | Date | null;

interface Column {
  name: string;
  type: PgType;
}

const CHUNK = 5_000;

/** Bulk insert via unnest(): one round trip per CHUNK rows, explicit ids kept. */
async function insertRows(
  client: pg.PoolClient,
  table: string,
  columns: readonly Column[],
  rows: readonly (readonly Cell[])[],
): Promise<void> {
  const names = columns.map((c) => c.name).join(', ');
  const unnest = columns.map((c, i) => `$${i + 1}::${c.type}[]`).join(', ');
  const sql = `INSERT INTO ${table} (${names}) OVERRIDING SYSTEM VALUE SELECT * FROM unnest(${unnest})`;
  for (let start = 0; start < rows.length; start += CHUNK) {
    const slice = rows.slice(start, start + CHUNK);
    const params = columns.map((_, ci) => slice.map((r) => r[ci] ?? null));
    await client.query(sql, params);
  }
}

async function resetIdentity(client: pg.PoolClient, table: string, column: string): Promise<void> {
  await client.query(
    `SELECT setval(pg_get_serial_sequence($1, $2), coalesce((SELECT max(${column}) FROM ${table}), 0) + 1, false)`,
    [table, column],
  );
}

async function writeSimulation(client: pg.PoolClient, sim: Simulation): Promise<void> {
  await client.query(
    `TRUNCATE factory.defects, factory.trace_steps, factory.units, factory.trays,
              factory.operators, factory.product_models, factory.defect_codes, factory.stations
     RESTART IDENTITY CASCADE`,
  );

  await insertRows(
    client,
    'factory.stations',
    [
      { name: 'station_id', type: 'smallint' },
      { name: 'station_code', type: 'text' },
      { name: 'name', type: 'text' },
      { name: 'process', type: 'text' },
      { name: 'sequence_no', type: 'smallint' },
    ],
    STATIONS.map((s) => [s.id, s.code, s.name, s.process, s.id]),
  );
  await insertRows(
    client,
    'factory.product_models',
    [
      { name: 'model_id', type: 'smallint' },
      { name: 'model_code', type: 'text' },
      { name: 'name', type: 'text' },
      { name: 'family', type: 'text' },
    ],
    PRODUCT_MODELS.map((m) => [m.id, m.code, m.name, m.family]),
  );
  await insertRows(
    client,
    'factory.defect_codes',
    [
      { name: 'defect_code', type: 'text' },
      { name: 'description', type: 'text' },
      { name: 'category', type: 'text' },
      { name: 'severity', type: 'text' },
    ],
    DEFECT_CODES.map((d) => [d.code, d.description, d.category, d.severity]),
  );
  await insertRows(
    client,
    'factory.operators',
    [
      { name: 'operator_id', type: 'smallint' },
      { name: 'badge', type: 'text' },
      { name: 'full_name', type: 'text' },
      { name: 'shift', type: 'text' },
    ],
    sim.operators.map((o) => [o.id, o.badge, o.fullName, o.shift]),
  );
  await insertRows(
    client,
    'factory.trays',
    [
      { name: 'tray_id', type: 'integer' },
      { name: 'tray_code', type: 'text' },
      { name: 'capacity', type: 'smallint' },
    ],
    Array.from({ length: TRAY_COUNT }, (_, i) => [
      i + 1,
      `TRAY-${String(i + 1).padStart(3, '0')}`,
      TRAY_CAPACITY,
    ]),
  );
  await insertRows(
    client,
    'factory.units',
    [
      { name: 'unit_id', type: 'bigint' },
      { name: 'serial_no', type: 'text' },
      { name: 'model_id', type: 'smallint' },
      { name: 'tray_id', type: 'integer' },
      { name: 'started_at', type: 'timestamptz' },
      { name: 'completed_at', type: 'timestamptz' },
      { name: 'final_status', type: 'text' },
    ],
    sim.units.map((u) => [
      u.unitId,
      u.serialNo,
      u.modelId,
      u.trayId,
      u.startedAt,
      u.completedAt,
      u.finalStatus,
    ]),
  );
  await insertRows(
    client,
    'factory.trace_steps',
    [
      { name: 'step_id', type: 'bigint' },
      { name: 'unit_id', type: 'bigint' },
      { name: 'station_id', type: 'smallint' },
      { name: 'operator_id', type: 'smallint' },
      { name: 'attempt', type: 'smallint' },
      { name: 'result', type: 'text' },
      { name: 'started_at', type: 'timestamptz' },
      { name: 'ended_at', type: 'timestamptz' },
    ],
    sim.steps.map((s) => [
      s.stepId,
      s.unitId,
      s.stationId,
      s.operatorId,
      s.attempt,
      s.result,
      s.startedAt,
      s.endedAt,
    ]),
  );
  await insertRows(
    client,
    'factory.defects',
    [
      { name: 'defect_id', type: 'bigint' },
      { name: 'step_id', type: 'bigint' },
      { name: 'defect_code', type: 'text' },
      { name: 'detected_at', type: 'timestamptz' },
      { name: 'notes', type: 'text' },
    ],
    sim.defects.map((d) => [d.defectId, d.stepId, d.defectCode, d.detectedAt, d.notes]),
  );

  for (const [table, column] of [
    ['factory.product_models', 'model_id'],
    ['factory.operators', 'operator_id'],
    ['factory.trays', 'tray_id'],
    ['factory.units', 'unit_id'],
    ['factory.trace_steps', 'step_id'],
    ['factory.defects', 'defect_id'],
  ] as const) {
    await resetIdentity(client, table, column);
  }
}

/** Prints the numbers behind the demo questions, read back through the curated views. */
async function printSummary(client: pg.PoolClient): Promise<void> {
  const fpy = await client.query<{ station_code: string; fpy: string; units_tested: string }>(
    `SELECT station_code, fpy, units_tested FROM factory.v_fpy_daily
     WHERE day = (now() AT TIME ZONE 'UTC')::date - 1 ORDER BY station_code`,
  );
  const spike = await client.query<{ window: string; spec_fail: string }>(
    `SELECT CASE WHEN detected_at >= now() - interval '7 days' THEN 'last 7 days' ELSE 'prior 7 days' END AS window,
            count(*) AS spec_fail
     FROM factory.v_defects
     WHERE station_code = 'ST4' AND defect_code = 'SPEC_FAIL' AND detected_at >= now() - interval '14 days'
     GROUP BY 1 ORDER BY 1`,
  );
  console.log('\nFPY yesterday (UTC):');
  console.table(fpy.rows);
  console.log('ST4 SPEC_FAIL defects:');
  console.table(spike.rows);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const seed = Number(args.get('seed') ?? 42);
  const days = Number(args.get('days') ?? 60);
  const end = args.has('end') ? new Date(args.get('end') ?? '') : new Date();
  if (
    !Number.isInteger(seed) ||
    !Number.isInteger(days) ||
    days < 1 ||
    Number.isNaN(end.getTime())
  ) {
    throw new Error('usage: seed-factory-data [--seed <int>] [--days <int>] [--end <ISO date>]');
  }

  const started = performance.now();
  const sim = simulate({ seed, end, days });
  console.log(
    `simulated ${sim.units.length} units, ${sim.steps.length} trace steps, ${sim.defects.length} defects ` +
      `(seed ${seed}, ${days} days ending ${end.toISOString()})`,
  );

  const pool = new pg.Pool({ connectionString: requireEnv('DATABASE_URL'), max: 1 });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await writeSimulation(client, sim);
    await client.query('COMMIT');
    console.log(`wrote factory schema in ${Math.round(performance.now() - started)} ms`);
    await printSummary(client);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
