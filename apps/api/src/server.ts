import { pathToFileURL } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import { loadConfig, type Config } from './config.js';
import { createPool, type DbPool, type Queryable } from './db/client.js';
import { join } from 'node:path';
import { createEmbedder } from './ingestion/embed.js';
import { ingestFile } from './ingestion/ingest.js';
import { loadManifest } from './ingestion/metadata.js';
import { getDocumentById, listDocuments } from './ingestion/repository.js';
import { createProvider } from './llm/provider.js';
import { hybridSearch } from './retrieval/hybridSearch.js';
import { NoopReranker } from './retrieval/rerank.js';
import { chatRoutes, type ChatDeps } from './routes/chat.js';
import { documentsRoutes, type DocumentsDeps } from './routes/documents.js';
import { healthRoutes } from './routes/health.js';
import { runGuardedQuery } from './sql/executor.js';

export interface ServerDeps {
  config: Pick<Config, 'LOG_LEVEL' | 'CORS_ORIGIN'>;
  db: Queryable;
  dbReadOnly: Queryable;
  /** Omit to run without the chat endpoint (e.g. health-only tests). */
  chat?: Omit<ChatDeps, 'corsOrigin'>;
  /** Omit to run without the documents endpoints. */
  documents?: DocumentsDeps;
}

export async function buildServer(deps: ServerDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: deps.config.LOG_LEVEL } });

  // Minimal CORS for the Vite dev server (no extra plugin dependency).
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Access-Control-Allow-Origin', deps.config.CORS_ORIGIN);
    reply.header('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      reply
        .header('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS')
        .header('Access-Control-Allow-Headers', 'Content-Type')
        .code(204)
        .send();
    }
  });

  await app.register(healthRoutes, { db: deps.db, dbReadOnly: deps.dbReadOnly });
  if (deps.chat)
    await app.register(chatRoutes, { ...deps.chat, corsOrigin: deps.config.CORS_ORIGIN });
  if (deps.documents) await app.register(documentsRoutes, deps.documents);
  return app;
}

/**
 * Real chat dependencies. A missing API key does not stop the server: /health keeps working
 * and /chat answers 503 with the reason.
 */
export function createChatDeps(
  config: Config,
  db: DbPool,
  dbReadOnly: DbPool,
): Omit<ChatDeps, 'corsOrigin'> {
  let unavailableReason: string | undefined;
  try {
    const embedder = createEmbedder(config);
    const provider = createProvider(config);
    const reranker = new NoopReranker();
    return {
      provider,
      createToolContext: () => ({
        search: (request) => hybridSearch({ db, embedder, reranker }, request),
        runSql: (sql) => runGuardedQuery(dbReadOnly, sql),
        state: { sqlFailures: 0 },
      }),
    };
  } catch (err) {
    unavailableReason = err instanceof Error ? err.message : String(err);
  }
  return {
    provider: null,
    ...(unavailableReason ? { unavailableReason } : {}),
    createToolContext: () => {
      throw new Error(unavailableReason ?? 'chat unavailable');
    },
  };
}

/** Listing and serving work without an embedder; uploads need one to ingest. */
export function createDocumentsDeps(config: Config, db: DbPool): DocumentsDeps {
  const store = { list: () => listDocuments(db), get: (id: string) => getDocumentById(db, id) };
  try {
    const embedder = createEmbedder(config);
    return {
      store,
      docsDir: config.DOCS_DIR,
      ingest: async (absPath, overrides) => {
        const manifest = await loadManifest(join(config.DOCS_DIR, 'manifest.json'));
        return ingestFile({ db, embedder, docsDir: config.DOCS_DIR, manifest }, absPath, {
          overrides,
        });
      },
    };
  } catch (err) {
    return {
      store,
      docsDir: config.DOCS_DIR,
      ingest: null,
      unavailableReason: err instanceof Error ? err.message : String(err),
    };
  }
}

async function main(): Promise<void> {
  const config = loadConfig();
  const db = createPool({ connectionString: config.DATABASE_URL, applicationName: 'fka-api' });
  const dbReadOnly = createPool({
    connectionString: config.DATABASE_URL_RO,
    applicationName: 'fka-api-ro',
    max: 5,
  });

  const chat = createChatDeps(config, db, dbReadOnly);
  const documents = createDocumentsDeps(config, db);
  const app = await buildServer({ config, db, dbReadOnly, chat, documents });
  if (chat.provider) {
    app.log.info({ provider: chat.provider.name, model: chat.provider.model }, 'chat enabled');
  } else {
    app.log.warn({ reason: chat.unavailableReason }, 'chat disabled');
  }

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    await Promise.all([db.end(), dbReadOnly.end()]);
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: config.API_PORT, host: config.API_HOST });
}

// Only start when executed directly (not when imported by tests).
const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
