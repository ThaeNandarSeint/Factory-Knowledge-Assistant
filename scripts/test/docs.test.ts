import { describe, expect, it } from 'vitest';
import { DEFECT_CODES, STATIONS } from '../lib/domain.js';
import { DEFECT_REPORTS } from '../lib/docs/defectReports.js';
import { SOPS } from '../lib/docs/sops.js';
import { WORK_INSTRUCTIONS } from '../lib/docs/workInstructions.js';
import { parseBlocks, parseInline } from '../lib/markdown.js';
import { toWinAnsi } from '../lib/pdf.js';

const ALL = [...SOPS, ...WORK_INSTRUCTIONS, ...DEFECT_REPORTS];

describe('markdown subset parser', () => {
  it('parses headings, paragraphs, lists and tables', () => {
    const blocks = parseBlocks(
      [
        '## 1. Purpose',
        'line one',
        'line two',
        '',
        '1. a',
        '2. b',
        '',
        '- x',
        '',
        '| A | B |',
        '|---|---|',
        '| 1 | 2 |',
      ].join('\n'),
    );
    expect(blocks).toEqual([
      { kind: 'heading', level: 2, text: '1. Purpose' },
      { kind: 'paragraph', text: 'line one line two' },
      { kind: 'list', ordered: true, items: ['a', 'b'] },
      { kind: 'list', ordered: false, items: ['x'] },
      { kind: 'table', header: ['A', 'B'], rows: [['1', '2']] },
    ]);
  });

  it('splits bold spans and keeps an unmatched marker literal', () => {
    expect(parseInline('a **b** c')).toEqual([
      { text: 'a ', bold: false },
      { text: 'b', bold: true },
      { text: ' c', bold: false },
    ]);
    expect(parseInline('x ** y')).toEqual([{ text: 'x ** y', bold: false }]);
  });

  it('maps non-WinAnsi characters to ASCII', () => {
    expect(toWinAnsi('TDECQ ≤ 3.4 dB, ER ≥ 3.5 dB, 25 ± 2 °C')).toBe(
      'TDECQ <= 3.4 dB, ER >= 3.5 dB, 25 ± 2 °C',
    );
  });
});

describe('synthetic corpus consistency', () => {
  it('has about 20 documents with unique ids', () => {
    expect(ALL.length).toBeGreaterThanOrEqual(18);
    expect(new Set(ALL.map((d) => d.id)).size).toBe(ALL.length);
  });

  it('only cites documents that exist', () => {
    const ids = new Set(ALL.map((d) => d.id));
    for (const d of ALL) {
      for (const ref of d.body.match(/\b(?:SOP|WI|DR)-[A-Z0-9]+-\d{3}\b/g) ?? []) {
        expect(ids, `${d.id} cites ${ref}`).toContain(ref);
      }
    }
  });

  it('only mentions defect codes that exist in the DB seed', () => {
    const codes = new Set(DEFECT_CODES.map((c) => c.code));
    for (const d of ALL) {
      for (const token of d.body.match(/\b[A-Z]{2,}(?:_[A-Z]+)+\b/g) ?? []) {
        expect(codes, `${d.id} mentions ${token}`).toContain(token);
      }
    }
  });

  it('only mentions station codes that exist', () => {
    const stations = new Set<string>(STATIONS.map((s) => s.code));
    for (const d of ALL) {
      for (const token of d.body.match(/\bST\d\b/g) ?? []) expect(stations).toContain(token);
    }
  });

  it('cites only defect reports dated on or before the citing document', () => {
    const byId = new Map(ALL.map((d) => [d.id, d]));
    for (const d of ALL) {
      for (const ref of d.body.match(/\bDR-\d{4}-\d{3}\b/g) ?? []) {
        expect(byId.get(ref)?.effective ?? '', `${d.id} cites later ${ref}`).toBe(
          [byId.get(ref)?.effective ?? '', d.effective].sort()[0],
        );
      }
    }
  });
});
