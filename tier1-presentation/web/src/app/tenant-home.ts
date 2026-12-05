import { redirect } from '@tanstack/react-router';
import { ApiError, type ApiClient, type Tenant } from '@glidepath/api-contract';
import { isSignedOut } from '../onboarding/auth';
import { isTenantBrewing, openingScenario } from '../onboarding/resolve';

/** What `/:tenant` shows when it does not redirect: the not-found screen (with the viewer's tenants) or "unreachable". */
export type TenantState = { kind: 'not-found'; tenants: readonly Tenant[] } | { kind: 'unreachable' };

/**
 * The loader of `/:tenant`: redirects to the tenant's opening scenario on its Cockpit (as `/` picks it), to its brewing
 * screen while it brews, or to the landing when signed out; a tenant tier 2 does not know for the viewer (404) answers
 * the not-found state with the viewer's own tenants.
 */
export async function tenantHomeLoader(client: Pick<ApiClient, 'scenarios' | 'tenants'>, tenant: string): Promise<TenantState> {
  let scenario: string | null;
  try {
    scenario = await openingScenario(client, tenant);
  } catch (e) {
    if (isTenantBrewing(e)) throw redirect({ to: '/$tenant/brewing', params: { tenant }, replace: true });
    if (isSignedOut(e)) throw redirect({ to: '/welcome', replace: true });
    if (e instanceof ApiError && e.status === 404) {
      const tenants = await client.tenants().then(
        (r) => r.tenants,
        () => [],
      );
      return { kind: 'not-found', tenants };
    }
    return { kind: 'unreachable' };
  }
  if (scenario === null) return { kind: 'unreachable' };
  throw redirect({
    to: '/$tenant/$scenario/$module',
    params: { tenant, scenario, module: 'cockpit' },
    replace: true,
  });
}
