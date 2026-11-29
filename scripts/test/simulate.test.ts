import { describe, expect, it } from 'vitest';
import { DEFECT_CODES, MAX_ATTEMPTS, STATIONS } from '../lib/domain.js';
import { createRng } from '../lib/prng.js';
import { simulate, type Simulation } from '../lib/simulate.js';

const END = new Date('2026-11-28T12:00:00Z');
const DAY_MS = 86_400_000;
const sim: Simulation = simulate({ seed: 42, end: END, days: 60 });

const stationId = (code: string): number => {
  const s = STATIONS.find((x) => x.code === code);
  if (!s) throw new Error(code);
  return s.id;
};

/** First-attempt failure rate at a station for steps matching `filter`. */
function firstAttemptFailRate(
  code: string,
  filter: (startedAt: Date, operatorId: number) => boolean,
): number {
  const first = sim.steps.filter(
    (s) => s.stationId === stationId(code) && s.attempt === 1 && filter(s.startedAt, s.operatorId),
  );
  return first.filter((s) => s.result !== 'pass').length / first.length;
}

describe('prng', () => {
  it('is deterministic per seed', () => {
    const a = createRng(1);
    const b = createRng(1);
    expect([a.next(), a.next(), a.next()]).toEqual([b.next(), b.next(), b.next()]);
    expect(createRng(2).next()).not.toBe(createRng(1).next());
  });
});

describe('simulate', () => {
  it('is reproducible for the same seed and end date', () => {
    const again = simulate({ seed: 42, end: END, days: 60 });
    expect(again.units.length).toBe(sim.units.length);
    expect(again.defects.slice(0, 50)).toEqual(sim.defects.slice(0, 50));
  });

  it('produces a plausible volume', () => {
    expect(sim.units.length).toBeGreaterThan(5_000);
    expect(sim.units.length).toBeLessThan(7_500);
  });

  it('never records anything after the end instant', () => {
    expect(sim.steps.every((s) => s.endedAt.getTime() <= END.getTime())).toBe(true);
    expect(sim.units.some((u) => u.finalStatus === 'in_progress')).toBe(true);
  });

  it('keeps trace semantics consistent', () => {
    const codes = new Set(DEFECT_CODES.map((d) => d.code));
    const defectSteps = new Set(sim.defects.map((d) => d.stepId));
    for (const step of sim.steps) {
      expect(step.attempt).toBeLessThanOrEqual(MAX_ATTEMPTS);
      // Every non-pass step has exactly the defect that caused it; passes have none.
      expect(defectSteps.has(step.stepId)).toBe(step.result !== 'pass');
    }
    expect(sim.defects.every((d) => codes.has(d.defectCode))).toBe(true);
  });

  it('defects are only raised by their owning station', () => {
    const stepById = new Map(sim.steps.map((s) => [s.stepId, s]));
    for (const d of sim.defects) {
      const owner = DEFECT_CODES.find((c) => c.code === d.defectCode)?.station;
      expect(stepById.get(d.stepId)?.stationId).toBe(stationId(owner ?? ''));
    }
  });

  it('has the ST4 SPEC_FAIL spike in the last 7 days', () => {
    const cutoff = END.getTime() - 7 * DAY_MS;
    const recent = firstAttemptFailRate('ST4', (t) => t.getTime() >= cutoff);
    const before = firstAttemptFailRate('ST4', (t) => t.getTime() < cutoff);
    expect(recent).toBeGreaterThan(before * 2.5);
  });

  it('has elevated ST3 failures on night shift C', () => {
    const night = firstAttemptFailRate('ST3', (t) => t.getUTCHours() >= 22 || t.getUTCHours() < 6);
    const day = firstAttemptFailRate('ST3', (t) => t.getUTCHours() >= 6 && t.getUTCHours() < 14);
    expect(night).toBeGreaterThan(day * 1.3);
  });

  it('has a higher ST3 rework rate for new hire OP-2307', () => {
    const hire = sim.operators.find((o) => o.badge === 'OP-2307');
    const peer = sim.operators.find((o) => o.station === 'ST3' && o.shift === 'B' && !o.hiredOn);
    if (!hire || !peer) throw new Error('operators missing');
    const hireRate = firstAttemptFailRate('ST3', (_, op) => op === hire.id);
    const peerRate = firstAttemptFailRate('ST3', (_, op) => op === peer.id);
    expect(hireRate).toBeGreaterThan(peerRate * 1.5);
  });
});
