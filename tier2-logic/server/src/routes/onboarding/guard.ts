import { problemTypes } from '@glidepath/api-contract';
import type { MiddlewareHandler } from 'hono';
import { ApiError } from '../../app/problem';
import type { AppEnv } from '../../app/tenant';

/** The tenant routes that answer while a tenant is brewing or failed: its status, the retry, and its invites. */
const OPEN_WHILE_BREWING = /^\/api\/t\/[^/]+\/(?:status|status\/retry|invites)\/?$/;

/**
 * Mount on `/api/t/:tenant/*` after the tenant middleware (ONB-03): while the tenant's model data is still being brewed
 * (or its brew failed) every route but `status`, `status/retry` and `invites` answers 409 `tenantBrewing`, so no
 * request reads or writes a half-built model. The lifecycle comes with the membership; a membership without one is
 * `ready`.
 */
export function tenantBrewingGuard(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const lifecycle = c.get('tenant')?.lifecycle;
    if ((lifecycle === 'brewing' || lifecycle === 'failed') && !OPEN_WHILE_BREWING.test(c.req.path)) {
      throw new ApiError({
        status: 409,
        title: 'Tenant is not ready',
        detail:
          lifecycle === 'brewing'
            ? 'This tenant is still being set up. Follow its progress on the status page and come back when it is ready.'
            : 'The setup of this tenant failed. An owner can retry it from the status page.',
        type: problemTypes.tenantBrewing,
      });
    }
    await next();
  };
}
