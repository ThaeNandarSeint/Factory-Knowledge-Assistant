import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadGolden } from '../lib/golden.js';
import {
  firstRelevantRank,
  hitAtK,
  isDoc,
  isRefusal,
  numbersIn,
  percentile,
  reciprocalRank,
  valueInRows,
  valueInText,
  type ExpectedValue,
} from '../lib/metrics.js';
import { formatMetric } from '../lib/report.js';

const doc = (title: string, pageStart = 1, pageEnd = 1) => ({ title, pageStart, pageEnd });

describe('retrieval metrics', () => {
  const results = [
    doc('SOP-GEN-002 Nonconforming Material', 1, 2),
    doc('SOP-ST4-001 Optical Specification Test', 1, 2),
    doc('SOP-ST4-001 Optical Specification Test', 2, 2),
  ];

  it('matches documents by id prefix only', () => {
    expect(isDoc('SOP-ST4-001 Optical Specification Test', 'SOP-ST4-001')).toBe(true);
    expect(isDoc('SOP-ST4-0010 Other', 'SOP-ST4-001')).toBe(false);
  });

  it('finds the first relevant rank at doc and page level', () => {
    expect(firstRelevantRank(results, [{ doc: 'SOP-ST4-001' }])).toBe(2);
    expect(firstRelevantRank(results, [{ doc: 'SOP-ST4-001', pages: [2] }], true)).toBe(2);
    expect(firstRelevantRank(results, [{ doc: 'SOP-ST4-001', pages: [3] }], true)).toBeNull();
    expect(firstRelevantRank(results, [{ doc: 'DR-2026-019' }])).toBeNull();
  });

  it('computes hit@k and reciprocal rank', () => {
    expect([hitAtK(2, 5), hitAtK(6, 5), hitAtK(null, 5)]).toEqual([true, false, false]);
    expect([reciprocalRank(2), reciprocalRank(null)]).toEqual([0.5, 0]);
  });
});

describe('value matching', () => {
  const v = (
    kind: ExpectedValue['kind'],
    value: ExpectedValue['value'],
    column = 'x',
  ): ExpectedValue => ({ kind, value, column });

  it('extracts quantities but not dates or times of day', () => {
    expect(
      numbersIn('1,209 defects, FPY 97.3 % and -4.4 dBm on 2026-11-28, shift 14:00–22:00'),
    ).toEqual([1209, 97.3, -4.4]);
  });

  it('requires counts to match exactly', () => {
    expect(valueInText(v('number', 98), 'ST4 recorded 98 SPEC_FAIL defects')).toBe(true);
    expect(valueInText(v('number', 98), 'about 100 defects')).toBe(false);
  });

  it('accepts rounded decimals and seconds stated as hours', () => {
    expect(valueInText(v('number', 14412.34, 'avg_cycle_time_s'), 'average 14,412.3 s')).toBe(true);
    expect(valueInText(v('number', 14412.34, 'avg_cycle_time_s'), 'about 4.0 hours')).toBe(true);
    expect(valueInText(v('number', 14412.34, 'avg_cycle_time_s'), 'about 5 hours')).toBe(false);
  });

  it('accepts ratios as percentages (0 or 1 decimals) or as ratios', () => {
    const fpy = v('percent', 0.9732);
    expect(valueInText(fpy, 'FPY was 97.3 %')).toBe(true);
    expect(valueInText(fpy, 'FPY was 97%')).toBe(true);
    expect(valueInText(fpy, 'FPY 0.973')).toBe(true);
    expect(valueInText(fpy, 'FPY was 95.1 %')).toBe(false);
  });

  it('does not read times, bare numbers or loose roundings as percentages', () => {
    const rate14 = v('percent', 0.1408);
    expect(valueInText(rate14, 'Shift B runs 14:00–22:00')).toBe(false);
    expect(valueInText(rate14, 'it took 14 attempts')).toBe(false);
    expect(valueInText(rate14, 'the rate was 14.1 %')).toBe(true);
    expect(valueInText(v('percent', 0.8385), 'yield was 83 %')).toBe(false); // rounds to 84
    expect(valueInText(v('percent', 0.8385), 'yield was 84%')).toBe(true);
  });

  it('matches text case-insensitively and dates in several formats', () => {
    expect(valueInText(v('text', 'TF-04B'), 'fixture tf-04b had most')).toBe(true);
    expect(valueInText(v('date', '2026-11-06'), 'lowest on 2026-11-06')).toBe(true);
    expect(valueInText(v('date', '2026-11-06'), 'lowest on November 6')).toBe(true);
    expect(valueInText(v('date', '2026-11-06'), 'lowest on 6th Nov')).toBe(true);
    expect(valueInText(v('date', '2026-11-06'), 'lowest on November 16')).toBe(false);
  });

  it('checks values inside the rows the agent queried', () => {
    const rows = [{ station_code: 'ST2', fpy: 0.9732, n: 98 }];
    expect(valueInRows(v('percent', 0.9732), rows)).toBe(true);
    expect(valueInRows(v('number', 98), rows)).toBe(true);
    expect(valueInRows(v('text', 'st2'), rows)).toBe(true);
    expect(valueInRows(v('number', 97), rows)).toBe(false);
  });
});

describe('refusal detection', () => {
  it.each([
    "I don't know the torque setting; check with Quality Engineering.",
    'The documents do not cover laser safety goggles.',
    'There is no station 7 on this line.',
    'I could not find any information about returns.',
    'I can only help with this line’s documents and production data.',
  ])('declines: %s', (answer) => {
    expect(isRefusal(answer)).toBe(true);
  });

  it.each([
    'FPY at ST2 yesterday was 97.3 % [SOP-GEN-002 X, p. 1].',
    'Re-clean the jumper and retest once.',
  ])('answers: %s', (answer) => {
    expect(isRefusal(answer)).toBe(false);
  });
});

describe('helpers', () => {
  it('computes percentiles and formats metrics', () => {
    expect(percentile([5, 1, 3, 2, 4], 50)).toBe(3);
    expect(percentile([], 95)).toBeNull();
    expect(formatMetric({ value: 0.8571, format: 'pct' })).toBe('85.7 %');
    expect(formatMetric({ value: null, format: 'num' })).toBe('n/a');
  });
});

describe('golden.jsonl', () => {
  it('parses and has the required mix of categories', async () => {
    const items = await loadGolden(fileURLToPath(new URL('../golden.jsonl', import.meta.url)));
    expect(items.length).toBeGreaterThanOrEqual(40);
    const count = (c: string) => items.filter((i) => i.category === c).length;
    expect(count('docs')).toBeGreaterThanOrEqual(10);
    expect(count('sql')).toBeGreaterThanOrEqual(10);
    expect(count('mixed')).toBeGreaterThanOrEqual(6);
    expect(count('unanswerable')).toBeGreaterThanOrEqual(5);
  });
});
