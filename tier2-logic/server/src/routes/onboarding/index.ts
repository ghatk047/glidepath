import type { Hono } from 'hono';
import type { AppEnv } from '../../app/tenant';
import type { OnboardingRoutesDeps } from './context';
import { registerCreateRoutes } from './create';
import { registerEstimateRoute } from './estimate';
import { registerInviteRoutes } from './invites';
import { registerStatusRoutes } from './status';

export type { OnboardingDeps, OnboardingRoutesDeps } from './context';
export { ESTIMATE_TTL_MS, brewEtaMinutes, createBrewEstimator } from './estimate';
export type { BrewEstimator, BrewEstimatorOptions } from './estimate';
export { DETECT_TIMEOUT_MS, createIndustryDetector, detectFromKeywords, detectFromModel, detectStep } from './detect';
export type { DetectorOptions, IndustryDetector } from './detect';
export { brewingProblem, openWhileBrewing, tenantBrewingGuard } from './guard';
export { DETECT_SIGNED_OUT_MAX, DETECT_SIGNED_OUT_WINDOW_MS, clientAddress, createRateLimiter } from './rate-limit';
export type { RateLimiter, RateLimiterOptions } from './rate-limit';
export { KEYWORDS_FILE, KeywordTable, loadKeywordTable, matchKeywords } from './keywords';
export { slugBase, slugCandidates } from './slug';

/**
 * Onboarding routes (ONB-03): `POST /api/onboarding`, `POST /api/onboarding/detect`, `GET /api/onboarding/estimate`, `GET /api/t/:tenant/status`,
 * `POST /api/t/:tenant/status/retry`, `GET/POST /api/t/:tenant/invites`, `POST /api/invites/accept`. The tenant routes
 * mount after the tenant middleware (and `tenantBrewingGuard`, which leaves these three, and the bundle for an owner,
 * open while a tenant brews); the others authenticate themselves, outside any tenant.
 */
export function registerOnboardingRoutes(app: Hono<AppEnv>, deps: OnboardingRoutesDeps): void {
  registerCreateRoutes(app, deps);
  registerEstimateRoute(app, deps);
  registerStatusRoutes(app, deps);
  registerInviteRoutes(app, deps);
}
