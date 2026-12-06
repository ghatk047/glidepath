import { useEffect, useState } from 'react';
import { ApiError, type FootprintToday, type LocationPlanParams, type ScenarioId, type TenantSlug } from '@glidepath/api-contract';
import { useApiClient } from '../../../data';

export interface TodayState {
  today: FootprintToday | null;
  error: string | null;
}

/**
 * Today's heads by role family and location, read by tier 2 from the scenario's own cells (and the family split the person
 * chose). Read again when the scenario or the split changes; the last answer stays on screen meanwhile.
 */
export function useFootprintToday(tenant: TenantSlug, scenarioId: string, split: LocationPlanParams['split']): TodayState {
  const api = useApiClient();
  const [today, setToday] = useState<FootprintToday | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify(split ?? null);
  useEffect(() => {
    let live = true;
    api
      .footprintToday({ params: { tenant }, body: { scenarioId: scenarioId as ScenarioId, ...(split === undefined ? {} : { split }) } })
      .then((t) => {
        if (!live) return;
        setToday(t);
        setError(null);
      })
      .catch((e: unknown) => live && setError(e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : 'Today could not be read'));
    return () => {
      live = false;
    };
    // `key` stands for the split's content
  }, [api, tenant, scenarioId, key]);
  return { today, error };
}
