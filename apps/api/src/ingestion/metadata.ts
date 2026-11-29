import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { z } from 'zod';
import { DOC_TYPES, type DocType, type DocumentMetadata } from './types.js';

const manifestSchema = z.array(
  z.object({
    path: z.string().min(1),
    title: z.string().min(1),
    doc_type: z.enum(DOC_TYPES),
    station_code: z.string().nullable(),
  }),
);

export type Manifest = Map<string, DocumentMetadata>;

/** Reads `<root>/manifest.json` if present. Keys are paths relative to the docs root. */
export async function loadManifest(path: string): Promise<Manifest> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch {
    return new Map();
  }
  const entries = manifestSchema.parse(JSON.parse(raw));
  return new Map(
    entries.map((e) => [
      e.path,
      { title: e.title, docType: e.doc_type, stationCode: e.station_code },
    ]),
  );
}

const FOLDER_TYPES: Record<string, DocType> = {
  sops: 'sop',
  sop: 'sop',
  'work-instructions': 'work_instruction',
  work_instructions: 'work_instruction',
  'defect-reports': 'defect_report',
  defect_reports: 'defect_report',
  manuals: 'manual',
};

const isDocType = (v: string | undefined): v is DocType => DOC_TYPES.some((t) => t === v);

export function docTypeFromPath(relPath: string): DocType | undefined {
  for (const part of relPath.split('/').slice(0, -1).reverse()) {
    const t = FOLDER_TYPES[part.toLowerCase()];
    if (t) return t;
  }
  return undefined;
}

const STATION = /\bST[1-9]\b/;

/**
 * Precedence: manifest entry → metadata embedded in the file → folder / file name.
 * Unknown types default to 'manual' (the generic public-document bucket).
 */
export function resolveMetadata(
  relPath: string,
  manifest: Manifest,
  embedded: Record<string, string>,
): DocumentMetadata {
  const fromManifest = manifest.get(relPath);
  if (fromManifest) return fromManifest;

  const fileStem = basename(relPath, extname(relPath));
  const title = embedded['title']?.trim() || fileStem.replace(/[-_]+/g, ' ');
  const embeddedType = embedded['doc_type'];
  const docType = isDocType(embeddedType) ? embeddedType : (docTypeFromPath(relPath) ?? 'manual');

  const explicitStation = embedded['station'] ?? embedded['station_code'];
  const stationCode =
    explicitStation !== undefined
      ? explicitStation || null
      : (STATION.exec(`${fileStem} ${title} ${embedded['subject'] ?? ''}`)?.[0] ?? null);

  return { title, docType, stationCode };
}
