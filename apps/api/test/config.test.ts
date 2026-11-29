import { describe, expect, it } from 'vitest';
import { parseConfig } from '../src/config.js';

const base = {
  DATABASE_URL: 'postgres://fka:fka@localhost:5432/fka',
  DATABASE_URL_RO: 'postgres://assistant_ro:x@localhost:5432/fka',
};

describe('parseConfig', () => {
  it('applies defaults', () => {
    const c = parseConfig(base);
    expect(c.API_PORT).toBe(3000);
    expect(c.LLM_PROVIDER).toBe('openai');
    expect(c.EMBEDDING_DIM).toBe(1536);
  });

  it('coerces numeric strings and treats empty strings as unset', () => {
    const c = parseConfig({ ...base, API_PORT: '8080', OPENAI_API_KEY: '' });
    expect(c.API_PORT).toBe(8080);
    expect(c.OPENAI_API_KEY).toBeUndefined();
  });

  it('rejects a non-postgres database URL', () => {
    expect(() => parseConfig({ ...base, DATABASE_URL: 'mysql://x@y/z' })).toThrow(/DATABASE_URL/);
  });

  it('rejects an unknown LLM provider', () => {
    expect(() => parseConfig({ ...base, LLM_PROVIDER: 'gemini' })).toThrow(/LLM_PROVIDER/);
  });
});
