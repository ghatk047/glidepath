import { problemTypes } from '@glidepath/api-contract';
import type { MembershipRole, TenantLifecycle } from '@glidepath/api-contract';
import type { MiddlewareHandler } from 'hono';
import { ApiError } from '../../app/problem';
import type { AppEnv } from '../../app/tenant';

/** The tenant routes that answer while a tenant is brewing or failed: its status, the retry, and its invites. */
const OPEN_WHILE_BREWING = /^\/api\/t\/[^/]+\/(?:status|status\/retry|invites)\/?$/;

/**
 * TEN-04: the tenant bundle (`GET/POST /api/t/:tenant/data/bundle`) also answers an owner while the tenant brews or
 * failed, so a fresh tenant can be filled by importing a bundle instead of waiting for the LLM. A successful import
 * makes the tenant ready (routes/tenancy). Other roles still get the 409.
 */
const OWNER_OPEN_WHILE_BREWING = /^\/api\/t\/[^/]+\/data\/bundle\/?$/;
const OWNER_OPEN_METHODS: readonly string[] = ['GET', 'HEAD', 'POST'];

/** TEN-05: any member may delete a company, a half-built or failed one included (`auth/guard.ts` lets viewers too). */
export const DELETION_PATH = /^\/api\/t\/[^/]+\/deletion\/?$/;

/**
 * The 409 `tenantBrewing` problem for a tenant whose model data is not ready (`brewing` or `failed`), else null. One
 * answer for every way into a tenant: the `/api/t/:tenant/*` guard below, the WS session handshake and the AI routes,
 * which name their tenant in the query or the body. Only ever asked after the caller's membership is established, so
 * a non-member still gets the 404 of an unknown tenant and learns nothing of its lifecycle.
 */
export function brewingProblem(lifecycle: TenantLifecycle | undefined): ApiError | null {
  if (lifecycle !== 'brewing' && lifecycle !== 'failed') return null;
  return new ApiError({
    status: 409,
    title: 'Tenant is not ready',
    detail:
      lifecycle === 'brewing'
        ? 'This tenant is still being set up. Follow its progress on the status page and come back when it is ready.'
        : 'The setup of this tenant failed. An owner can retry it from the status page.',
    type: problemTypes.tenantBrewing,
  });
}

/** Whether a request to a brewing or failed tenant may go on: status, retry and invites; the bundle for an owner. */
export function openWhileBrewing(path: string, method: string, role: MembershipRole | undefined): boolean {
  if (OPEN_WHILE_BREWING.test(path) || DELETION_PATH.test(path)) return true;
  return role === 'owner' && OWNER_OPEN_METHODS.includes(method.toUpperCase()) && OWNER_OPEN_WHILE_BREWING.test(path);
}

/**
 * Mount on `/api/t/:tenant/*` after the tenant middleware (ONB-03): while the tenant's model data is still being brewed
 * (or its brew failed) every route but `status`, `status/retry` and `invites` (and the bundle, for an owner) answers
 * 409 `tenantBrewing`, so no request reads or writes a half-built model. The lifecycle comes with the membership; a
 * membership without one is `ready`.
 */
export function tenantBrewingGuard(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const tenant = c.get('tenant');
    const problem = brewingProblem(tenant?.lifecycle);
    if (problem && !openWhileBrewing(c.req.path, c.req.method, tenant?.role)) throw problem;
    await next();
  };
}
