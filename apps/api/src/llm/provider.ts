import type { Config } from '../config.js';
import { AnthropicProvider } from './anthropic.js';
import { DemoProvider } from './demo.js';
import { OpenAiProvider } from './openai.js';
import type { LlmProvider } from './types.js';

export type { LlmProvider } from './types.js';

/** Defaults when LLM_MODEL is not set. */
export const DEFAULT_MODELS = {
  openai: 'gpt-4.1-mini',
  anthropic: 'claude-opus-5-5',
  demo: 'demo-rules-v1',
} as const;

export type ProviderConfig = Pick<
  Config,
  'LLM_PROVIDER' | 'LLM_MODEL' | 'LLM_EFFORT' | 'OPENAI_API_KEY' | 'ANTHROPIC_API_KEY'
>;

/** Builds the configured provider, or throws a message that says exactly what is missing. */
export function createProvider(config: ProviderConfig): LlmProvider {
  const model = config.LLM_MODEL ?? DEFAULT_MODELS[config.LLM_PROVIDER];
  switch (config.LLM_PROVIDER) {
    case 'demo':
      return new DemoProvider();
    case 'openai':
      if (!config.OPENAI_API_KEY)
        throw new Error('LLM_PROVIDER=openai needs OPENAI_API_KEY (or set LLM_PROVIDER=demo)');
      return new OpenAiProvider(config.OPENAI_API_KEY, model);
    case 'anthropic':
      if (!config.ANTHROPIC_API_KEY)
        throw new Error(
          'LLM_PROVIDER=anthropic needs ANTHROPIC_API_KEY (or set LLM_PROVIDER=demo)',
        );
      return new AnthropicProvider(config.ANTHROPIC_API_KEY, model, config.LLM_EFFORT);
  }
}
