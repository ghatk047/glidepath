import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, ClientRequestId, ContractError, type JobId, type ScenarioId, type StudyId, type StudyParticipationResponse, type TenantSlug } from '@glidepath/api-contract';
import { useForkNavigation } from '../../../commit';
import { dataKeys, invalidateForChangeset, useApiClient, useServerState } from '../../../data';
import { PLAN } from './copy';

/** How often a queued study run is read again (ms). */
export const RUN_POLL_MS = 1000;
/** Queued answers followed before giving up (each waits for its run). */
const MAX_ROUNDS = 5;

export type ParticipationOutcome = { ok: true; response: StudyParticipationResponse } | { ok: false; detail: string };

export interface Participation {
  /** `busy`: the request is out. `running`: tier 2 queued a run; this asks again when it is done. */
  pending: Readonly<Partial<Record<StudyId, 'busy' | 'running'>>>;
  problem: Readonly<Partial<Record<StudyId, string>>>;
  /** Puts a study in or out of the plan of `at` (default the screen's scenario); never throws. */
  set(study: StudyId, on: boolean, at?: string): Promise<ParticipationOutcome>;
}

/**
 * The "In plan" switch (UAT-10). Tier 2 decides what happens (run, apply, restore, fork); this sends the intent, waits
 * for a queued run, and follows the draft tier 2 wrote into. Held at module level so it survives moving between screens.
 */
export function useParticipation(tenant: TenantSlug, scenarioId: string): Participation {
  const api = useApiClient();
  const serverState = useServerState();
  const follow = useForkNavigation();
  const [pending, setPending] = useState<Participation['pending']>({});
  const [problem, setProblem] = useState<Participation['problem']>({});
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const set = useCallback(
    async (study: StudyId, on: boolean, at?: string): Promise<ParticipationOutcome> => {
      let sid = (at ?? scenarioId) as ScenarioId;
      const mark = (state: 'busy' | 'running' | undefined) => setPending((p) => ({ ...p, [study]: state }));
      const wait = () => new Promise((r) => setTimeout(r, RUN_POLL_MS));
      const finished = async (runId: JobId) => {
        for (;;) {
          await wait();
          if (!alive.current) throw new Error(PLAN.unfinished);
          const run = await api.solverRunGet({ params: { tenant, id: runId } });
          if (run.status === 'done') return;
          if (run.status === 'failed' || run.status === 'cancelled') throw new Error(PLAN.unfinished);
        }
      };
      /** The run a queued answer without a body left on the tile. */
      const queued = async (): Promise<JobId> => {
        const tile = (await api.studiesView({ params: { tenant }, query: { scenarioId: sid } })).tiles.find((t) => t.study === study);
        const id = tile?.participation?.runId ?? tile?.run?.runId;
        if (!id) throw new Error(PLAN.unfinished);
        return id;
      };
      mark('busy');
      setProblem((p) => ({ ...p, [study]: undefined }));
      try {
        for (let round = 0; round < MAX_ROUNDS; round += 1) {
          let runId: JobId;
          try {
            const response = await api.studyParticipation({
              params: { tenant, study },
              body: { scenarioId: sid, on, clientRequestId: ClientRequestId.parse(globalThis.crypto.randomUUID()) },
            });
            sid = response.scenarioId;
            await invalidateForChangeset(serverState, tenant, { scenarioId: sid, ...(response.forkedFrom ? { forkedFrom: response.forkedFrom } : {}) });
            if (response.state !== 'running' || response.runId === null) {
              if (sid !== scenarioId && alive.current) follow(sid);
              return { ok: true, response };
            }
            runId = response.runId;
          } catch (e) {
            // a 202 answer is "queued": the typed client only knows the route's 200
            if (!(e instanceof ContractError && e.part === 'status' && e.detail.endsWith('got 202'))) throw e;
            runId = await queued();
          }
          mark('running');
          await serverState.invalidate(dataKeys.studies(tenant, sid));
          await finished(runId);
        }
        throw new Error(PLAN.unfinished);
      } catch (e) {
        const detail = e instanceof ApiError ? (e.status === 409 ? PLAN.moved : e.problem.detail) : e instanceof Error ? e.message : PLAN.unfinished;
        setProblem((p) => ({ ...p, [study]: detail }));
        return { ok: false, detail };
      } finally {
        mark(undefined);
      }
    },
    [api, serverState, follow, tenant, scenarioId],
  );

  return { pending, problem, set };
}
