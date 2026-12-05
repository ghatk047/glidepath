import {
  DEFAULT_AI_PROVIDER,
  ESTIMATE_CONFIG,
  estimateGenerate,
  estimateMidpointMinutes,
  generateFixtureEnabled,
  generateModelSetting,
  generateStepDelayMs,
  type GenerateActuals,
  type GenerateEstimate,
  type GenerateModelSetting,
} from '@glidepath/ai';
import type { Hono } from 'hono';
import { ApiError } from '../../app/problem';
import type { AppEnv } from '../../app/tenant';
import type { OnboardingRoutesDeps } from './context';

/**
 * NXT-06: the brew estimate before Create. The numbers come from `@glidepath/ai` (`estimate.json` and, once real brews
 * exist, their recorded actuals through `generate_run_actuals`); this module only wires settings and the database in,
 * caches the answer briefly (the wizard and every brewing status poll ask) and serves it.
 */

export interface BrewEstimator {
  estimate(): Promise<GenerateEstimate>;
}

/** How long one estimate is reused (the actuals change only when a brew finishes). */
export const ESTIMATE_TTL_MS = 60_000;

export interface BrewEstimatorOptions {
  /** AI_PROVIDER, the provider's model, GENERATE_FIXTURE, GENERATE_STEP_DELAY_MS (no key or token is read). */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Recent real brews of a provider (data-access `generateRunActuals`); null: none known. */
  readonly actuals: (provider: string, limit: number) => Promise<GenerateActuals | null>;
  readonly now?: () => number;
  readonly ttlMs?: number;
  readonly log?: (msg: string, fields?: Record<string, unknown>) => void;
}

export function createBrewEstimator(o: BrewEstimatorOptions): BrewEstimator {
  const now = o.now ?? Date.now;
  const ttl = o.ttlMs ?? ESTIMATE_TTL_MS;
  let setting: GenerateModelSetting;
  try {
    setting = generateModelSetting(o.env);
  } catch (err) {
    o.log?.('AI setting is not valid: the brew estimate uses the default provider', { err: err instanceof Error ? err.message : String(err) });
    setting = generateModelSetting({ AI_PROVIDER: DEFAULT_AI_PROVIDER });
  }
  const fixture = generateFixtureEnabled(o.env);
  const stepDelayMs = generateStepDelayMs(o.env);
  let cached: { at: number; value: Promise<GenerateEstimate> } | null = null;

  const compute = async (): Promise<GenerateEstimate> => {
    let actuals: GenerateActuals | null = null;
    if (!fixture) {
      try {
        actuals = await o.actuals(setting.provider, ESTIMATE_CONFIG.actuals.window);
      } catch (err) {
        o.log?.('brew actuals could not be read: the estimate uses its defaults', { err: err instanceof Error ? err.message : String(err) });
      }
    }
    return estimateGenerate({ setting, fixture, stepDelayMs, actuals });
  };

  return {
    estimate() {
      const t = now();
      if (cached === null || t - cached.at >= ttl) {
        const value = compute();
        cached = { at: t, value };
        value.catch(() => (cached = null));
      }
      return cached.value;
    },
  };
}

/**
 * Minutes a brew is expected to take before any of its steps is done: GENERATE_ETA_MIN when it is set (`etaMin`),
 * else the midpoint of the estimate, else `fallback`.
 */
export async function brewEtaMinutes(deps: Pick<OnboardingRoutesDeps, 'generateEtaMin' | 'estimator'>, fallback: number): Promise<number> {
  if (deps.generateEtaMin !== undefined) return deps.generateEtaMin;
  if (!deps.estimator) return fallback;
  try {
    return estimateMidpointMinutes(await deps.estimator.estimate());
  } catch {
    return fallback;
  }
}

/** `GET /api/onboarding/estimate`: signed in, or signed out with open sign-up (the wizard's review step), as detect. */
export function registerEstimateRoute(app: Hono<AppEnv>, deps: OnboardingRoutesDeps): void {
  app.get('/api/onboarding/estimate', async (c) => {
    const userId = await deps.authenticate(c);
    if (userId === null && deps.openSignup !== true) throw ApiError.unauthenticated();
    if (!deps.estimator) throw new ApiError({ status: 503, title: 'Service unavailable', detail: 'No brew estimate is configured.' });
    c.header('cache-control', 'private, no-store');
    return c.json(await deps.estimator.estimate());
  });
}
