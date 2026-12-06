import { useState } from 'react';
import {
  ApiError,
  type MemberKey,
  type RobustPlanDetail,
  type Scenario,
  type SolverRun,
  type TenantSlug,
} from '@glidepath/api-contract';
import { ComputeFlow } from '@glidepath/ui/compute';
import { fmt } from '@glidepath/ui/format';
import { GlassPanel } from '@glidepath/ui/glass';
import { Segmented } from '@glidepath/ui/inputs/controls';
import { useAddToPlan } from '../../commit';
import { dataKeys, useApiClient, useServerState } from '../../data';
import { WhyNot } from '../whynot/WhyNot';
import { COPY } from './copy';
import { count } from './format';
import type { LeverName } from './FrontierPanel';
import { WorstResult, WorstSetBar, type WorstSetBarProps } from './WorstCase';

/** The run's robust plan (either mode), or null when it has none to draw. */
export const badYearOf = (run: SolverRun | null): RobustPlanDetail | null =>
  run?.result?.detail?.problem === 'robust_plan' ? run.result.detail : null;

/** RMO-11: the two modes of the robust plan. */
export type RobustMode = 'bad_year' | 'worst_case';

/** What the worst-case mode adds to the panel: the set on screen and the contrast's `Run`. */
export interface WorstView extends Omit<WorstSetBarProps, 'disabled'> {
  readonly onRunBadYear: () => void;
}

export interface BadYearPanelProps {
  tenant: TenantSlug;
  mode: RobustMode;
  onMode: (m: RobustMode) => void;
  /** Worst-case mode only: families may still be loading (null). */
  worst: WorstView | null;
  run: SolverRun | null;
  current: boolean;
  busy: boolean;
  looked: boolean;
  levers: readonly LeverName[];
  canWrite: boolean | undefined;
  newRequestId: () => string;
  onSaved: (scenario: Scenario) => void;
}

const lineOf = (e: unknown): string => (e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : COPY.failed);

/**
 * "A plan that survives a bad year" (CNF-01 result): tier 2's sentence, the plan against the start scenario (expected
 * net, chance of clearing the bar, average of the worst futures), the lever mix, and "Save as scenario", which posts
 * `builder/save` with the plan's lever intensities on the run's base scenario (as a frontier point does). Every
 * figure is tier 2's.
 */
export function BadYearPanel({ tenant, mode, onMode, worst, run, current, busy, looked, levers, canWrite, newRequestId, onSaved }: BadYearPanelProps) {
  const api = useApiClient();
  const serverState = useServerState();
  const detail = badYearOf(run);
  const runId = run?.id ?? null;
  const [names, setNames] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ runId: string; scenario: Scenario } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const plan = useAddToPlan(tenant);
  const [added, setAdded] = useState<string | null>(null);

  const wc = mode === 'worst_case' ? (detail?.worstCase ?? null) : null;
  const defaultName = detail ? (mode === 'worst_case' ? COPY.worstPlanName : COPY.planName(fmt.money(detail.bar))) : '';
  const name = runId !== null ? (names[runId] ?? defaultName) : '';

  const save = async () => {
    if (!run || !detail || runId === null || name.trim() === '') return;
    setSaving(true);
    setError(null);
    try {
      const { scenario } = await api.builderSave({
        params: { tenant },
        body: {
          recipe: { baseScenarioId: run.scenarioId, name: name.trim(), leverIntensities: detail.mix, inputOverrides: [], phasingShiftMonths: 0 },
          clientRequestId: newRequestId() as never,
        },
      });
      await serverState.invalidate(dataKeys.scenarios(tenant), { exact: true });
      setSaved({ runId, scenario });
      onSaved(scenario);
    } catch (e) {
      setError(lineOf(e));
    } finally {
      setSaving(false);
    }
  };

  const addToPlan = async () => {
    if (runId === null) return;
    setError(null);
    const out = await plan.add(runId);
    if (out.ok) setAdded(runId);
    else setError(out.conflict ? COPY.planMoved : out.detail);
  };

  const status = detail ? (
    <span className="gp-qt-status">
      {!current && (
        <span className="gp-qt-chip" title={COPY.staleTitle}>
          {COPY.stale}
        </span>
      )}
      <span className="gp-qt-faint">
        {mode === 'worst_case' && wc ? COPY.points(count(wc.points), String(wc.atOnce)) : COPY.futures(count(detail.scenarios), String(detail.seed))}
      </span>
    </span>
  ) : undefined;
  const switcher = (
    <span className="gp-qt-status">
      <Segmented<RobustMode>
        label={COPY.mode}
        size="sm"
        value={mode}
        options={[
          { id: 'bad_year', label: COPY.badYear },
          { id: 'worst_case', label: COPY.worstCase },
        ]}
        onChange={onMode}
      />
      {status}
    </span>
  );

  // WHY-01: "why not keep this lever off / at 80 %?" asks tier 2 to re-run the plan with that lever pinned.
  const whyPlan = run && run.result && run.spec.problem === 'robust_plan' ? { base: run.spec, original: run.result } : null;
  const keys = detail ? Object.keys(detail.mix) : [];
  const rows = [
    ...levers.filter((l) => keys.includes(l.key)),
    ...keys.filter((k) => !levers.some((l) => l.key === k)).map((k) => ({ key: k, label: k })),
  ];
  const tail = detail ? fmt.pct(1 - detail.alpha, { digits: 0 }) : '';

  const flow = busy ? (
    <div className="gp-qt-flow" aria-hidden="true">
      <ComputeFlow active variant="field" />
    </div>
  ) : null;

  const mixCard = detail ? (
      <aside className="gp-qt-card" aria-label={COPY.levers}>
        <p className="gp-qt-eyebrow">{COPY.levers}</p>
        {rows.length === 0 ? (
          <p className="gp-qt-faint">{COPY.noMoves}</p>
        ) : (
          <ul className="gp-qt-mix" aria-label={COPY.mix}>
            {rows.map((l) => (
              <li key={l.key} data-lever={l.key}>
                {whyPlan && <WhyNot plan={whyPlan} target={{ kind: 'lever', lever: l.key, label: l.label }} />}
                <span className="gp-qt-mix-label" title={l.label}>
                  {l.label}
                </span>
                <span className="gp-qt-mono">{fmt.mult(detail.mix[l.key as MemberKey])}</span>
              </li>
            ))}
          </ul>
        )}
        <label className="gp-qt-field gp-qt-name">
          <span className="gp-qt-eyebrow">{COPY.name}</span>
          <input
            className="gp-qt-input"
            type="text"
            value={name}
            disabled={canWrite === false}
            onChange={(e) => runId !== null && setNames((n) => ({ ...n, [runId]: e.target.value }))}
          />
        </label>
        <button
          type="button"
          className="gp-qt-btn"
          data-primary
          disabled={canWrite !== true || saving || name.trim() === ''}
          onClick={() => void save()}
        >
          {saving ? COPY.saving : COPY.save}
        </button>
        {mode === 'worst_case' && (
          <button
            type="button"
            className="gp-qt-btn"
            data-part="add-to-plan"
            disabled={canWrite !== true || plan.busy || added === runId}
            onClick={() => void addToPlan()}
          >
            {added === runId ? COPY.addedToPlan : COPY.addToPlan}
          </button>
        )}
        {mode === 'worst_case' && wc && (
          <span className="gp-qt-faint" data-part="expected">
            {COPY.expectedDelta(fmt.signed(-wc.priceOfSafety))}
          </span>
        )}
        {canWrite === false && <p className="gp-qt-faint">{COPY.readOnly}</p>}
        {saved && saved.runId === runId && (
          <p className="gp-qt-faint" data-part="saved">
            {COPY.savedNote(saved.scenario.shortLabel)}
          </p>
        )}
        {error && (
          <p className="gp-qt-problem" role="alert">
            {error}
          </p>
        )}
      </aside>
  ) : null;

  const bad = (
    <>
      {!detail ? (
        <div className="gp-qt-empty">
          {busy && <ComputeFlow active variant="field" />}
          <p>{COPY.noBadYear}</p>
        </div>
      ) : (
        <div className="gp-qt-badyear" data-stale={!current || undefined}>
          {flow}
          <div className="gp-qt-by-main">
            <p className="gp-qt-verdict" data-clears={detail.clears} data-part="sentence">
              {detail.sentence}
            </p>
            <table className="gp-qt-compare" data-part="compare">
              <thead>
                <tr>
                  <th aria-hidden="true" />
                  <th>{COPY.current}</th>
                  <th>{COPY.planCol}</th>
                </tr>
              </thead>
              <tbody>
                <tr data-row="expected">
                  <th scope="row">{COPY.rowExpected}</th>
                  <td>{fmt.money(detail.current.expectedNet)}</td>
                  <td data-field="expected">{fmt.money(detail.plan.expectedNet)}</td>
                </tr>
                <tr data-row="clear">
                  <th scope="row">{COPY.rowClear(fmt.money(detail.bar))}</th>
                  <td>{fmt.pct(detail.current.pClear, { digits: 0 })}</td>
                  <td data-field="clear">{fmt.pct(detail.plan.pClear, { digits: 0 })}</td>
                </tr>
                <tr data-row="worst">
                  <th scope="row">{COPY.rowWorst(tail)}</th>
                  <td>{fmt.money(detail.current.worstAvg)}</td>
                  <td data-field="worst">{fmt.money(detail.plan.worstAvg)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          {mixCard}
        </div>
      )}
    </>
  );

  const worstBody = (
    <div className="gp-qt-worst">
      {worst && <WorstSetBar {...worst} disabled={busy} />}
      {detail && wc ? (
        <div className="gp-qt-badyear" data-stale={!current || undefined}>
          {flow}
          <WorstResult detail={wc} onRunBadYear={worst?.onRunBadYear ?? (() => undefined)} canRun={canWrite !== false} />
          {mixCard}
        </div>
      ) : (
        <div className="gp-qt-empty">
          {busy && <ComputeFlow active variant="field" />}
          <p>{COPY.noWorst}</p>
        </div>
      )}
    </div>
  );

  return (
    <GlassPanel
      span={8}
      className="gp-qt-badyear-panel"
      data-testid="quant-badyear"
      loading={!looked && !detail && !(mode === 'worst_case' && worst !== null)}
      header={{ label: COPY.badYearPanel, status: switcher }}
    >
      {mode === 'worst_case' ? worstBody : bad}
    </GlassPanel>
  );
}
