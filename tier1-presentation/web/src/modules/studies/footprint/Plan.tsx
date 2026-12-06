import { useState } from 'react';
import { useRouter } from '@tanstack/react-router';
import { ApiError, type ScenarioId } from '@glidepath/api-contract';
import { useBindContext } from '../../../bind';
import { useApiClient } from '../../../data';
import { Icon } from '../../../global/shell/modules';
import type { StudyStepProps } from '../registry';
import { LOC } from './copy';

const CHECK = '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/>';

/**
 * Footprint, step 4, once the plan is updated: `Check staffing` is the footer's one primary. It asks the capacity-aware
 * wave plan (CAP-01) whether the new footprint can be staffed and opens the Plan.
 */
export function FootprintCheckStaffing({ applied, canWrite }: StudyStepProps) {
  const { tenant } = useBindContext();
  const api = useApiClient();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const check = async () => {
    if (applied === null || applied === undefined) return;
    setBusy(true);
    setError(null);
    try {
      await api.solverRunStart({ params: { tenant }, body: { scenarioId: applied.scenarioId as ScenarioId, spec: { problem: 'wave_plan', params: { useCapacity: true } }, save: false } });
      await router.navigate({ to: '/$tenant/$scenario/$module', params: { tenant, scenario: applied.scenarioId, module: 'plan' } } as never);
    } catch (e) {
      setError(e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : LOC.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {error !== null && (
        <p className="gp-st-problem" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="gp-st-btn" data-primary data-part="check-staffing" disabled={!canWrite || applied === null || applied === undefined || busy} onClick={() => void check()}>
        <Icon paths={CHECK} /> {busy ? LOC.checking : LOC.checkStaffing}
      </button>
    </>
  );
}
