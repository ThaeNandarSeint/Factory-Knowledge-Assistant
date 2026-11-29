import { DEFECT_CODES, stationByCode, type StationCode } from '../domain.js';

export type DocType = 'sop' | 'work_instruction' | 'defect_report';

export interface DocSpec {
  /** Controlled document number, e.g. SOP-ST3-001. Also the file name. */
  id: string;
  /** Human title without the id; the full citation title is `${id} ${name}`. */
  name: string;
  docType: DocType;
  station: StationCode | null;
  revision: string;
  effective: string;
  owner: string;
  /** Rendered to PDF (page-cited) or kept as Markdown (section-cited). */
  format: 'pdf' | 'md';
  /** Markdown body (subset: #/##/### headings, paragraphs, -/1. lists, | tables |, **bold**). */
  body: string;
}

export const fullTitle = (d: DocSpec): string => `${d.id} ${d.name}`;

/** "ST3 Fiber Alignment" — keeps station naming identical to the DB. */
export const st = (code: StationCode): string => `${code} ${stationByCode(code).name}`;

/** "SPEC_FAIL (TDECQ or Rx sensitivity outside model limits)". */
export const dc = (code: string): string => {
  const d = DEFECT_CODES.find((x) => x.code === code);
  if (!d) throw new Error(`unknown defect code ${code}`);
  return `**${d.code}** (${d.description.toLowerCase()})`;
};
