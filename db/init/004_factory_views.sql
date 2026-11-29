-- 004: curated views — the ONLY relations the text-to-SQL tool may read.
-- Views run with their owner's privileges (security_invoker = off), so assistant_ro
-- needs SELECT on the views only, never on base tables.
-- Days are bucketed in UTC.

-- First-pass yield per station per day:
-- units whose FIRST attempt at that station passed / units with a first attempt that day.
CREATE OR REPLACE VIEW factory.v_fpy_daily AS
SELECT
  (ts.started_at AT TIME ZONE 'UTC')::date                     AS day,
  s.station_code,
  s.name                                                       AS station_name,
  count(*)                                                     AS units_tested,
  count(*) FILTER (WHERE ts.result = 'pass')                   AS units_passed_first,
  round(count(*) FILTER (WHERE ts.result = 'pass')::numeric / NULLIF(count(*), 0), 4) AS fpy
FROM factory.trace_steps ts
JOIN factory.stations s ON s.station_id = ts.station_id
WHERE ts.attempt = 1
GROUP BY 1, s.station_code, s.name;

CREATE OR REPLACE VIEW factory.v_defects AS
SELECT
  d.defect_id,
  d.detected_at,
  (d.detected_at AT TIME ZONE 'UTC')::date AS day,
  s.station_code,
  s.name                                   AS station_name,
  d.defect_code,
  dc.description                           AS defect_description,
  dc.category                              AS defect_category,
  dc.severity,
  u.serial_no,
  pm.model_code,
  o.badge                                  AS operator_badge,
  o.shift,
  ts.attempt,
  d.notes
FROM factory.defects d
JOIN factory.defect_codes dc  ON dc.defect_code = d.defect_code
JOIN factory.trace_steps ts   ON ts.step_id = d.step_id
JOIN factory.stations s       ON s.station_id = ts.station_id
JOIN factory.units u          ON u.unit_id = ts.unit_id
JOIN factory.product_models pm ON pm.model_id = u.model_id
LEFT JOIN factory.operators o ON o.operator_id = ts.operator_id;

CREATE OR REPLACE VIEW factory.v_station_throughput AS
SELECT
  (ts.started_at AT TIME ZONE 'UTC')::date                         AS day,
  s.station_code,
  s.name                                                           AS station_name,
  count(DISTINCT ts.unit_id)                                       AS units_processed,
  count(*)                                                         AS total_steps,
  count(*) FILTER (WHERE ts.result = 'pass')                       AS pass_count,
  count(*) FILTER (WHERE ts.result = 'fail')                       AS fail_count,
  count(*) FILTER (WHERE ts.result = 'rework')                     AS rework_count,
  round(avg(extract(epoch FROM ts.ended_at - ts.started_at))::numeric, 1) AS avg_cycle_time_s
FROM factory.trace_steps ts
JOIN factory.stations s ON s.station_id = ts.station_id
GROUP BY 1, s.station_code, s.name;

CREATE OR REPLACE VIEW factory.v_unit_history AS
SELECT
  u.serial_no,
  pm.model_code,
  pm.family                                              AS model_family,
  t.tray_code,
  u.final_status,
  s.station_code,
  s.sequence_no                                          AS station_sequence,
  ts.attempt,
  ts.result,
  o.badge                                                AS operator_badge,
  ts.started_at,
  ts.ended_at,
  round(extract(epoch FROM ts.ended_at - ts.started_at)::numeric, 1) AS cycle_time_s,
  (SELECT string_agg(d.defect_code, ',' ORDER BY d.defect_code)
     FROM factory.defects d WHERE d.step_id = ts.step_id) AS defect_codes
FROM factory.trace_steps ts
JOIN factory.units u           ON u.unit_id = ts.unit_id
JOIN factory.product_models pm ON pm.model_id = u.model_id
JOIN factory.stations s        ON s.station_id = ts.station_id
LEFT JOIN factory.trays t      ON t.tray_id = u.tray_id
LEFT JOIN factory.operators o  ON o.operator_id = ts.operator_id;

COMMENT ON VIEW factory.v_fpy_daily          IS 'First-pass yield per station per UTC day.';
COMMENT ON VIEW factory.v_defects            IS 'One row per recorded defect with station, model, operator badge.';
COMMENT ON VIEW factory.v_station_throughput IS 'Per station per UTC day: units, pass/fail/rework counts, avg cycle time.';
COMMENT ON VIEW factory.v_unit_history       IS 'Full route history of each unit: one row per station attempt.';
