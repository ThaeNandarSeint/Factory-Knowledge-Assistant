import type { DocType } from '../ingestion/types.js';

export interface SearchFilters {
  docTypes?: readonly DocType[];
  stationCode?: string;
  /**
   * With a station filter, also return station-agnostic documents (station_code IS NULL),
   * e.g. SOP-GEN-003 end-face cleaning when asking about ST4. Default true.
   */
  includeGeneral?: boolean;
}

export interface SqlFragment {
  /** Starts with " AND ..." or is empty; alias `c` = knowledge.chunks. */
  sql: string;
  params: unknown[];
}

/** Builds a WHERE fragment for chunk metadata; placeholders start at $`firstParam`. */
export function buildFilterSql(filters: SearchFilters, firstParam: number): SqlFragment {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const next = (value: unknown): string => {
    params.push(value);
    return `$${firstParam + params.length - 1}`;
  };

  if (filters.docTypes && filters.docTypes.length > 0) {
    clauses.push(`c.doc_type = ANY(${next(filters.docTypes)}::text[])`);
  }
  if (filters.stationCode) {
    const p = next(filters.stationCode);
    clauses.push(
      filters.includeGeneral === false
        ? `c.station_code = ${p}`
        : `(c.station_code = ${p} OR c.station_code IS NULL)`,
    );
  }
  return { sql: clauses.map((c) => ` AND ${c}`).join(''), params };
}
