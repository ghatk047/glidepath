import { z } from 'zod';
import {
  AiEnvSchema,
  ClaudeCliEnvSchema,
  OpenRouterEnvSchema,
  AiConfigError,
  type AiProvider,
} from '../config';
import type { StepCall } from '../steps/result';
import type { StepUsage } from '../step';
import { MODEL_STEP_KEYS } from './catalog';
import estimateJson from './estimate.json';

/**
 * NXT-06: what one `tenant.generate` brew is expected to take, shown in the wizard before Create: minutes, tokens and
 * API-equivalent dollars, low to high. Informational, never a limit. Pure: the caller passes the provider settings,
 * whether the recorded fixture answers, and the recent actuals (`generate_run_actuals`) when it has them.
 *
 * - fixture (GENERATE_FIXTURE=1): no model call, zero tokens and dollars; the time is the step delay times the steps;
 * - at least `actuals.minRuns` recent real brews of the same provider: their 25th to 75th percentiles;
 * - otherwise the per-step defaults of `estimate.json`, priced with its table (`prices`, with source and date).
 *
 * Every number comes from `estimate.json` or the database; nothing is hard-coded here.
 */

const Range = z.strictObject({ low: z.number().nonnegative(), high: z.number().nonnegative() }).refine((r) => r.low <= r.high, 'low must not exceed high');
const Rate = z.strictObject({
  inputUsdPerMTok: z.number().nonnegative(),
  outputUsdPerMTok: z.number().nonnegative(),
  cacheReadUsdPerMTok: z.number().nonnegative(),
  cacheWriteUsdPerMTok: z.number().nonnegative(),
});

const EstimateConfigSchema = z
  .strictObject({
    note: z.string(),
    steps: z.record(z.string(), z.strictObject({ tokens: Range, minutes: Range, webSearches: Range })),
    outputShare: z.number().min(0).max(1),
    actuals: z.strictObject({ window: z.number().int().min(1).max(100), minRuns: z.number().int().min(1) }),
    fixture: z.strictObject({ note: z.string(), steps: z.number().int().positive() }),
    prices: z.strictObject({
      source: z.url(),
      asOf: z.iso.date(),
      note: z.string(),
      webSearchUsdPerThousand: z.number().nonnegative(),
      fallbackModel: z.string().min(1),
      aliases: z.record(z.string(), z.string()),
      models: z.record(z.string(), Rate),
    }),
  })
  .superRefine((c, ctx) => {
    const keys = Object.keys(c.steps);
    if (JSON.stringify(keys) !== JSON.stringify(MODEL_STEP_KEYS))
      ctx.addIssue({ code: 'custom', path: ['steps'], message: `steps must be ${MODEL_STEP_KEYS.join(', ')} in order` });
    if (!c.prices.models[c.prices.fallbackModel]) ctx.addIssue({ code: 'custom', path: ['prices', 'fallbackModel'], message: 'fallbackModel has no price' });
    for (const [alias, target] of Object.entries(c.prices.aliases))
      if (!c.prices.models[target]) ctx.addIssue({ code: 'custom', path: ['prices', 'aliases', alias], message: 'alias of a model with no price' });
  });
export type EstimateConfig = z.infer<typeof EstimateConfigSchema>;
export type Rate = z.infer<typeof Rate>;

export const parseEstimateConfig = (raw: unknown): EstimateConfig => EstimateConfigSchema.parse(raw);
/** `estimate.json`, parsed once. */
export const ESTIMATE_CONFIG: EstimateConfig = parseEstimateConfig(estimateJson);

export interface NumberRange {
  readonly low: number;
  readonly high: number;
}

/** The recent real brews of one provider (`generate_run_actuals`, data-access `GenerateRunActuals`). */
export interface GenerateActuals {
  readonly runs: number;
  readonly tokens: { readonly p25: number; readonly p75: number };
  readonly usd: { readonly p25: number; readonly p75: number };
  readonly durationMs: { readonly p25: number; readonly p75: number };
}

export type EstimateBasis = 'fixture' | 'recent' | 'defaults';

/** Contract `GenerateEstimate`. */
export interface GenerateEstimate {
  readonly minutes: NumberRange;
  readonly tokens: NumberRange;
  readonly usd: NumberRange;
  readonly provider: AiProvider;
  /** True on claude-cli: the brew runs on the Claude plan; the dollars are the API-equivalent, not a bill. */
  readonly coveredByPlan: boolean;
  readonly basis: EstimateBasis;
  /** Recent brews the figures come from (basis `recent`), else 0. */
  readonly runs: number;
  /** The model the dollars are priced for; null for the fixture. */
  readonly model: string | null;
  readonly prices: { readonly source: string; readonly asOf: string };
}

/** The provider and the primary model of a generate job, read without its key or token. Malformed: `AiConfigError`. */
export interface GenerateModelSetting {
  readonly provider: AiProvider;
  readonly model: string;
}

const pick = (schema: z.ZodObject, env: Readonly<Record<string, string | undefined>>) => {
  const r = schema.safeParse(Object.fromEntries(Object.keys(schema.shape).map((k) => [k, env[k]])));
  if (!r.success) throw new AiConfigError(r.error.issues.map((i) => i.message));
  return r.data as Record<string, unknown>;
};

export function generateModelSetting(env: Readonly<Record<string, string | undefined>>): GenerateModelSetting {
  const or = pick(OpenRouterEnvSchema, env);
  const provider = or.AI_PROVIDER as AiProvider;
  if (provider === 'claude-cli') return { provider, model: String(pick(ClaudeCliEnvSchema, env).CLAUDE_CLI_MODEL) };
  if (provider === 'openrouter') return { provider, model: String(or.OPENROUTER_MODEL) };
  return { provider, model: String(pick(AiEnvSchema.pick({ AI_MODEL: true }), env).AI_MODEL) };
}

/** GENERATE_FIXTURE=1 (or true / yes): the recorded fixture answers (the worker's rule). */
export const generateFixtureEnabled = (env: Readonly<Record<string, string | undefined>>): boolean =>
  ['1', 'true', 'yes'].includes((env.GENERATE_FIXTURE ?? '').trim().toLowerCase());

/** GENERATE_STEP_DELAY_MS as whole milliseconds; anything else is 0. */
export const generateStepDelayMs = (env: Readonly<Record<string, string | undefined>>): number => {
  const raw = (env.GENERATE_STEP_DELAY_MS ?? '').trim();
  return /^\d+$/.test(raw) ? Number(raw) : 0;
};

/**
 * The price table key of a model id: an alias (`opus`), an OpenRouter slug (`anthropic/claude-sonnet-5.5`), a dated id
 * (`claude-haiku-4-5-20251001`) or a `[1m]` suffix all resolve; an unknown model is priced as `fallbackModel`.
 */
export function priceKey(model: string, config: EstimateConfig = ESTIMATE_CONFIG): string {
  const p = config.prices;
  let id = model.trim().toLowerCase().replace(/^[a-z0-9-]+\//, '').replace(/\[.*\]$/, '').replace(/:.*$/, '');
  id = p.aliases[id] ?? id;
  if (p.models[id]) return id;
  id = id.replace(/\./g, '-').replace(/-\d{8}$/, '');
  if (p.models[id]) return id;
  return p.fallbackModel;
}

export const rateOf = (model: string, config: EstimateConfig = ESTIMATE_CONFIG): Rate => config.prices.models[priceKey(model, config)]!;

const MILLION = 1_000_000;
const THOUSAND = 1_000;

/** API-list USD of one call's token counts on `model`. */
export function usdOfUsage(model: string, u: StepUsage, config: EstimateConfig = ESTIMATE_CONFIG): number {
  const r = rateOf(model, config);
  return (
    (u.inputTokens * r.inputUsdPerMTok +
      u.outputTokens * r.outputUsdPerMTok +
      u.cacheReadInputTokens * r.cacheReadUsdPerMTok +
      u.cacheCreationInputTokens * r.cacheWriteUsdPerMTok) /
    MILLION
  );
}

export const tokensOfUsage = (u: StepUsage): number => u.inputTokens + u.outputTokens + u.cacheCreationInputTokens + u.cacheReadInputTokens;

/** What a finished brew's calls took: tokens, and USD as the provider reported it (the CLI's cost) or priced here. */
export function generateRunTotals(calls: readonly Pick<StepCall, 'model' | 'usage' | 'costUsd'>[], config: EstimateConfig = ESTIMATE_CONFIG): {
  calls: number;
  tokens: number;
  usd: number;
} {
  let tokens = 0;
  let usd = 0;
  for (const c of calls) {
    tokens += tokensOfUsage(c.usage);
    usd += c.costUsd ?? usdOfUsage(c.model, c.usage, config);
  }
  return { calls: calls.length, tokens, usd: Math.round(usd * 10_000) / 10_000 };
}

const cents = (r: NumberRange): NumberRange => ({ low: Math.floor(r.low * 100) / 100, high: Math.ceil(r.high * 100) / 100 });
const wholeMinutes = (r: NumberRange): NumberRange => ({ low: Math.floor(r.low), high: Math.max(Math.ceil(r.high), Math.floor(r.low)) });
const kTokens = (r: NumberRange): NumberRange => ({ low: Math.round(r.low / THOUSAND) * THOUSAND, high: Math.round(r.high / THOUSAND) * THOUSAND });

export interface EstimateInput {
  readonly setting: GenerateModelSetting;
  /** GENERATE_FIXTURE: the recorded draft answers. */
  readonly fixture: boolean;
  /** GENERATE_STEP_DELAY_MS (the fixture's pace). */
  readonly stepDelayMs: number;
  /** Recent real brews of `setting.provider`; null when not known. */
  readonly actuals: GenerateActuals | null;
  readonly config?: EstimateConfig;
}

export function estimateGenerate(input: EstimateInput): GenerateEstimate {
  const config = input.config ?? ESTIMATE_CONFIG;
  const { provider } = input.setting;
  const base = { provider, coveredByPlan: provider === 'claude-cli', prices: { source: config.prices.source, asOf: config.prices.asOf } };
  if (input.fixture) {
    const minutes = (input.stepDelayMs * config.fixture.steps) / 60_000;
    return {
      ...base,
      basis: 'fixture',
      runs: 0,
      model: null,
      minutes: { low: Math.floor(minutes), high: Math.max(1, Math.ceil(minutes)) },
      tokens: { low: 0, high: 0 },
      usd: { low: 0, high: 0 },
    };
  }
  const model = priceKey(input.setting.model, config);
  const a = input.actuals;
  if (a !== null && a.runs >= config.actuals.minRuns) {
    return {
      ...base,
      basis: 'recent',
      runs: a.runs,
      model,
      minutes: wholeMinutes({ low: a.durationMs.p25 / 60_000, high: a.durationMs.p75 / 60_000 }),
      tokens: kTokens({ low: a.tokens.p25, high: a.tokens.p75 }),
      usd: cents({ low: a.usd.p25, high: a.usd.p75 }),
    };
  }
  const steps = Object.values(config.steps);
  const sum = (f: (s: (typeof steps)[number]) => number): number => steps.reduce((t, s) => t + f(s), 0);
  const tokens = { low: sum((s) => s.tokens.low), high: sum((s) => s.tokens.high) };
  const searches = { low: sum((s) => s.webSearches.low), high: sum((s) => s.webSearches.high) };
  const priced = (total: number, n: number): number => {
    const out = total * config.outputShare;
    const usage: StepUsage = { inputTokens: total - out, outputTokens: out, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 };
    return usdOfUsage(model, usage, config) + (n * config.prices.webSearchUsdPerThousand) / THOUSAND;
  };
  return {
    ...base,
    basis: 'defaults',
    runs: a?.runs ?? 0,
    model,
    minutes: wholeMinutes({ low: sum((s) => s.minutes.low), high: sum((s) => s.minutes.high) }),
    tokens: kTokens(tokens),
    usd: cents({ low: priced(tokens.low, searches.low), high: priced(tokens.high, searches.high) }),
  };
}

/** The middle of the time range, in minutes (the brewing ETA before any step is done). */
export const estimateMidpointMinutes = (e: Pick<GenerateEstimate, 'minutes'>): number => (e.minutes.low + e.minutes.high) / 2;
