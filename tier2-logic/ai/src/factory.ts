import { type ClaudeModelClientOptions, createClaudeModelClient } from './client';
import type { ModelConfig } from './config';
import { createOpenRouterModelClient } from './openrouter';
import type { ModelClient } from './step';

export interface ModelClientOptions extends Omit<ClaudeModelClientOptions, 'config'> {
  /** A configured provider (`requireModelConfig(resolveAiSetup(env))`). */
  config: ModelConfig;
}

/** The ModelClient of the configured provider (ONB-01): OpenRouter by default, Anthropic when AI_PROVIDER=anthropic. */
export function createModelClient(opts: ModelClientOptions): ModelClient {
  const { config, ...rest } = opts;
  return config.provider === 'openrouter'
    ? createOpenRouterModelClient({ ...rest, config })
    : createClaudeModelClient({ ...rest, config });
}
