import type { FastifyPluginAsync } from 'fastify';
import { checkDb, type DbHealth, type Queryable } from '../db/client.js';

export interface HealthRouteOptions {
  db: Queryable;
  /** Read-only pool used by the text-to-SQL tool; checked separately so a bad RO password is visible. */
  dbReadOnly: Queryable;
}

interface HealthResponse {
  status: 'ok' | 'degraded';
  uptimeS: number;
  checks: { db: DbHealth; dbReadOnly: DbHealth };
}

export const healthRoutes: FastifyPluginAsync<HealthRouteOptions> = async (app, opts) => {
  // Liveness: process is up. Never touches the DB.
  app.get('/health/live', async () => ({ status: 'ok' }));

  // Readiness: DB reachable with both roles and pgvector installed.
  app.get('/health', async (_req, reply) => {
    const [db, dbReadOnly] = await Promise.all([checkDb(opts.db), checkDb(opts.dbReadOnly)]);
    const ok = db.ok && dbReadOnly.ok;
    const body: HealthResponse = {
      status: ok ? 'ok' : 'degraded',
      uptimeS: Math.round(process.uptime()),
      checks: { db, dbReadOnly },
    };
    return reply.code(ok ? 200 : 503).send(body);
  });
};
