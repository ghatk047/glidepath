import { describe, expect, it } from 'vitest';
import { AiConfigError } from '../config';
import {
  ESTIMATE_CONFIG,
  estimateGenerate,
  estimateMidpointMinutes,
  generateFixtureEnabled,
  generateModelSetting,
  generateRunTotals,
  generateStepDelayMs,
  parseEstimateConfig,
  priceKey,
  usdOfUsage,
} from './estimate';
import estimateJson from './estimate.json';

const cli = { provider: 'claude-cli', model: 'claude-opus-5-5' } as const;
const usage = (i: number, o: number, r = 0, w = 0) => ({ inputTokens: i, outputTokens: o, cacheReadInputTokens: r, cacheCreationInputTokens: w });

describe('NXT-06 estimate registry (estimate.json)', () => {
  it('parses; steps are the six model steps; prices carry a source and an as-of date', () => {
    expect(Object.keys(ESTIMATE_CONFIG.steps)).toEqual(['profile', 'baseline', 'org', 'vendors', 'drivers', 'levers']);
    expect(ESTIMATE_CONFIG.prices.source).toMatch(/^https:\/\/platform\.claude\.com\//);
    expect(ESTIMATE_CONFIG.prices.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('refuses a broken registry (step list, unpriced alias or fallback, low above high)', () => {
    const bad = (patch: (j: typeof estimateJson) => unknown) => () => parseEstimateConfig(patch(structuredClone(estimateJson)));
    expect(bad((j) => ({ ...j, steps: { profile: j.steps.profile } }))).toThrow();
    expect(bad((j) => ({ ...j, prices: { ...j.prices, aliases: { opus: 'claude-nope' } } }))).toThrow(/alias/);
    expect(bad((j) => ({ ...j, prices: { ...j.prices, fallbackModel: 'claude-nope' } }))).toThrow(/fallbackModel/);
    expect(bad((j) => ({ ...j, steps: { ...j.steps, levers: { ...j.steps.levers, minutes: { low: 5, high: 1 } } } }))).toThrow();
  });
});

describe('prices', () => {
  it('resolves full ids, aliases, OpenRouter slugs, dated ids and unknown models (fallback)', () => {
    expect(priceKey('claude-opus-5-5')).toBe('claude-opus-5-5');
    expect(priceKey('opus')).toBe('claude-opus-5-5');
    expect(priceKey('anthropic/claude-sonnet-5.5')).toBe('claude-sonnet-5-5');
    expect(priceKey('claude-haiku-4-5-20251001')).toBe('claude-haiku-4-5');
    expect(priceKey('claude-opus-5-5[1m]')).toBe('claude-opus-5-5');
    expect(priceKey('openai/gpt-6.2-sol')).toBe(ESTIMATE_CONFIG.prices.fallbackModel);
  });

  it('prices every token kind from the table', () => {
    const r = ESTIMATE_CONFIG.prices.models['claude-opus-5-5']!;
    expect(usdOfUsage('claude-opus-5-5', usage(1_000_000, 1_000_000, 1_000_000, 1_000_000))).toBeCloseTo(
      r.inputUsdPerMTok + r.outputUsdPerMTok + r.cacheReadUsdPerMTok + r.cacheWriteUsdPerMTok,
      9,
    );
  });

  it("a brew's totals: tokens of every kind; the provider's own cost when given, else priced", () => {
    const t = generateRunTotals([
      { model: 'claude-opus-5-5', usage: usage(100_000, 10_000, 5_000, 1_000), costUsd: 1.5 },
      { model: 'claude-sonnet-5-5', usage: usage(1_000_000, 0) },
    ]);
    expect(t).toEqual({ calls: 2, tokens: 1_116_000, usd: 1.5 + ESTIMATE_CONFIG.prices.models['claude-sonnet-5-5']!.inputUsdPerMTok });
  });
});

describe('estimateGenerate', () => {
  it('defaults: sums of the per-step figures, priced for the configured model with web searches; covered by the plan on claude-cli', () => {
    const e = estimateGenerate({ setting: cli, fixture: false, stepDelayMs: 0, actuals: null });
    const steps = Object.values(ESTIMATE_CONFIG.steps);
    const sum = (f: (s: (typeof steps)[number]) => number) => steps.reduce((t, s) => t + f(s), 0);
    expect(e).toMatchObject({ provider: 'claude-cli', coveredByPlan: true, basis: 'defaults', runs: 0, model: 'claude-opus-5-5' });
    expect(e.minutes).toEqual({ low: Math.floor(sum((s) => s.minutes.low)), high: Math.ceil(sum((s) => s.minutes.high)) });
    expect(e.tokens).toEqual({ low: sum((s) => s.tokens.low), high: sum((s) => s.tokens.high) });
    const r = ESTIMATE_CONFIG.prices.models['claude-opus-5-5']!;
    const price = (tok: number, n: number) =>
      (tok * (1 - ESTIMATE_CONFIG.outputShare) * r.inputUsdPerMTok + tok * ESTIMATE_CONFIG.outputShare * r.outputUsdPerMTok) / 1e6 +
      (n * ESTIMATE_CONFIG.prices.webSearchUsdPerThousand) / 1000;
    expect(e.usd.low).toBeCloseTo(Math.floor(price(e.tokens.low, sum((s) => s.webSearches.low)) * 100) / 100, 9);
    expect(e.usd.high).toBeCloseTo(Math.ceil(price(e.tokens.high, sum((s) => s.webSearches.high)) * 100) / 100, 9);
    expect(e.usd.low).toBeLessThan(e.usd.high);
    expect(e.prices).toEqual({ source: ESTIMATE_CONFIG.prices.source, asOf: ESTIMATE_CONFIG.prices.asOf });
  });

  it('openrouter and anthropic are not covered by a plan; a cheaper model costs less', () => {
    const or = estimateGenerate({ setting: { provider: 'openrouter', model: 'anthropic/claude-sonnet-5.5' }, fixture: false, stepDelayMs: 0, actuals: null });
    const op = estimateGenerate({ setting: cli, fixture: false, stepDelayMs: 0, actuals: null });
    expect(or).toMatchObject({ coveredByPlan: false, model: 'claude-sonnet-5-5' });
    expect(or.usd.high).toBeLessThan(op.usd.high);
    expect(estimateGenerate({ setting: { provider: 'anthropic', model: 'claude-opus-5-5' }, fixture: false, stepDelayMs: 0, actuals: null }).coveredByPlan).toBe(false);
  });

  it('recent actuals replace the defaults once there are enough runs (25th to 75th percentile)', () => {
    const actuals = { runs: 4, tokens: { p25: 351_234, p75: 498_765 }, usd: { p25: 2.345, p75: 3.456 }, durationMs: { p25: 11.5 * 60_000, p75: 19.2 * 60_000 } };
    expect(estimateGenerate({ setting: cli, fixture: false, stepDelayMs: 0, actuals })).toMatchObject({
      basis: 'recent', runs: 4, minutes: { low: 11, high: 20 }, tokens: { low: 351_000, high: 499_000 }, usd: { low: 2.34, high: 3.46 },
    });
    const few = { ...actuals, runs: ESTIMATE_CONFIG.actuals.minRuns - 1 };
    expect(estimateGenerate({ setting: cli, fixture: false, stepDelayMs: 0, actuals: few })).toMatchObject({ basis: 'defaults', runs: few.runs });
  });

  it('fixture: near-instant, zero tokens and dollars; the time is the step delay times the steps', () => {
    const e = estimateGenerate({ setting: cli, fixture: true, stepDelayMs: 4000, actuals: null });
    expect(e).toMatchObject({ basis: 'fixture', model: null, tokens: { low: 0, high: 0 }, usd: { low: 0, high: 0 }, minutes: { low: 0, high: 1 } });
    expect(estimateGenerate({ setting: cli, fixture: true, stepDelayMs: 60_000, actuals: null }).minutes).toEqual({ low: 8, high: 8 });
    expect(estimateMidpointMinutes(e)).toBe(0.5);
  });
});

describe('settings read from the environment (no key needed)', () => {
  it('provider and model per provider; claude-cli by default', () => {
    expect(generateModelSetting({})).toEqual({ provider: 'claude-cli', model: 'claude-opus-5-5' });
    expect(generateModelSetting({ CLAUDE_CLI_MODEL: 'opus' })).toEqual({ provider: 'claude-cli', model: 'opus' });
    expect(generateModelSetting({ AI_PROVIDER: 'openrouter' })).toEqual({ provider: 'openrouter', model: 'anthropic/claude-sonnet-5.5' });
    expect(generateModelSetting({ AI_PROVIDER: 'anthropic', AI_MODEL: 'claude-opus-5' })).toEqual({ provider: 'anthropic', model: 'claude-opus-5' });
    expect(() => generateModelSetting({ AI_PROVIDER: 'nope' })).toThrow(AiConfigError);
  });

  it('GENERATE_FIXTURE and GENERATE_STEP_DELAY_MS', () => {
    expect(generateFixtureEnabled({ GENERATE_FIXTURE: ' 1 ' })).toBe(true);
    expect(generateFixtureEnabled({ GENERATE_FIXTURE: 'Yes' })).toBe(true);
    expect(generateFixtureEnabled({ GENERATE_FIXTURE: '0' })).toBe(false);
    expect(generateFixtureEnabled({})).toBe(false);
    expect(generateStepDelayMs({ GENERATE_STEP_DELAY_MS: '4000' })).toBe(4000);
    expect(generateStepDelayMs({ GENERATE_STEP_DELAY_MS: 'x' })).toBe(0);
  });
});
