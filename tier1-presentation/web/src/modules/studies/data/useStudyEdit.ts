import { useCallback, useState } from 'react';
import { ApiError, ClientRequestId, type ScenarioId, type StudyTile, type TenantSlug } from '@glidepath/api-contract';
import { useApiClient } from '../../../data';
import { DATA } from './copy';
import { useAfterSave } from './useAfterSave';
import type { Participation } from './useParticipation';

export type SaveEdit = (group: string, line: string | undefined, column: string, value: number) => void;

/** One typed figure: tier 2 works out the rows behind it and saves them; then the study is re-run. */
export function useStudyEdit(tenant: TenantSlug, scenarioId: string, tile: StudyTile, inPlan: boolean, participation: Participation) {
  const api = useApiClient();
  const afterSave = useAfterSave(tenant, scenarioId, tile, inPlan, participation);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; bad: boolean } | null>(null);
  const save = useCallback<SaveEdit>(
    (group, line, column, value) => {
      setBusy(true);
      setStatus({ text: DATA.saving, bad: false });
      void (async () => {
        try {
          const res = await api.studyDataEdit({
            params: { tenant, study: tile.study },
            body: { scenarioId: scenarioId as ScenarioId, group, ...(line === undefined ? {} : { line }), column, value, clientRequestId: ClientRequestId.parse(globalThis.crypto.randomUUID()) },
          });
          const outcome = await afterSave(res);
          setStatus({ text: outcome === 'planned' ? DATA.savedPlanned : outcome === 'done' ? DATA.savedDone : DATA.savedFailed, bad: outcome === 'failed' });
        } catch (e) {
          setStatus({ text: e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : DATA.failed, bad: true });
        } finally {
          setBusy(false);
        }
      })();
    },
    [api, afterSave, tenant, tile.study, scenarioId],
  );
  return { save, busy, status };
}
