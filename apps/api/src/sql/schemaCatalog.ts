/**
 * The only relations the text-to-SQL tool may read, with the descriptions the LLM sees.
 * Keep in sync with db/init/004_factory_views.sql (an integration test checks the columns)
 * and the GRANTs in 005_readonly_role.sql.
 */

export interface ColumnInfo {
  name: string;
  type: string;
  description: string;
}

export interface ViewInfo {
  name: string;
  description: string;
  /** One row per … */
  grain: string;
  columns: readonly ColumnInfo[];
}

const station: ColumnInfo = {
  name: 'station_code',
  type: 'text',
  description:
    "Station code 'ST1'..'ST6' (ST1 PCBA Inspection, ST2 Laser Die Attach, ST3 Fiber Alignment, ST4 Optical Spec Test, ST5 Burn-in, ST6 Final QC & Pack)",
};
const stationName: ColumnInfo = {
  name: 'station_name',
  type: 'text',
  description: 'Station display name',
};
const day: ColumnInfo = { name: 'day', type: 'date', description: 'UTC calendar day' };

export const FACTORY_VIEWS: readonly ViewInfo[] = [
  {
    name: 'v_fpy_daily',
    description:
      'First-pass yield (FPY) per station per UTC day. FPY = units whose FIRST attempt at the station passed / units with a first attempt that day.',
    grain: 'station per day',
    columns: [
      day,
      station,
      stationName,
      {
        name: 'units_tested',
        type: 'bigint',
        description: 'Units with a first attempt at the station that day',
      },
      {
        name: 'units_passed_first',
        type: 'bigint',
        description: 'Of those, units whose first attempt passed',
      },
      {
        name: 'fpy',
        type: 'numeric',
        description:
          'units_passed_first / units_tested, 0..1 (4 decimals). Multiply by 100 for percent.',
      },
    ],
  },
  {
    name: 'v_defects',
    description: 'One row per recorded defect. Every rework or fail result has exactly one defect.',
    grain: 'defect',
    columns: [
      { name: 'defect_id', type: 'bigint', description: 'Defect id' },
      { name: 'detected_at', type: 'timestamptz', description: 'When the defect was recorded' },
      { ...day, description: 'UTC day of detected_at' },
      station,
      stationName,
      {
        name: 'defect_code',
        type: 'text',
        description:
          "Defect code, e.g. 'SPEC_FAIL', 'FIBER_MISALIGN', 'VOID_DIE_ATTACH', 'TX_POWER_LOW'",
      },
      {
        name: 'defect_description',
        type: 'text',
        description: 'Human description of the defect code',
      },
      {
        name: 'defect_category',
        type: 'text',
        description: "'optical' | 'mechanical' | 'electrical' | 'cosmetic'",
      },
      {
        name: 'severity',
        type: 'text',
        description: "'minor' | 'major' | 'critical' (critical = scrapped immediately)",
      },
      { name: 'serial_no', type: 'text', description: 'Unit serial number' },
      { name: 'model_code', type: 'text', description: "Product model, e.g. 'TRX-400G-DR4'" },
      {
        name: 'operator_badge',
        type: 'text',
        description: "Operator badge, e.g. 'OP-2307' (no names are stored)",
      },
      { name: 'shift', type: 'text', description: "'A' 06-14, 'B' 14-22, 'C' 22-06 UTC" },
      { name: 'attempt', type: 'smallint', description: 'Attempt number at the station (1..3)' },
      {
        name: 'notes',
        type: 'text',
        description:
          "Free text: measured values, test fixture (e.g. 'fixture TF-04B'), epoxy lot (e.g. 'epoxy lot EPX-2291'). Often NULL.",
      },
    ],
  },
  {
    name: 'v_station_throughput',
    description:
      'Station activity per UTC day: distinct units, step counts by result, average cycle time.',
    grain: 'station per day',
    columns: [
      day,
      station,
      stationName,
      {
        name: 'units_processed',
        type: 'bigint',
        description: 'Distinct units with any attempt that day',
      },
      {
        name: 'total_steps',
        type: 'bigint',
        description: 'All attempts (first attempts and reworks)',
      },
      { name: 'pass_count', type: 'bigint', description: "Attempts with result 'pass'" },
      {
        name: 'fail_count',
        type: 'bigint',
        description: "Attempts with result 'fail' (unit scrapped)",
      },
      {
        name: 'rework_count',
        type: 'bigint',
        description: "Attempts with result 'rework' (unit sent back for another attempt)",
      },
      {
        name: 'avg_cycle_time_s',
        type: 'numeric',
        description: 'Average attempt duration in seconds',
      },
    ],
  },
  {
    name: 'v_unit_history',
    description:
      'Every station attempt of every unit (its full route). Use for per-operator, per-shift or per-model analysis and for tracing a serial number.',
    grain: 'unit station attempt',
    columns: [
      { name: 'serial_no', type: 'text', description: 'Unit serial number' },
      { name: 'model_code', type: 'text', description: 'Product model' },
      {
        name: 'model_family',
        type: 'text',
        description: "'100G' | '200G' | '400G' | '800G' | 'AOC'",
      },
      { name: 'tray_code', type: 'text', description: "Tray, e.g. 'TRAY-007'" },
      { name: 'final_status', type: 'text', description: "'in_progress' | 'shipped' | 'scrapped'" },
      station,
      { name: 'station_sequence', type: 'smallint', description: 'Routing order 1..6' },
      { name: 'attempt', type: 'smallint', description: 'Attempt number at this station (1..3)' },
      {
        name: 'result',
        type: 'text',
        description: "'pass' | 'rework' (failed, will be retried) | 'fail' (failed, scrapped)",
      },
      { name: 'operator_badge', type: 'text', description: 'Operator badge' },
      {
        name: 'started_at',
        type: 'timestamptz',
        description: 'Attempt start (UTC); shift = hour of started_at',
      },
      { name: 'ended_at', type: 'timestamptz', description: 'Attempt end' },
      { name: 'cycle_time_s', type: 'numeric', description: 'Attempt duration in seconds' },
      {
        name: 'defect_codes',
        type: 'text',
        description: 'Comma-separated defect codes for this attempt, NULL if it passed',
      },
    ],
  },
];

export const ALLOWED_SCHEMA = 'factory';
export const ALLOWED_RELATIONS: ReadonlySet<string> = new Set(FACTORY_VIEWS.map((v) => v.name));
export const MAX_ROWS = 200;

/** Compact Markdown description handed to the LLM by the get_db_schema tool. */
export function renderSchemaForLlm(): string {
  const views = FACTORY_VIEWS.map((v) => {
    const cols = v.columns.map((c) => `  - ${c.name} (${c.type}): ${c.description}`).join('\n');
    return `### factory.${v.name}\n${v.description} One row per ${v.grain}.\n${cols}`;
  });
  return [
    'PostgreSQL 16. You may only SELECT from these four views (schema `factory`, which is on the search_path).',
    `A single SELECT (CTEs allowed) is accepted. Results are capped at ${MAX_ROWS} rows; aggregate instead of listing rows.`,
    "Timestamps are UTC. 'Yesterday' = current_date - 1. 'This week' = the last 7 days unless the user says otherwise.",
    '',
    ...views,
  ].join('\n');
}
