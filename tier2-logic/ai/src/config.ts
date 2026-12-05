import { z } from 'zod';

/**
 * AI settings come from environment variables only (CLAUDE.md rule 10, ADR-022). The caller (the worker)
 * passes its environment in; this module never reads `process.env` itself. Error messages name the
 * variable, never its value: ANTHROPIC_API_KEY is a secret and must never reach a log.
 */

/** Current Claude model ids (06 §2 API usage rules). Overridable per deployment, never hard-coded at call sites. */
export const DEFAULT_MODEL = 'claude-opus-5-5';
export const DEFAULT_LIGHT_MODEL = 'claude-sonnet-5-5';
/** `max_tokens` for streamed calls (06 §2: ~64k when streaming). */
export const DEFAULT_MAX_OUTPUT_TOKENS = 64_000;
export const DEFAULT_RETRY_ATTEMPTS = 4;
export const DEFAULT_RETRY_BASE_MS = 1_000;
export const DEFAULT_RETRY_MAX_MS = 30_000;
/** How many times one step may resume a `pause_turn` (server-tool loops) before giving up. */
export const DEFAULT_MAX_PAUSE_TURNS = 5;

const blankToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const intFromEnv = (name: string, def: number, min: number) =>
  z.preprocess(
    (v) => {
      const b = blankToUndefined(v);
      if (b === undefined) return def;
      return typeof b === 'string' && /^-?\d+$/.test(b.trim()) ? Number(b) : b;
    },
    z
      .number({ error: `${name} must be an integer` })
      .int(`${name} must be an integer`)
      .min(min, `${name} must be at least ${min}`),
  );

const modelFromEnv = (name: string, def: string) =>
  z.preprocess(
    blankToUndefined,
    z
      .string()
      .trim()
      .regex(/^[a-z0-9][a-z0-9.-]*$/, `${name} must be a model id such as ${def}`)
      .default(def),
  );

export const AiEnvSchema = z.object({
  ANTHROPIC_API_KEY: z.preprocess(
    blankToUndefined,
    z.string({ error: 'ANTHROPIC_API_KEY is required for AI reconfiguration' }).trim(),
  ),
  ANTHROPIC_BASE_URL: z.preprocess(
    blankToUndefined,
    z.url('ANTHROPIC_BASE_URL must be a URL').optional(),
  ),
  AI_MODEL: modelFromEnv('AI_MODEL', DEFAULT_MODEL),
  AI_MODEL_LIGHT: modelFromEnv('AI_MODEL_LIGHT', DEFAULT_LIGHT_MODEL),
  AI_MAX_OUTPUT_TOKENS: intFromEnv('AI_MAX_OUTPUT_TOKENS', DEFAULT_MAX_OUTPUT_TOKENS, 1),
  AI_RETRY_ATTEMPTS: intFromEnv('AI_RETRY_ATTEMPTS', DEFAULT_RETRY_ATTEMPTS, 1),
  AI_RETRY_BASE_MS: intFromEnv('AI_RETRY_BASE_MS', DEFAULT_RETRY_BASE_MS, 0),
  AI_RETRY_MAX_MS: intFromEnv('AI_RETRY_MAX_MS', DEFAULT_RETRY_MAX_MS, 0),
  AI_MAX_PAUSE_TURNS: intFromEnv('AI_MAX_PAUSE_TURNS', DEFAULT_MAX_PAUSE_TURNS, 0),
});

export interface RetryPolicy {
  /** Total attempts per model call, the first one included. */
  attempts: number;
  baseMs: number;
  maxMs: number;
}

export interface AiConfig {
  /** Secret. Handed to the SDK only; never logged, persisted or put in an error message. */
  apiKey: string;
  baseURL: string | undefined;
  models: { primary: string; light: string };
  maxOutputTokens: number;
  retry: RetryPolicy;
  maxPauseTurns: number;
}

/** Thrown when the AI settings are missing or invalid. Lists variable names only, never values. */
export class AiConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`invalid AI configuration: ${problems.join('; ')}`);
    this.name = 'AiConfigError';
  }
}

export function loadAiConfig(env: Readonly<Record<string, string | undefined>>): AiConfig {
  const picked = Object.fromEntries(Object.keys(AiEnvSchema.shape).map((k) => [k, env[k]]));
  const r = AiEnvSchema.safeParse(picked);
  if (!r.success) {
    // Issue messages are ours (above) and never echo the input value.
    throw new AiConfigError(r.error.issues.map((i) => i.message));
  }
  const e = r.data;
  return {
    apiKey: e.ANTHROPIC_API_KEY,
    baseURL: e.ANTHROPIC_BASE_URL,
    models: { primary: e.AI_MODEL, light: e.AI_MODEL_LIGHT },
    maxOutputTokens: e.AI_MAX_OUTPUT_TOKENS,
    retry: { attempts: e.AI_RETRY_ATTEMPTS, baseMs: e.AI_RETRY_BASE_MS, maxMs: e.AI_RETRY_MAX_MS },
    maxPauseTurns: e.AI_MAX_PAUSE_TURNS,
  };
}

/* ------------------------------------------------------------------------------------------------------------ *
 * Provider selection (ONB-01). `AI_PROVIDER=claude-cli|openrouter|anthropic`, default claude-cli. The Anthropic loader above
 * stays as it was; `resolveAiSetup` picks a provider and never throws for a missing key, so the app can start and
 * show "AI not configured". Malformed values still throw `AiConfigError` (variable names only).
 * ------------------------------------------------------------------------------------------------------------ */

export const AI_PROVIDERS = ['claude-cli', 'openrouter', 'anthropic'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];
/** The Claude Code CLI on the owner's Claude plan (CLAUDE_CODE_OAUTH_TOKEN), not an API key. */
export const DEFAULT_AI_PROVIDER: AiProvider = 'claude-cli';

export const DEFAULT_OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
/**
 * OpenRouter model slugs (checked against openrouter.ai/api/v1/models on 2026-12-04: both list
 * `structured_outputs`, `response_format` and `reasoning`). Claude through OpenRouter, because the prompts and
 * the strict-schema transform were written for Claude. Overridable with OPENROUTER_MODEL / OPENROUTER_MODEL_LIGHT.
 */
export const DEFAULT_OPENROUTER_MODEL = 'anthropic/claude-sonnet-5.5';
export const DEFAULT_OPENROUTER_LIGHT_MODEL = 'anthropic/claude-haiku-5.5';
/** Sent as `X-Title` (app attribution on openrouter.ai); not a secret. */
export const DEFAULT_OPENROUTER_APP_TITLE = 'Glidepath';

/** `vendor/model` with an optional `:variant` (e.g. `:online`), as OpenRouter lists them. */
const OPENROUTER_SLUG = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*(:[a-z0-9-]+)?$/;

const openRouterModelFromEnv = (name: string, def: string) =>
  z.preprocess(
    blankToUndefined,
    z
      .string()
      .trim()
      .regex(OPENROUTER_SLUG, `${name} must be an OpenRouter model slug such as ${def}`)
      .default(def),
  );

const providerFromEnv = z.preprocess(
  (v) => {
    const b = blankToUndefined(v);
    return typeof b === 'string' ? b.trim().toLowerCase() : b;
  },
  z.enum(AI_PROVIDERS, { error: 'AI_PROVIDER must be claude-cli, openrouter or anthropic' }).default(DEFAULT_AI_PROVIDER),
);

/** Settings of the OpenRouter provider. OPENROUTER_API_KEY is optional here: its absence means "not configured". */
export const OpenRouterEnvSchema = z.object({
  AI_PROVIDER: providerFromEnv,
  OPENROUTER_API_KEY: z.preprocess(blankToUndefined, z.string().trim().optional()),
  OPENROUTER_BASE_URL: z.preprocess(
    blankToUndefined,
    z.url('OPENROUTER_BASE_URL must be a URL').default(DEFAULT_OPENROUTER_BASE_URL),
  ),
  OPENROUTER_MODEL: openRouterModelFromEnv('OPENROUTER_MODEL', DEFAULT_OPENROUTER_MODEL),
  OPENROUTER_MODEL_LIGHT: openRouterModelFromEnv('OPENROUTER_MODEL_LIGHT', DEFAULT_OPENROUTER_LIGHT_MODEL),
  /** Optional `HTTP-Referer` attribution header. */
  OPENROUTER_APP_URL: z.preprocess(blankToUndefined, z.url('OPENROUTER_APP_URL must be a URL').optional()),
  OPENROUTER_APP_TITLE: z.preprocess(
    blankToUndefined,
    z
      .string()
      .trim()
      .regex(/^[\x20-\x7e]{1,100}$/, 'OPENROUTER_APP_TITLE must be 1..100 printable ASCII characters')
      .default(DEFAULT_OPENROUTER_APP_TITLE),
  ),
  AI_MAX_OUTPUT_TOKENS: AiEnvSchema.shape.AI_MAX_OUTPUT_TOKENS,
  AI_RETRY_ATTEMPTS: AiEnvSchema.shape.AI_RETRY_ATTEMPTS,
  AI_RETRY_BASE_MS: AiEnvSchema.shape.AI_RETRY_BASE_MS,
  AI_RETRY_MAX_MS: AiEnvSchema.shape.AI_RETRY_MAX_MS,
});

export interface OpenRouterConfig {
  readonly provider: 'openrouter';
  /** Secret. Sent as the bearer token only; never logged, persisted or put in an error message. */
  apiKey: string;
  baseURL: string;
  models: { primary: string; light: string };
  maxOutputTokens: number;
  retry: RetryPolicy;
  /** Attribution headers (`HTTP-Referer`, `X-Title`). */
  app: { url: string | undefined; title: string };
}

/** `loadAiConfig` output tagged with its provider. */
export type AnthropicConfig = AiConfig & { readonly provider: 'anthropic' };

/* ------------------------------------------------------------------------------------------------------------ *
 * Claude Code CLI provider: `claude -p` headless, signed in with CLAUDE_CODE_OAUTH_TOKEN, the Claude sign-in token from
 * `claude setup-token` (uses your Claude plan; not an API key).
 * ------------------------------------------------------------------------------------------------------------ */

/** Full model ids (the CLI also takes aliases such as `opus`); the same ids key the estimate's price table. */
export const DEFAULT_CLAUDE_CLI_MODEL = 'claude-opus-5-5';
export const DEFAULT_CLAUDE_CLI_LIGHT_MODEL = 'claude-sonnet-5-5';
/** One step's wall clock; the child is killed when it is reached (15 min: a research step searches and fetches). */
export const DEFAULT_CLAUDE_CLI_TIMEOUT_MS = 15 * 60 * 1000;
/** Agent turns per step: 10 searches + 10 fetches + the structured answer of the research step, with room. */
export const DEFAULT_CLAUDE_CLI_MAX_TURNS = 30;
/**
 * Attempts per step when AI_RETRY_ATTEMPTS is not set. Lower than the API providers' 4: one CLI step can take minutes,
 * and a brew that goes GENERATE_STALE_MIN (45) without progress may be restarted by its owner.
 */
export const DEFAULT_CLAUDE_CLI_RETRY_ATTEMPTS = 2;
/** The message a job shows when the CLI has no token (missing, or refused by the CLI). */
export const CLAUDE_CLI_NOT_SIGNED_IN = 'Claude CLI is not signed in: run `claude setup-token` and set CLAUDE_CODE_OAUTH_TOKEN';

export const ClaudeCliEnvSchema = z.object({
  CLAUDE_CODE_OAUTH_TOKEN: z.preprocess(blankToUndefined, z.string().trim().optional()),
  CLAUDE_CLI_MODEL: modelFromEnv('CLAUDE_CLI_MODEL', DEFAULT_CLAUDE_CLI_MODEL),
  CLAUDE_CLI_MODEL_LIGHT: modelFromEnv('CLAUDE_CLI_MODEL_LIGHT', DEFAULT_CLAUDE_CLI_LIGHT_MODEL),
  CLAUDE_CLI_TIMEOUT_MS: intFromEnv('CLAUDE_CLI_TIMEOUT_MS', DEFAULT_CLAUDE_CLI_TIMEOUT_MS, 1000),
  CLAUDE_CLI_MAX_TURNS: intFromEnv('CLAUDE_CLI_MAX_TURNS', DEFAULT_CLAUDE_CLI_MAX_TURNS, 2),
  AI_RETRY_ATTEMPTS: intFromEnv('AI_RETRY_ATTEMPTS', DEFAULT_CLAUDE_CLI_RETRY_ATTEMPTS, 1),
  AI_RETRY_BASE_MS: AiEnvSchema.shape.AI_RETRY_BASE_MS,
  AI_RETRY_MAX_MS: AiEnvSchema.shape.AI_RETRY_MAX_MS,
});

export interface ClaudeCliConfig {
  readonly provider: 'claude-cli';
  /** The Claude sign-in token from `claude setup-token` (uses your Claude plan; not an API key). Secret: the CLI child's environment only; never in argv, a log, an audit object or an error. */
  oauthToken: string;
  models: { primary: string; light: string };
  timeoutMs: number;
  maxTurns: number;
  retry: RetryPolicy;
}

/** A configured provider: what `createModelClient` takes. */
export type ModelConfig = AnthropicConfig | OpenRouterConfig | ClaudeCliConfig;

/** The env variable each provider needs: an API key, or for claude-cli the Claude sign-in token (not an API key). */
export const PROVIDER_KEY_ENV: Readonly<Record<AiProvider, string>> = {
  'claude-cli': 'CLAUDE_CODE_OAUTH_TOKEN',
  openrouter: 'OPENROUTER_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
};

/** Env variables whose values are secrets (for callers that scrub logs and stored errors). */
export const AI_SECRET_ENV = ['OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'] as const;

export type AiSetup =
  | { readonly aiConfigured: true; readonly provider: AiProvider; readonly config: ModelConfig }
  | {
      readonly aiConfigured: false;
      readonly provider: AiProvider;
      /** The variable to set, e.g. `OPENROUTER_API_KEY`. */
      readonly missing: string;
    };

/** No key for the selected provider. Names the variable, never a value. */
export class AiNotConfiguredError extends AiConfigError {
  readonly code = 'ai_not_configured';
  constructor(
    readonly provider: AiProvider,
    readonly variable: string,
  ) {
    super([
      provider === 'claude-cli' ? CLAUDE_CLI_NOT_SIGNED_IN : `AI is not configured: ${variable} is not set (AI_PROVIDER=${provider})`,
    ]);
    this.name = 'AiNotConfiguredError';
  }

  /** What the user should do, one line: the claude-cli sign-in, or the variable to set. */
  get hint(): string {
    return this.provider === 'claude-cli' ? CLAUDE_CLI_NOT_SIGNED_IN : `set ${this.variable}`;
  }
}

function parseOrThrow<S extends z.ZodObject>(
  schema: S,
  env: Readonly<Record<string, string | undefined>>,
): z.output<S> {
  const picked = Object.fromEntries(Object.keys(schema.shape).map((k) => [k, env[k]]));
  const r = schema.safeParse(picked);
  // Issue messages are ours and never echo the input value.
  if (!r.success) throw new AiConfigError(r.error.issues.map((i) => i.message));
  return r.data;
}

/**
 * Which provider, and whether it has a key. Never throws for a missing key (the app starts with
 * `aiConfigured: false`); throws `AiConfigError` for malformed values. Reads only the variables it names.
 */
export function resolveAiSetup(env: Readonly<Record<string, string | undefined>>): AiSetup {
  const e = parseOrThrow(OpenRouterEnvSchema, env);
  const provider = e.AI_PROVIDER;
  if (provider === 'claude-cli') {
    const c = parseOrThrow(ClaudeCliEnvSchema, env);
    if (c.CLAUDE_CODE_OAUTH_TOKEN === undefined) return { aiConfigured: false, provider, missing: PROVIDER_KEY_ENV['claude-cli'] };
    return {
      aiConfigured: true,
      provider,
      config: {
        provider,
        oauthToken: c.CLAUDE_CODE_OAUTH_TOKEN,
        models: { primary: c.CLAUDE_CLI_MODEL, light: c.CLAUDE_CLI_MODEL_LIGHT },
        timeoutMs: c.CLAUDE_CLI_TIMEOUT_MS,
        maxTurns: c.CLAUDE_CLI_MAX_TURNS,
        retry: { attempts: c.AI_RETRY_ATTEMPTS, baseMs: c.AI_RETRY_BASE_MS, maxMs: c.AI_RETRY_MAX_MS },
      },
    };
  }
  if (provider === 'anthropic') {
    if (blankToUndefined(env.ANTHROPIC_API_KEY) === undefined)
      return { aiConfigured: false, provider, missing: PROVIDER_KEY_ENV.anthropic };
    return { aiConfigured: true, provider, config: { ...loadAiConfig(env), provider } };
  }
  if (e.OPENROUTER_API_KEY === undefined)
    return { aiConfigured: false, provider, missing: PROVIDER_KEY_ENV.openrouter };
  return {
    aiConfigured: true,
    provider,
    config: {
      provider,
      apiKey: e.OPENROUTER_API_KEY,
      baseURL: e.OPENROUTER_BASE_URL,
      models: { primary: e.OPENROUTER_MODEL, light: e.OPENROUTER_MODEL_LIGHT },
      maxOutputTokens: e.AI_MAX_OUTPUT_TOKENS,
      retry: { attempts: e.AI_RETRY_ATTEMPTS, baseMs: e.AI_RETRY_BASE_MS, maxMs: e.AI_RETRY_MAX_MS },
      app: { url: e.OPENROUTER_APP_URL, title: e.OPENROUTER_APP_TITLE },
    },
  };
}

/** The configured provider, or `AiNotConfiguredError` naming the missing variable. */
export function requireModelConfig(setup: AiSetup): ModelConfig {
  if (!setup.aiConfigured) throw new AiNotConfiguredError(setup.provider, setup.missing);
  return setup.config;
}

/** `requireModelConfig(resolveAiSetup(env))`: for a job that cannot run without a model. */
export const loadModelConfig = (env: Readonly<Record<string, string | undefined>>): ModelConfig =>
  requireModelConfig(resolveAiSetup(env));
