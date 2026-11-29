import { describe, expect, it } from 'vitest';
import { FakeEmbedder, lexicalTokens, toVectorLiteral } from '../src/ingestion/embed.js';
import { prunePrefix, toSourcePath } from '../src/ingestion/ingest.js';
import { buildFilterSql } from '../src/retrieval/filters.js';
import { bestSnippet, formatCitation } from '../src/retrieval/hybridSearch.js';
import { parseCliArgs } from '../src/retrieval/searchCli.js';

const cosine = (a: number[], b: number[]): number => a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);

describe('FakeEmbedder', () => {
  const e = new FakeEmbedder(256);

  it('is deterministic and unit length', () => {
    const v = e.embedOne('test jumper contamination');
    expect(e.embedOne('test jumper contamination')).toEqual(v);
    expect(Math.sqrt(v.reduce((s, x) => s + x * x, 0))).toBeCloseTo(1, 6);
  });

  it('scores word overlap above unrelated text', () => {
    const q = e.embedOne('fiber alignment rework');
    expect(cosine(q, e.embedOne('rework a failed fiber alignment'))).toBeGreaterThan(
      cosine(q, e.embedOne('label print quality on the carton')),
    );
  });

  it('returns a zero-safe vector for text with no tokens', () => {
    expect(e.embedOne('!!!').every((x) => x === 0)).toBe(true);
  });

  it('normalises tokens (case, stopwords, plurals)', () => {
    expect(lexicalTokens('The Jumpers and the CLASS')).toEqual(['jumper', 'class']);
  });

  it('formats pgvector literals', () => {
    expect(toVectorLiteral([0.5, -1])).toBe('[0.5,-1]');
  });
});

describe('buildFilterSql', () => {
  it('is empty without filters', () => {
    expect(buildFilterSql({}, 3)).toEqual({ sql: '', params: [] });
  });

  it('parameterises doc types and station, including general docs by default', () => {
    expect(buildFilterSql({ docTypes: ['sop'], stationCode: 'ST4' }, 3)).toEqual({
      sql: ' AND c.doc_type = ANY($3::text[]) AND (c.station_code = $4 OR c.station_code IS NULL)',
      params: [['sop'], 'ST4'],
    });
  });

  it('can exclude station-agnostic docs', () => {
    expect(buildFilterSql({ stationCode: 'ST4', includeGeneral: false }, 1).sql).toBe(
      ' AND c.station_code = $1',
    );
  });
});

describe('citations and snippets', () => {
  const base = {
    title: 'SOP-ST4-001 Optical Specification Test',
    section_heading: '8. Troubleshooting',
  };

  it('cites PDF pages', () => {
    expect(
      formatCitation({ ...base, mime_type: 'application/pdf', page_start: 2, page_end: 2 }),
    ).toBe('[SOP-ST4-001 Optical Specification Test, p. 2]');
    expect(
      formatCitation({ ...base, mime_type: 'application/pdf', page_start: 1, page_end: 2 }),
    ).toBe('[SOP-ST4-001 Optical Specification Test, pp. 1–2]');
  });

  it('cites Markdown sections (deepest heading)', () => {
    expect(
      formatCitation({
        title: 'WI-ST3-002 Fiber Alignment Rework',
        mime_type: 'text/markdown',
        page_start: 1,
        page_end: 1,
        section_heading: 'Steps > If the rework attempt fails',
      }),
    ).toBe('[WI-ST3-002 Fiber Alignment Rework, § If the rework attempt fails]');
  });

  it('picks the lines that best match the query', () => {
    const content =
      'Purpose\nUnrelated text here\nReplace the test jumper after 500 matings\nLast line';
    expect(bestSnippet(content, 'when to replace test jumper')).toBe(
      'Replace the test jumper after 500 matings Last line',
    );
    expect(bestSnippet('x'.repeat(400), 'q', 50)).toHaveLength(50);
  });
});

describe('ingest paths', () => {
  it('stores paths relative to DOCS_DIR, absolute outside it', () => {
    expect(toSourcePath('/repo/data/docs/sops/a.pdf', '/repo/data/docs')).toBe('sops/a.pdf');
    expect(toSourcePath('/elsewhere/a.pdf', '/repo/data/docs')).toBe('/elsewhere/a.pdf');
  });

  it('scopes --prune to the ingested root', () => {
    expect(prunePrefix('/repo/data/docs', '/repo/data/docs')).toBe('');
    expect(prunePrefix('/repo/data/docs/sops', '/repo/data/docs')).toBe('sops/');
    expect(prunePrefix('/repo/data/docs/sops/a.pdf', '/repo/data/docs')).toBe('sops/a.pdf');
  });
});

describe('search CLI args', () => {
  it('parses query and filters', () => {
    expect(
      parseCliArgs(['spec', 'fail', '--station', 'st4', '--type', 'sop,defect_report', '--k', '3']),
    ).toEqual({
      query: 'spec fail',
      k: 3,
      full: false,
      filters: { stationCode: 'ST4', docTypes: ['sop', 'defect_report'] },
    });
  });

  it('rejects unknown doc types and empty queries', () => {
    expect(() => parseCliArgs(['q', '--type', 'memo'])).toThrow(/unknown doc type/);
    expect(() => parseCliArgs(['--k', '3'])).toThrow(/usage/);
  });
});
