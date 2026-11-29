import pg from 'pg';

export type DbPool = pg.Pool;

export interface PoolOptions {
  connectionString: string;
  max?: number;
  applicationName: string;
}

export function createPool({ connectionString, max = 10, applicationName }: PoolOptions): DbPool {
  return new pg.Pool({
    connectionString,
    max,
    application_name: applicationName,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
  });
}

export interface DbHealth {
  ok: boolean;
  latencyMs: number;
  pgvector?: string;
  error?: string;
}

/** Minimal surface the health check needs — makes it trivial to fake in tests. */
export interface Queryable {
  query<R extends pg.QueryResultRow>(text: string): Promise<pg.QueryResult<R>>;
}

export async function checkDb(db: Queryable): Promise<DbHealth> {
  const started = performance.now();
  try {
    const res = await db.query<{ version: string | null }>(
      "SELECT (SELECT extversion FROM pg_extension WHERE extname = 'vector') AS version",
    );
    const version = res.rows[0]?.version ?? undefined;
    return {
      ok: version !== undefined,
      latencyMs: Math.round(performance.now() - started),
      ...(version ? { pgvector: version } : { error: 'pgvector extension not installed' }),
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - started),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
