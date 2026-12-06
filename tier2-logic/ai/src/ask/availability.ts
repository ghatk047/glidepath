import { AiConfigError, type AiProvider, type ModelConfig, resolveAiSetup } from '../config';
import { askFixturesEnabled } from './estimate';

/**
 * ASK-01: is "Ask the model" available, and on what. Ask runs on the Claude Code CLI under the owner's Claude plan, or on
 * OpenRouter when that is the configured provider. It never runs on a paid Anthropic API key: `AI_PROVIDER=anthropic` is
 * not available here.
 *
 * The server (logic) does not hold the sign-in token or the OpenRouter key, only the worker does. Compose hands logic a
 * non-secret marker instead (`ASK_CLAUDE_TOKEN_SET=1`, `ASK_OPENROUTER_KEY_SET=1`, set by `${VAR:+1}`), which counts as
 * "the worker has it". A process that holds the secret itself (the worker, a local dev server) needs no marker.
 */

/** The hint shown when the claude-cli provider has no sign-in token. */
export const ASK_NOT_CONFIGURED_HINT = 'Ask needs Claude Code on this Mac: set CLAUDE_CODE_OAUTH_TOKEN.';
const OPENROUTER_HINT = 'Ask needs OpenRouter: set OPENROUTER_API_KEY.';
const NO_PAID_KEY_HINT = 'Ask runs on Claude Code (CLAUDE_CODE_OAUTH_TOKEN) or OpenRouter, not on an Anthropic API key. Set AI_PROVIDER=claude-cli.';

export interface AskAvailability {
  readonly available: boolean;
  /** The provider the ask would run on; null for the recorded replies or when nothing is available. */
  readonly provider: 'claude-cli' | 'openrouter' | null;
  readonly hint: string | null;
  /** AI_ASK_FIXTURES: recorded replies answer. */
  readonly fixture: boolean;
}

const marked = (env: Readonly<Record<string, string | undefined>>, marker: string): boolean => (env[marker] ?? '').trim() === '1';

export function askAvailability(env: Readonly<Record<string, string | undefined>>): AskAvailability {
  if (askFixturesEnabled(env)) return { available: true, provider: null, hint: null, fixture: true };
  const none = (hint: string, provider: AskAvailability['provider'] = null): AskAvailability => ({ available: false, provider, hint, fixture: false });
  try {
    const provider: AiProvider = resolveAiSetup({ ...env, CLAUDE_CODE_OAUTH_TOKEN: 'x', OPENROUTER_API_KEY: 'x', ANTHROPIC_API_KEY: 'x' }).provider;
    if (provider === 'anthropic') return none(NO_PAID_KEY_HINT);
    const has = provider === 'claude-cli'
      ? (env.CLAUDE_CODE_OAUTH_TOKEN ?? '').trim() !== '' || marked(env, 'ASK_CLAUDE_TOKEN_SET')
      : (env.OPENROUTER_API_KEY ?? '').trim() !== '' || marked(env, 'ASK_OPENROUTER_KEY_SET');
    return has ? { available: true, provider, hint: null, fixture: false } : none(provider === 'claude-cli' ? ASK_NOT_CONFIGURED_HINT : OPENROUTER_HINT, provider);
  } catch (err) {
    if (err instanceof AiConfigError) return none('The AI settings are not valid. Check AI_PROVIDER and the model names in .env.');
    throw err;
  }
}

/** The configured model for an ask, or null when the provider is the paid API (Ask never uses it). */
export const askProviderConfig = (config: ModelConfig): ModelConfig | null => (config.provider === 'anthropic' ? null : config);
