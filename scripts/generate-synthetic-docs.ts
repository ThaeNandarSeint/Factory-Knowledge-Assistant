/**
 * Generates the synthetic document corpus into data/docs/:
 *   - SOPs and defect reports  → multi-page PDFs (page-level citations)
 *   - work instructions        → Markdown with front matter
 *   - manifest.json            → title / doc_type / station per file, read by ingestion
 *
 *   pnpm gen:docs
 *
 * Station names and defect codes come from lib/domain.ts, the same source as the DB seed.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { REPO_ROOT } from './lib/env.js';
import { DEFECT_REPORTS } from './lib/docs/defectReports.js';
import { SOPS } from './lib/docs/sops.js';
import { fullTitle, st, type DocSpec, type DocType } from './lib/docs/types.js';
import { WORK_INSTRUCTIONS } from './lib/docs/workInstructions.js';
import { renderPdf } from './lib/pdf.js';

const DOCS_DIR = join(REPO_ROOT, 'data', 'docs');

const FOLDER: Record<DocType, string> = {
  sop: 'sops',
  work_instruction: 'work-instructions',
  defect_report: 'defect-reports',
};

export interface ManifestEntry {
  path: string;
  title: string;
  doc_type: DocType;
  station_code: string | null;
  revision: string;
  effective: string;
  owner: string;
}

const appliesTo = (d: DocSpec): string => (d.station ? st(d.station) : 'All stations');

const keywords = (d: DocSpec): string[] =>
  [
    d.docType,
    d.station ?? 'all-stations',
    ...new Set(d.body.match(/\b[A-Z]{2,}(?:_[A-Z]+)+\b/g) ?? []),
  ].slice(0, 12);

function markdownDocument(d: DocSpec): string {
  const frontMatter = [
    '---',
    `title: ${JSON.stringify(fullTitle(d))}`,
    `doc_type: ${d.docType}`,
    `station: ${d.station ?? 'null'}`,
    `revision: ${JSON.stringify(d.revision)}`,
    `effective: ${d.effective}`,
    `owner: ${JSON.stringify(d.owner)}`,
    '---',
  ].join('\n');
  const header = [
    `# ${fullTitle(d)}`,
    '',
    '| Field | Value |',
    '|---|---|',
    `| Revision | ${d.revision} |`,
    `| Effective | ${d.effective} |`,
    `| Owner | ${d.owner} |`,
    `| Applies to | ${appliesTo(d)} |`,
    '',
    '> SYNTHETIC DOCUMENT - generated for a software demo. Not a real procedure.',
  ].join('\n');
  return `${frontMatter}\n\n${header}\n${d.body.trimEnd()}\n`;
}

async function writeDoc(d: DocSpec): Promise<{ entry: ManifestEntry; pages: number | null }> {
  const rel = `${FOLDER[d.docType]}/${d.id}.${d.format}`;
  const abs = join(DOCS_DIR, rel);
  await mkdir(dirname(abs), { recursive: true });

  let pages: number | null = null;
  if (d.format === 'pdf') {
    pages = await renderPdf(
      d.body,
      {
        id: d.id,
        name: d.name,
        revision: d.revision,
        effective: d.effective,
        owner: d.owner,
        appliesTo: appliesTo(d),
        keywords: keywords(d),
      },
      abs,
    );
  } else {
    await writeFile(abs, markdownDocument(d), 'utf8');
  }

  return {
    pages,
    entry: {
      path: rel,
      title: fullTitle(d),
      doc_type: d.docType,
      station_code: d.station,
      revision: d.revision,
      effective: d.effective,
      owner: d.owner,
    },
  };
}

async function main(): Promise<void> {
  const all = [...SOPS, ...WORK_INSTRUCTIONS, ...DEFECT_REPORTS];
  const ids = new Set(all.map((d) => d.id));
  if (ids.size !== all.length) throw new Error('duplicate document id');

  const results = [];
  for (const d of all) results.push(await writeDoc(d));

  const manifest = results.map((r) => r.entry);
  await writeFile(
    join(DOCS_DIR, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );

  console.table(
    results.map((r) => ({
      file: r.entry.path,
      station: r.entry.station_code ?? '-',
      pages: r.pages ?? 'md',
    })),
  );
  console.log(`wrote ${results.length} documents + manifest.json to ${DOCS_DIR}`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
