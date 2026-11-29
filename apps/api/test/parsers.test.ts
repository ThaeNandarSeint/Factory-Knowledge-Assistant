import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { docTypeFromPath, resolveMetadata } from '../src/ingestion/metadata.js';
import { parseFrontMatter, parseMarkdown } from '../src/ingestion/parsers/markdown.js';
import { detectHeadings, parsePdf, stripRunningLines } from '../src/ingestion/parsers/pdf.js';

const docsDir = fileURLToPath(new URL('../../../data/docs/', import.meta.url));

describe('stripRunningLines', () => {
  it('removes repeated headers/footers and page numbers but keeps body text', () => {
    const pages = [
      ['Intro text', 'SOP-X Rev A Title', 'Footer Page 1 of 2'],
      ['More text', 'SOP-X Rev A Title', 'Footer Page 2 of 2'],
    ];
    expect(stripRunningLines(pages)).toEqual([['Intro text'], ['More text']]);
  });

  it('does not treat a single-page document line as repeated', () => {
    expect(stripRunningLines([['Only page', 'Contact: QE']])).toEqual([
      ['Only page', 'Contact: QE'],
    ]);
  });
});

describe('detectHeadings', () => {
  const run = (texts: string[]) =>
    detectHeadings(texts.map((text) => ({ text, page: 1 }))).map((s) => s.headingLevel ?? 0);

  it('accepts sequential sections and their subsections', () => {
    expect(
      run([
        '1. Purpose',
        'body',
        '2. Scope',
        '2.1 Details',
        '3. SPEC_FAIL troubleshooting: what to check',
      ]),
    ).toEqual([2, 0, 2, 3, 2]);
  });

  it('rejects numbered list items that look like headings', () => {
    expect(
      run([
        '1. Purpose',
        '1. Clean the end-face per SOP-GEN-003.', // list, restarts at 1
        '2. Golden unit check. Confirm it passed', // has a sentence break
        '2. Procedure',
        '7. Out of sequence',
      ]),
    ).toEqual([2, 0, 0, 2, 0]);
  });
});

describe('parsePdf (generated corpus)', () => {
  it('keeps page numbers, strips the running footer and finds section headings', async () => {
    const bytes = new Uint8Array(await readFile(`${docsDir}sops/SOP-ST4-001.pdf`));
    const doc = await parsePdf(bytes);

    expect(doc.pageCount).toBe(2);
    expect(doc.embedded['title']).toBe('SOP-ST4-001 Optical Specification Test');
    expect(doc.segments.some((s) => /Page \d of \d/.test(s.text))).toBe(false);

    const troubleshooting = doc.segments.find((s) =>
      s.text.startsWith('8. SPEC_FAIL troubleshooting'),
    );
    expect(troubleshooting).toMatchObject({ headingLevel: 2, page: 2 });
    const headings = doc.segments
      .filter((s) => s.headingLevel === 2)
      .map((s) => s.text.split('.')[0]);
    expect(headings).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
  });
});

describe('parseMarkdown', () => {
  it('reads front matter (JSON-quoted and null values)', () => {
    const { data, body } = parseFrontMatter('---\ntitle: "A: B"\nstation: null\n---\n# Hi\n');
    expect(data).toEqual({ title: 'A: B', station: '' });
    expect(body).toBe('# Hi\n');
  });

  it('emits headings with levels, drops table separators and bold markers', () => {
    const doc = parseMarkdown(
      '# Title\n\n## Steps\n1. **Do** it\n\n| A | B |\n|---|---|\n| 1 | 2 |\n',
    );
    expect(doc.pageCount).toBeNull();
    expect(doc.segments).toEqual([
      { text: 'Title', page: 1, headingLevel: 1 },
      { text: 'Steps', page: 1, headingLevel: 2 },
      { text: '1. Do it', page: 1 },
      { text: '| A | B |', page: 1 },
      { text: '| 1 | 2 |', page: 1 },
    ]);
  });
});

describe('resolveMetadata', () => {
  const manifest = new Map([
    [
      'sops/SOP-ST4-001.pdf',
      { title: 'From manifest', docType: 'sop' as const, stationCode: 'ST4' },
    ],
  ]);

  it('prefers the manifest', () => {
    expect(resolveMetadata('sops/SOP-ST4-001.pdf', manifest, { title: 'Embedded' }).title).toBe(
      'From manifest',
    );
  });

  it('falls back to embedded metadata, then folder and file name', () => {
    expect(
      resolveMetadata('work-instructions/x.md', new Map(), {
        title: 'X',
        doc_type: 'work_instruction',
        station: '',
      }),
    ).toEqual({ title: 'X', docType: 'work_instruction', stationCode: null });
    expect(resolveMetadata('defect-reports/DR-ST5-rack_issue.pdf', new Map(), {})).toEqual({
      title: 'DR ST5 rack issue',
      docType: 'defect_report',
      stationCode: 'ST5',
    });
    expect(resolveMetadata('random/vendor-manual.pdf', new Map(), {}).docType).toBe('manual');
  });

  it('maps folder names to doc types', () => {
    expect(docTypeFromPath('manuals/laser/driver.pdf')).toBe('manual');
    expect(docTypeFromPath('top.pdf')).toBeUndefined();
  });
});
