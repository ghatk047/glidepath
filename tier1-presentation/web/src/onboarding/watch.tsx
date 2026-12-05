import { useEffect } from 'react';
import { useStore } from 'zustand';
import { useNavigate } from '@tanstack/react-router';
import { useServerState, useTenants } from '../data';
import { isTenantBrewing, notReady } from './resolve';

/**
 * Sends a tenant screen to `/:tenant/brewing` while the tenant is not ready (ONB-07): when tier 2's
 * tenant list says `brewing` / `failed`, or any of the tenant's queries answered 409 `tenantBrewing`.
 * Only settled answers count (not one being refetched or invalidated), so a tenant that just turned
 * ready never bounces back on a cached row.
 */
export function useBrewingRedirect(tenant: string): void {
  const serverState = useServerState();
  const navigate = useNavigate();
  const tenants = useTenants();
  const row = tenants.data?.tenants.find((t) => t.slug === tenant);
  const fromList = notReady(row) !== null && !tenants.isFetching && !tenants.isStale;
  const fromError = useStore(serverState.store, (s) =>
    Object.values(s.entries).some(
      (e) =>
        e.key[0] === 't' &&
        e.key[1] === tenant &&
        !e.fetching &&
        !e.invalidated &&
        isTenantBrewing(e.error),
    ),
  );
  const go = fromList || fromError;
  useEffect(() => {
    if (go) void navigate({ to: '/$tenant/brewing', params: { tenant }, replace: true });
  }, [go, navigate, tenant]);
}

/** `useBrewingRedirect` as an element, for screens that mount it beside their content. */
export function BrewingWatch({ tenant }: { tenant: string }) {
  useBrewingRedirect(tenant);
  return null;
}
