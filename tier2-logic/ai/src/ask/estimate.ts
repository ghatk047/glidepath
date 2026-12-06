import { z } from 'zod';
import type { ClaudeCliConfig, ModelConfig } from '../config';
import estimateJson from './estimate.json';

/**
 * ASK-01: what one ask is expected to take, shown beside the question box: seconds and tokens, low to high. Informational,
 * never a limit. Pure: the caller passes whether the recorded replies answer and the user's recent real asks.
 *
 * - fixture (AI_ASK_FIXTURES=1): no model call, no tokens;
 * - at least `actuals.minRuns` recent real asks of the same provider: their 25th to 75th percentiles;
 * - otherwise the defaults of `estimate.json`.
 */

const Range = z.strictObject({ low: z.number().nonnegative(), high: z.number().nonnegative() }).refine((r) => r.low <= r.high, 'low must not exceed high');
const EstimateConfigSchema = z.strictObject({
  note: z.string(),
  tokens: Range,
  seconds: Range,
  actuals: z.strictObject({ window: z.number().int().min(1).max(100), minRuns: z.number().int().min(1) }),
  fixture: z.strictObject({ note: z.string(), seconds: Range }),
  cli: z.strictObject({ timeoutMs: z.number().int().min(1000), maxTurns: z.number().int().min(2) }),
});
export type AskEstimateConfig = z.infer<typeof EstimateConfigSchema>;
export const parseAskEstimateConfig = (raw: unknown): AskEstimateConfig => EstimateConfigSchema.parse(raw);
export const ASK_ESTIMATE_CONFIG: AskEstimateConfig = parseAskEstimateConfig(estimateJson);

export interface AskRange {
  readonly low: number;
  readonly high: number;
}
export type AskEstimateBasis = 'default' | 'actuals' | 'fixture';
export interface AskEstimate {
  readonly seconds: AskRange;
  readonly tokens: AskRange;
  readonly basis: AskEstimateBasis;
  readonly runs: number;
}

/** What one finished real ask took. */
export interface AskRunFigure {
  readonly tokens: number;
  readonly durationMs: number;
}

/** AI_ASK_FIXTURES=1 (or true / yes): recorded replies answer instead of a model. */
export const askFixturesEnabled = (env: Readonly<Record<string, string | undefined>>): boolean =>
  ['1', 'true', 'yes'].includes((env.AI_ASK_FIXTURES ?? '').trim().toLowerCase());

const percentile = (sorted: readonly number[], p: number): number => {
  if (sorted.length === 0) return 0;
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (i - lo);
};
const spread = (values: readonly number[]): AskRange => {
  const s = [...values].sort((a, b) => a - b);
  return { low: percentile(s, 0.25), high: percentile(s, 0.75) };
};
const roundTo = (r: AskRange, unit: number): AskRange => ({ low: Math.round(r.low / unit) * unit, high: Math.max(Math.round(r.high / unit) * unit, Math.round(r.low / unit) * unit) });

export function estimateAsk(input: { readonly fixture: boolean; readonly runs: readonly AskRunFigure[]; readonly config?: AskEstimateConfig }): AskEstimate {
  const config = input.config ?? ASK_ESTIMATE_CONFIG;
  if (input.fixture) return { basis: 'fixture', runs: 0, seconds: config.fixture.seconds, tokens: { low: 0, high: 0 } };
  const recent = input.runs.slice(0, config.actuals.window);
  if (recent.length >= config.actuals.minRuns) {
    const secs = spread(recent.map((r) => r.durationMs / 1000));
    return {
      basis: 'actuals',
      runs: recent.length,
      seconds: { low: Math.max(1, Math.floor(secs.low)), high: Math.max(Math.ceil(secs.high), Math.max(1, Math.floor(secs.low))) },
      tokens: roundTo(spread(recent.map((r) => r.tokens)), 1000),
    };
  }
  return { basis: 'default', runs: recent.length, seconds: config.seconds, tokens: config.tokens };
}

/**
 * The CLI settings of an ask: the same provider config with the step's own turn limit and wall clock (a mapping step is
 * short; the 15 minutes of a research step would hide a stuck run). Other providers are returned as given.
 */
export function askModelConfig(config: ModelConfig, estimate: AskEstimateConfig = ASK_ESTIMATE_CONFIG): ModelConfig {
  if (config.provider !== 'claude-cli') return config;
  const cli: ClaudeCliConfig = { ...config, timeoutMs: Math.min(config.timeoutMs, estimate.cli.timeoutMs), maxTurns: estimate.cli.maxTurns, retry: { ...config.retry, attempts: 1 } };
  return cli;
}
