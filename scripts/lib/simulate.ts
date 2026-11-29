import {
  MAX_ATTEMPTS,
  PRODUCT_MODELS,
  STATIONS,
  TRAY_CAPACITY,
  TRAY_COUNT,
  buildOperators,
  defectsForStation,
  shiftForHour,
  type DefectCode,
  type Operator,
  type ProductModel,
  type Shift,
  type Station,
} from './domain.js';
import { createRng, type Rng } from './prng.js';

export type StepResult = 'pass' | 'fail' | 'rework';
export type FinalStatus = 'in_progress' | 'shipped' | 'scrapped';

export interface SimUnit {
  unitId: number;
  serialNo: string;
  modelId: number;
  trayId: number;
  startedAt: Date;
  completedAt: Date | null;
  finalStatus: FinalStatus;
}

export interface SimStep {
  stepId: number;
  unitId: number;
  stationId: number;
  operatorId: number;
  attempt: number;
  result: StepResult;
  startedAt: Date;
  endedAt: Date;
}

export interface SimDefect {
  defectId: number;
  stepId: number;
  defectCode: string;
  detectedAt: Date;
  notes: string | null;
}

export interface SimulationOptions {
  seed: number;
  /** Data ends at this instant; nothing starts after it and late units stay in_progress. */
  end: Date;
  days: number;
}

export interface Simulation {
  operators: Operator[];
  units: SimUnit[];
  steps: SimStep[];
  defects: SimDefect[];
}

const DAY_MS = 86_400_000;
const MIN_MS = 60_000;

/** Context the failure model looks at for one station attempt. */
interface StepContext {
  station: Station;
  model: ProductModel;
  shift: Shift;
  operator: Operator;
  attempt: number;
  daysAgo: number;
}

interface FailureProfile {
  pNotPass: number;
  /** Relative weights per defect code; codes not listed get weight 1. */
  weights: Record<string, number>;
}

/**
 * Baseline rates plus the deliberate patterns the demo questions rely on:
 *  1. ST4 SPEC_FAIL spike in the last 7 days, worst on 400G-DR4 / 800G-DR8.
 *  2. ST3 FIBER_MISALIGN elevated on night shift C.
 *  3. ST3 new hire OP-2307 (shift B) with ~2.5x rework rate.
 *  4. ST2 VOID_DIE_ATTACH excursion 21–22 days ago (epoxy lot EPX-2291).
 */
export function failureProfile(ctx: StepContext): FailureProfile {
  const { station, model, shift, operator, attempt, daysAgo } = ctx;
  let p = station.baseFailRate;
  let weights: Record<string, number> = {};

  switch (station.code) {
    case 'ST2':
      weights = { VOID_DIE_ATTACH: 2, DIE_TILT: 2, EPOXY_BLEED: 1 };
      if (daysAgo >= 21 && daysAgo < 23) {
        p = 0.16;
        weights = { VOID_DIE_ATTACH: 12, DIE_TILT: 1, EPOXY_BLEED: 1 };
      }
      break;
    case 'ST3':
      weights = { FIBER_MISALIGN: 6, LOW_COUPLING: 3, FIBER_DAMAGE: 0.4 };
      if (shift === 'C') p *= 1.8;
      if (operator.hiredOn !== undefined) p *= 2.5;
      break;
    case 'ST4':
      weights = { SPEC_FAIL: 4, TX_POWER_LOW: 3, ER_LOW: 3 };
      if (daysAgo < 7) {
        p = 0.13;
        if (model.code === 'TRX-400G-DR4' || model.code === 'TRX-800G-DR8') p *= 1.5;
        weights = { SPEC_FAIL: 16, TX_POWER_LOW: 2, ER_LOW: 2 };
      }
      break;
    case 'ST5':
      weights = { BURNIN_DRIFT: 5, LASER_DEGRADATION: 1 };
      break;
    default:
      break;
  }

  // Re-attempts after rework succeed more often.
  if (attempt > 1) p *= 0.5;
  return { pNotPass: Math.min(p, 0.6), weights };
}

const SPEC_FAIL_NOTES = [
  (rng: Rng) =>
    `TDECQ ${(3.5 + rng.next() * 0.6).toFixed(2)} dB on lane ${rng.int(0, 3)} (limit 3.40 dB)`,
  (rng: Rng) => `Rx sensitivity OMA ${(-4.3 + rng.next() * 0.6).toFixed(2)} dBm (limit -4.40 dBm)`,
  () => 'TDECQ marginal on all lanes, retest gave same result',
];

function defectNote(defect: DefectCode, ctx: StepContext, rng: Rng): string | null {
  if (defect.code === 'SPEC_FAIL') {
    // During the spike most failures come off fixture TF-04B (hint for root-cause drill-down).
    const fixture =
      ctx.daysAgo < 7 ? (rng.chance(0.85) ? 'TF-04B' : 'TF-04A') : rng.pick(['TF-04A', 'TF-04B']);
    return `${rng.pick(SPEC_FAIL_NOTES)(rng)}; fixture ${fixture}`;
  }
  if (defect.code === 'VOID_DIE_ATTACH' && ctx.daysAgo >= 21 && ctx.daysAgo < 23) {
    return `X-ray void area ${rng.int(12, 25)} %; epoxy lot EPX-2291`;
  }
  if (defect.code === 'FIBER_MISALIGN') {
    return rng.chance(0.3) ? `Peak coupling ${rng.int(55, 69)} % before cure` : null;
  }
  return rng.chance(0.15) ? 'See MES comment' : null;
}

function unitsForDay(date: Date, rng: Rng): number {
  const dow = date.getUTCDay();
  if (dow === 0) return rng.int(30, 45); // Sunday: skeleton crew
  if (dow === 6) return rng.int(55, 70);
  return rng.int(110, 135);
}

/** Start hour weighted towards day shift. */
function startOffsetMs(rng: Rng): number {
  const shift = rng.weighted(['A', 'B', 'C'] as const, (s) =>
    s === 'A' ? 45 : s === 'B' ? 35 : 20,
  );
  const shiftStartHour = shift === 'A' ? 6 : shift === 'B' ? 14 : 22;
  return (shiftStartHour * 60 + rng.int(0, 7 * 60 + 30)) * MIN_MS;
}

function serialFor(date: Date, seq: number): string {
  const y = String(date.getUTCFullYear() % 100).padStart(2, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `TX${y}${m}${d}${String(seq).padStart(4, '0')}`;
}

function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export function simulate({ seed, end, days }: SimulationOptions): Simulation {
  const rng = createRng(seed);
  const endMs = end.getTime();
  const firstDay = startOfUtcDay(new Date(endMs - (days - 1) * DAY_MS));
  const newHireIso = new Date(endMs - 25 * DAY_MS).toISOString().slice(0, 10);
  const operators = buildOperators(newHireIso);
  const newHire = operators.find((o) => o.hiredOn !== undefined);

  const units: SimUnit[] = [];
  const steps: SimStep[] = [];
  const defects: SimDefect[] = [];

  const pickOperator = (station: Station, shift: Shift, at: number): Operator => {
    if (newHire && station.code === newHire.station && shift === newHire.shift) {
      const hiredAt = Date.parse(`${newHire.hiredOn}T00:00:00Z`);
      if (at >= hiredAt && rng.chance(0.5)) return newHire;
    }
    const primary = operators.find(
      (o) => o.station === station.code && o.shift === shift && !o.hiredOn,
    );
    if (!primary) throw new Error(`no operator for ${station.code}/${shift}`);
    return primary;
  };

  for (let d = 0; d < days; d += 1) {
    const day = new Date(firstDay.getTime() + d * DAY_MS);
    const count = unitsForDay(day, rng);
    for (let seq = 1; seq <= count; seq += 1) {
      const startMs = day.getTime() + startOffsetMs(rng);
      if (startMs >= endMs) continue;
      const model = rng.weighted(PRODUCT_MODELS, (m) => m.mix);
      const unit: SimUnit = {
        unitId: units.length + 1,
        serialNo: serialFor(day, seq),
        modelId: model.id,
        trayId: (Math.floor(units.length / TRAY_CAPACITY) % TRAY_COUNT) + 1,
        startedAt: new Date(startMs),
        completedAt: null,
        finalStatus: 'in_progress',
      };
      units.push(unit);
      routeUnit(unit, model, startMs);
    }
  }

  function routeUnit(unit: SimUnit, model: ProductModel, startMs: number): void {
    let t = startMs;
    for (const [si, station] of STATIONS.entries()) {
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
        const gapMin = attempt > 1 ? rng.int(15, 90) : si === 0 ? 0 : rng.int(2, 40);
        const stepStart = t + gapMin * MIN_MS;
        const cycleS =
          Math.max(30, rng.normal(station.cycleMeanS, station.cycleSdS)) * (attempt > 1 ? 1.3 : 1);
        const stepEnd = stepStart + Math.round(cycleS * 1000);
        if (stepEnd > endMs) return; // still on the line at the end of the data window

        const shift = shiftForHour(new Date(stepStart).getUTCHours());
        const operator = pickOperator(station, shift, stepStart);
        const ctx: StepContext = {
          station,
          model,
          shift,
          operator,
          attempt,
          daysAgo: (endMs - stepStart) / DAY_MS,
        };
        const profile = failureProfile(ctx);
        const step: SimStep = {
          stepId: steps.length + 1,
          unitId: unit.unitId,
          stationId: station.id,
          operatorId: operator.id,
          attempt,
          result: 'pass',
          startedAt: new Date(stepStart),
          endedAt: new Date(stepEnd),
        };
        steps.push(step);
        t = stepEnd;

        if (!rng.chance(profile.pNotPass)) break; // passed → next station

        const defect = rng.weighted(
          defectsForStation(station.code),
          (dc) => profile.weights[dc.code] ?? 1,
        );
        defects.push({
          defectId: defects.length + 1,
          stepId: step.stepId,
          defectCode: defect.code,
          detectedAt: new Date(stepEnd),
          notes: defectNote(defect, ctx, rng),
        });
        const scrap = defect.severity === 'critical' || attempt === MAX_ATTEMPTS;
        step.result = scrap ? 'fail' : 'rework';
        if (scrap) {
          unit.finalStatus = 'scrapped';
          unit.completedAt = new Date(stepEnd);
          return;
        }
      }
    }
    unit.finalStatus = 'shipped';
    unit.completedAt = new Date(t);
  }

  return { operators, units, steps, defects };
}
