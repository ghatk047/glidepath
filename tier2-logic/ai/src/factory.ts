import { createClaudeCliModelClient } from './claude-cli';
import { type ClaudeModelClientOptions, createClaudeModelClient } from './client';
import type { ModelConfig } from './config';
import { createOpenRouterModelClient } from './openrouter';
import type { ModelClient } from './step';

export interface ModelClientOptions extends Omit<ClaudeModelClientOptions, 'config'> {
  /** A configured provider (`requireModelConfig(resolveAiSetup(env))`). */
  config: ModelConfig;
}

/**
 * The ModelClient of the configured provider (ONB-01): the Claude Code CLI on the owner's Claude plan by default
 * (AI_PROVIDER=claude-cli), OpenRouter or the Anthropic API when AI_PROVIDER says so.
 */
export function createModelClient(opts: ModelClientOptions): ModelClient {
  const { config, transport, ...rest } = opts;
  switch (config.provider) {
    case 'claude-cli':
      return createClaudeCliModelClient({ ...rest, config });
    case 'openrouter':
      return createOpenRouterModelClient({ ...rest, ...(transport ? { transport } : {}), config });
    default:
      return createClaudeModelClient({ ...rest, ...(transport ? { transport } : {}), config });
  }
}
