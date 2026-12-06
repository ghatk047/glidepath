import { useEffect, useState } from 'react';
import type { RobustSet, ScenarioId, TenantSlug } from '@glidepath/api-contract';
import { useApiClient } from '../../data';

/**
 * RMO-11: the worst-case families this tenant's model has (`GET quant/robust-set`), with their default reach and Γ, so the
 * chips draw before any run. Read once per scenario, only once `enabled` (the user opened the worst-case mode).
 */
export function useRobustSet(tenant: TenantSlug, scenarioId: ScenarioId, enabled: boolean): RobustSet | null {
  const api = useApiClient();
  const key = `${tenant}|${scenarioId}`;
  const [held, setHeld] = useState<{ key: string; set: RobustSet } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    api
      .quantRobustSet({ params: { tenant }, query: { scenarioId } })
      .then((set) => live && setHeld({ key, set }))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [api, tenant, scenarioId, key, enabled]);
  return held && held.key === key ? held.set : null;
}
