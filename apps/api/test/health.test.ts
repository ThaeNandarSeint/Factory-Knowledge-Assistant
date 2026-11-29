import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import type { Queryable } from '../src/db/client.js';
import { buildServer } from '../src/server.js';

function fakeDb(behaviour: { version: string | null } | Error): Queryable {
  return {
    async query<R extends pg.QueryResultRow>(): Promise<pg.QueryResult<R>> {
      if (behaviour instanceof Error) throw behaviour;
      return { rows: [behaviour as unknown as R] } as pg.QueryResult<R>;
    },
  };
}

const config = { LOG_LEVEL: 'silent', CORS_ORIGIN: 'http://localhost:5173' } as const;

describe('GET /health', () => {
  it('returns 200 when both pools are healthy', async () => {
    const ok = fakeDb({ version: '0.8.0' });
    const app = await buildServer({ config, db: ok, dbReadOnly: ok });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      status: 'ok',
      checks: { db: { ok: true, pgvector: '0.8.0' }, dbReadOnly: { ok: true } },
    });
  });

  it('returns 503 when the read-only pool cannot connect', async () => {
    const app = await buildServer({
      config,
      db: fakeDb({ version: '0.8.0' }),
      dbReadOnly: fakeDb(new Error('password authentication failed')),
    });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({
      status: 'degraded',
      checks: { dbReadOnly: { ok: false, error: 'password authentication failed' } },
    });
  });

  it('reports degraded when pgvector is missing', async () => {
    const noVector = fakeDb({ version: null });
    const app = await buildServer({ config, db: noVector, dbReadOnly: noVector });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(503);
  });

  it('serves liveness without touching the DB', async () => {
    const broken = fakeDb(new Error('down'));
    const app = await buildServer({ config, db: broken, dbReadOnly: broken });
    const res = await app.inject({ method: 'GET', url: '/health/live' });
    expect(res.statusCode).toBe(200);
  });
});
