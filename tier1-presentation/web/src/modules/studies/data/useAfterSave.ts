import { useCallback } from 'react';
import type { StudyImportApplyResponse, StudyTile, TenantSlug } from '@glidepath/api-contract';
import { useForkNavigation } from '../../../commit';
import { dataKeys, invalidateForChangeset, useServerState } from '../../../data';
import type { Participation } from './useParticipation';
import { useRunStudy } from './useRunStudy';

export type AfterSave = 'done' | 'planned' | 'failed';

/**
 * What follows any save of study data (upload or a typed figure): reload what changed, then re-run. A study in the plan
 * is re-run and re-applied by tier 2 (the switch's own call); one that is off is only re-run.
 */
export function useAfterSave(tenant: TenantSlug, scenarioId: string, tile: StudyTile, inPlan: boolean, participation: Participation) {
  const serverState = useServerState();
  const follow = useForkNavigation();
  const run = useRunStudy(tenant);
  return useCallback(
    async (res: StudyImportApplyResponse): Promise<AfterSave> => {
      await invalidateForChangeset(serverState, tenant, { scenarioId: res.scenarioId, ...(res.forkedFrom ? { forkedFrom: res.forkedFrom } : {}) });
      // inventory is shared by every scenario of the tenant
      void serverState.invalidate(['t', tenant, 'scenario']);
      void serverState.invalidate(dataKeys.inventory(tenant), { exact: true });
      let outcome: AfterSave = 'done';
      try {
        if (tile.available && inPlan) outcome = (await participation.set(tile.study, true, res.scenarioId)).ok ? 'planned' : 'failed';
        else if (tile.available) await run(tile, res.scenarioId);
      } catch {
        outcome = 'failed';
      }
      if (res.scenarioId !== scenarioId) follow(res.scenarioId);
      return outcome;
    },
    [serverState, tenant, scenarioId, tile, inPlan, participation, run, follow],
  );
}
