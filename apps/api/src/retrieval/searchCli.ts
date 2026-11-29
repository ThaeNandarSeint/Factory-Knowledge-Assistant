/**
 * Try hybrid retrieval from the terminal:
 *   pnpm search "rework procedure for failed fiber alignment"
 *   pnpm search "what to check for SPEC_FAIL" --station ST4 --type sop,defect_report --k 8
 *   pnpm search "..." --station ST4 --no-general --full
 */
import { pathToFileURL } from 'node:url';
import { loadConfig } from '../config.js';
import { createPool } from '../db/client.js';
import { createEmbedder } from '../ingestion/embed.js';
import { DOC_TYPES, type DocType } from '../ingestion/types.js';
import type { SearchFilters } from './filters.js';
import { hybridSearch } from './hybridSearch.js';
import { NoopReranker } from './rerank.js';

interface CliArgs {
  query: string;
  k: number;
  filters: SearchFilters;
  full: boolean;
}

const USAGE =
  'usage: pnpm search "<query>" [--k 5] [--type sop,work_instruction,defect_report,manual] ' +
  '[--station ST4] [--no-general] [--full]';

function isDocType(v: string): v is DocType {
  return DOC_TYPES.some((t) => t === v);
}

export function parseCliArgs(argv: readonly string[]): CliArgs {
  const words: string[] = [];
  let k = 5;
  let full = false;
  const filters: SearchFilters = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    const value = (): string => {
      const v = argv[i + 1];
      if (v === undefined) throw new Error(`${arg} needs a value\n${USAGE}`);
      i += 1;
      return v;
    };
    if (arg === '--k') k = Number(value());
    else if (arg === '--station') filters.stationCode = value().toUpperCase();
    else if (arg === '--no-general') filters.includeGeneral = false;
    else if (arg === '--full') full = true;
    else if (arg === '--type') {
      const types = value().split(',');
      const bad = types.filter((t) => !isDocType(t));
      if (bad.length > 0) throw new Error(`unknown doc type(s): ${bad.join(', ')}\n${USAGE}`);
      filters.docTypes = types.filter(isDocType);
    } else words.push(arg);
  }
  const query = words.join(' ').trim();
  if (!query || !Number.isInteger(k) || k < 1) throw new Error(USAGE);
  return { query, k, filters, full };
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const config = loadConfig();
  const db = createPool({
    connectionString: config.DATABASE_URL,
    applicationName: 'fka-search',
    max: 3,
  });
  try {
    const started = performance.now();
    const results = await hybridSearch(
      { db, embedder: createEmbedder(config), reranker: new NoopReranker() },
      { query: args.query, k: args.k, filters: args.filters },
    );
    const ms = Math.round(performance.now() - started);
    console.log(
      `\n"${args.query}"  (${results.length} results, ${ms} ms, embedder ${config.EMBEDDING_PROVIDER})\n`,
    );
    results.forEach((r, i) => {
      console.log(
        `${i + 1}. ${r.citation}  rrf=${r.score.toFixed(4)}  vec#${r.vectorRank ?? '-'}  kw#${r.keywordRank ?? '-'}`,
      );
      console.log(
        `   ${r.docType}${r.stationCode ? ` · ${r.stationCode}` : ''} · ${r.sectionHeading ?? '(no heading)'}`,
      );
      console.log(`   ${args.full ? r.content.replace(/\n/g, '\n   ') : r.snippet}\n`);
    });
  } finally {
    await db.end();
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
