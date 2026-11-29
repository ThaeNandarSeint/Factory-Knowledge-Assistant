import { createHash } from 'node:crypto';
import OpenAI from 'openai';
import type { Config } from '../config.js';

export interface Embedder {
  /** Stored on each document so a model change triggers re-embedding. */
  readonly model: string;
  readonly dim: number;
  embed(texts: readonly string[]): Promise<number[][]>;
}

const BATCH_SIZE = 96;

/** OpenAI embeddings, batched. text-embedding-3-* accept a `dimensions` parameter. */
export class OpenAIEmbedder implements Embedder {
  private readonly client: OpenAI;

  constructor(
    apiKey: string,
    readonly model: string,
    readonly dim: number,
  ) {
    this.client = new OpenAI({ apiKey, maxRetries: 3 });
  }

  async embed(texts: readonly string[]): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      const batch = texts.slice(i, i + BATCH_SIZE);
      const res = await this.client.embeddings.create({
        model: this.model,
        input: batch,
        dimensions: this.dim,
      });
      // The API returns items with an index; sort defensively before appending.
      const sorted = [...res.data].sort((a, b) => a.index - b.index);
      out.push(...sorted.map((d) => d.embedding));
    }
    return out;
  }
}

const STOPWORDS = new Set(
  'a an and are as at be by for from has have if in into is it its of on or that the this to was were will with what which who how do does should'.split(
    ' ',
  ),
);

/** Lowercase word tokens with a crude plural strip, so "jumpers" ≈ "jumper". */
export function lexicalTokens(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((t) => !STOPWORDS.has(t))
    .map((t) => (t.length > 4 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t));
}

/**
 * Deterministic "feature hashing" embedder for offline development, CI and tests.
 * Unigrams and bigrams are hashed into `dim` buckets with a sign bit and L2-normalised.
 * It captures word overlap only — not meaning — so semantic recall is far below a real model.
 */
export class FakeEmbedder implements Embedder {
  readonly model = 'fake-hash-v1';

  constructor(readonly dim: number) {}

  embedOne(text: string): number[] {
    const v = new Array<number>(this.dim).fill(0);
    const tokens = lexicalTokens(text);
    const features = [...tokens, ...tokens.slice(1).map((t, i) => `${tokens[i]}_${t}`)];
    for (const f of features) {
      const h = createHash('sha256').update(f).digest();
      const bucket = h.readUInt32BE(0) % this.dim;
      const sign = (h[4] ?? 0) & 1 ? 1 : -1;
      v[bucket] = (v[bucket] ?? 0) + sign;
    }
    const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
    return v.map((x) => x / norm);
  }

  async embed(texts: readonly string[]): Promise<number[][]> {
    return texts.map((t) => this.embedOne(t));
  }
}

export function createEmbedder(
  config: Pick<
    Config,
    'EMBEDDING_PROVIDER' | 'EMBEDDING_MODEL' | 'EMBEDDING_DIM' | 'OPENAI_API_KEY'
  >,
): Embedder {
  if (config.EMBEDDING_PROVIDER === 'fake') return new FakeEmbedder(config.EMBEDDING_DIM);
  if (!config.OPENAI_API_KEY) {
    throw new Error(
      'OPENAI_API_KEY is required when EMBEDDING_PROVIDER=openai (or set EMBEDDING_PROVIDER=fake)',
    );
  }
  return new OpenAIEmbedder(config.OPENAI_API_KEY, config.EMBEDDING_MODEL, config.EMBEDDING_DIM);
}

/** pgvector text literal: '[0.1,0.2,...]'. */
export const toVectorLiteral = (v: readonly number[]): string => `[${v.join(',')}]`;
