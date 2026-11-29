import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

// src/config.ts and dist/config.js are both three levels below the repo root.
const DEFAULT_DOCS_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'data',
  'docs',
);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  API_HOST: z.string().min(1).default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),

  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DATABASE_URL_RO: z.url({ protocol: /^postgres(ql)?$/ }),

  // 'demo' = keyless rule-based planner (UI/dev without an API key; not for evaluation).
  LLM_PROVIDER: z.enum(['openai', 'anthropic', 'demo']).default('openai'),
  /** Optional; each provider has a default (see llm/provider.ts). */
  LLM_MODEL: z.string().min(1).optional(),
  /** Anthropic only: output_config.effort. */
  LLM_EFFORT: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).default('medium'),
  OPENAI_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),

  // 'fake' = deterministic hashed bag-of-words vectors: offline dev, CI and tests only.
  EMBEDDING_PROVIDER: z.enum(['openai', 'fake']).default('openai'),
  EMBEDDING_MODEL: z.string().min(1).default('text-embedding-3-small'),
  EMBEDDING_DIM: z.coerce.number().int().positive().default(1536),

  /** Root folder for documents; source_path in the DB is relative to it. */
  DOCS_DIR: z.string().min(1).default(DEFAULT_DOCS_DIR),
});

export type Config = z.infer<typeof envSchema>;

/** Parses an env-like record. Throws a readable error listing every invalid key. */
export function parseConfig(env: Record<string, string | undefined>): Config {
  // Treat empty strings as unset so `KEY=` in .env falls back to defaults / optional.
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return result.data;
}

/** Walks up from `start` looking for a .env file (lets `pnpm dev` work from apps/api). */
export function findEnvFile(start: string): string | undefined {
  let dir = start;
  for (;;) {
    const candidate = join(dir, '.env');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

let cached: Config | undefined;

/** Loads .env (if present; real env vars win) and returns the validated config. */
export function loadConfig(): Config {
  if (cached) return cached;
  const envFile = findEnvFile(process.cwd());
  if (envFile) process.loadEnvFile(envFile);
  cached = parseConfig(process.env);
  return cached;
}
