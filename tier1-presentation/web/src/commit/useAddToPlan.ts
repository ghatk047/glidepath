import { useCallback, useState } from 'react';
import { ApiError, ClientRequestId, type JobId, type SolverApplyResponse, type TenantSlug } from '@glidepath/api-contract';
import { dataKeys, invalidateForChangeset, useApiClient, useServerState } from '../data';

export type AddToPlanOutcome =
  | { ok: true; response: SolverApplyResponse }
  | { ok: false; /** The plan moved since the run: run the study again. */ conflict: boolean; detail: string };

export interface AddToPlan {
  busy: boolean;
  /** Writes a finished run's moves into the caller's own draft (`POST solver-runs/:id/apply`); never throws. */
  add(runId: JobId | string): Promise<AddToPlanOutcome>;
}

/**
 * "Add to plan" (STU-01): the one way a solver run reaches the plan from the screen. The write, the fork of a locked
 * preset and the 409 on a moved plan are tier 2's; this only sends the intent and refreshes what the write changed.
 */
export function useAddToPlan(tenant: TenantSlug): AddToPlan {
  const api = useApiClient();
  const serverState = useServerState();
  const [busy, setBusy] = useState(false);
  const add = useCallback(
    async (runId: JobId | string): Promise<AddToPlanOutcome> => {
      setBusy(true);
      try {
        const response = await api.solverRunApply({
          params: { tenant, id: runId as JobId },
          body: { clientRequestId: ClientRequestId.parse(globalThis.crypto.randomUUID()) },
        });
        await invalidateForChangeset(serverState, tenant, {
          scenarioId: response.scenarioId,
          ...(response.forkedFrom ? { forkedFrom: response.forkedFrom } : {}),
        });
        void serverState.invalidate(dataKeys.scenarios(tenant), { exact: true });
        return { ok: true, response };
      } catch (e) {
        if (e instanceof ApiError) return { ok: false, conflict: e.status === 409, detail: e.problem.detail };
        return { ok: false, conflict: false, detail: e instanceof Error ? e.message : String(e) };
      } finally {
        setBusy(false);
      }
    },
    [api, serverState, tenant],
  );
  return { busy, add };
}
