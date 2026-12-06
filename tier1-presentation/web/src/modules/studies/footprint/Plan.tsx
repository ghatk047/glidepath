import { useState } from 'react';
import { useRouter } from '@tanstack/react-router';
import { ApiError, type ScenarioId } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { useBindContext } from '../../../bind';
import { useApiClient } from '../../../data';
import { Icon } from '../../../global/shell/modules';
import type { StudyStepProps } from '../registry';
import { LOC } from './copy';
import { useRunDetail } from './useRunDetail';

const CHECK = '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/>';

const PCT_DIGITS = 2;
/** A lever input as tier 2 names its unit: a share (`% of US FTE`) or a count of heads. */
const valueOf = (unit: string, v: number): string => (unit.startsWith('%') ? fmt.pct(v, { digits: PCT_DIGITS }) : fmt.fte(v));

/**
 * Footprint, step 4: the lever inputs the study sets, `from → to` in tier 2's labels, what stays in the study as muted
 * notes, and `Check staffing`: once the study is in the plan, it asks the capacity-aware wave plan (CAP-01) whether the
 * new footprint can be staffed and opens the Plan.
 */
export function FootprintPlan({ tile, applied, canWrite }: StudyStepProps) {
  const { tenant } = useBindContext();
  const api = useApiClient();
  const router = useRouter();
  const { detail } = useRunDetail(tenant, tile.run?.runId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (detail === null) return null;
  const { rows, warnings, unmapped } = detail.handoff;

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
    <div className="gp-dv-plan" data-part="handoff">
      <ul aria-label={LOC.lever}>
        {rows.map((r) => (
          <li key={r.var} data-lever={r.lever}>
            <span className="gp-st-chip">{LOC.lever}</span>
            <span className="gp-dv-rowname" title={r.label}>
              {r.label}
            </span>
            <span className="gp-dv-delta">
              {valueOf(r.unit, r.from)} → <strong>{valueOf(r.unit, r.to)}</strong>
            </span>
          </li>
        ))}
      </ul>
      {[...warnings, ...unmapped].map((w) => (
        <p key={w} className="gp-st-note">
          {w}
        </p>
      ))}
      <div className="gp-dv-act">
        <button type="button" className="gp-st-btn" data-part="check-staffing" disabled={!canWrite || applied === null || applied === undefined || busy} title={applied ? undefined : LOC.checkHint} onClick={() => void check()}>
          <Icon paths={CHECK} /> {busy ? LOC.checking : LOC.checkStaffing}
        </button>
      </div>
      {error !== null && (
        <p className="gp-st-problem" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
