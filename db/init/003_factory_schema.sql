-- 003: factory schema (synthetic production + traceability data)
-- Base tables are NOT visible to the LLM; it queries the v_* views in 004.

CREATE TABLE IF NOT EXISTS factory.stations (
  station_id   smallint PRIMARY KEY,
  station_code text NOT NULL UNIQUE,      -- 'ST1'..'ST6'
  name         text NOT NULL,
  process      text NOT NULL,             -- short description of what happens here
  sequence_no  smallint NOT NULL UNIQUE   -- routing order
);

CREATE TABLE IF NOT EXISTS factory.product_models (
  model_id   smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  model_code text NOT NULL UNIQUE,
  name       text NOT NULL,
  family     text NOT NULL
);

CREATE TABLE IF NOT EXISTS factory.operators (
  operator_id smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  badge       text NOT NULL UNIQUE,       -- the only operator identifier exposed to the LLM
  full_name   text NOT NULL,              -- synthetic; never exposed through views
  shift       text NOT NULL CHECK (shift IN ('A', 'B', 'C'))
);

CREATE TABLE IF NOT EXISTS factory.trays (
  tray_id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tray_code text NOT NULL UNIQUE,
  capacity  smallint NOT NULL CHECK (capacity > 0)
);

CREATE TABLE IF NOT EXISTS factory.defect_codes (
  defect_code text PRIMARY KEY,           -- e.g. 'SPEC_FAIL', 'FIBER_MISALIGN'
  description text NOT NULL,
  category    text NOT NULL,              -- optical | mechanical | electrical | cosmetic
  severity    text NOT NULL CHECK (severity IN ('minor', 'major', 'critical'))
);

CREATE TABLE IF NOT EXISTS factory.units (
  unit_id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  serial_no    text NOT NULL UNIQUE,
  model_id     smallint NOT NULL REFERENCES factory.product_models (model_id),
  tray_id      integer REFERENCES factory.trays (tray_id),
  started_at   timestamptz NOT NULL,
  completed_at timestamptz,
  final_status text NOT NULL CHECK (final_status IN ('in_progress', 'shipped', 'scrapped'))
);

CREATE INDEX IF NOT EXISTS units_model_idx   ON factory.units (model_id);
CREATE INDEX IF NOT EXISTS units_started_idx ON factory.units (started_at);

-- One row per station visit. A unit may visit a station several times (attempt 1, 2, ...).
CREATE TABLE IF NOT EXISTS factory.trace_steps (
  step_id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unit_id      bigint   NOT NULL REFERENCES factory.units (unit_id) ON DELETE CASCADE,
  station_id   smallint NOT NULL REFERENCES factory.stations (station_id),
  operator_id  smallint REFERENCES factory.operators (operator_id),
  attempt      smallint NOT NULL CHECK (attempt >= 1),
  result       text     NOT NULL CHECK (result IN ('pass', 'fail', 'rework')),
  started_at   timestamptz NOT NULL,
  ended_at     timestamptz NOT NULL,
  CHECK (ended_at >= started_at),
  UNIQUE (unit_id, station_id, attempt)
);

CREATE INDEX IF NOT EXISTS trace_steps_station_time_idx ON factory.trace_steps (station_id, started_at);
CREATE INDEX IF NOT EXISTS trace_steps_unit_idx         ON factory.trace_steps (unit_id);

CREATE TABLE IF NOT EXISTS factory.defects (
  defect_id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  step_id     bigint   NOT NULL REFERENCES factory.trace_steps (step_id) ON DELETE CASCADE,
  defect_code text     NOT NULL REFERENCES factory.defect_codes (defect_code),
  detected_at timestamptz NOT NULL,
  notes       text
);

CREATE INDEX IF NOT EXISTS defects_step_idx      ON factory.defects (step_id);
CREATE INDEX IF NOT EXISTS defects_code_time_idx ON factory.defects (defect_code, detected_at);
