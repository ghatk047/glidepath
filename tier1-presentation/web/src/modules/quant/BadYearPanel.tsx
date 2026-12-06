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
import { dataKeys, useApiClient, useServerState } from '../../data';
import { WhyNot } from '../whynot/WhyNot';
import { COPY } from './copy';
import { count } from './format';
import type { LeverName } from './FrontierPanel';

/** The run's bad-year plan, or null when it has none to draw. */
export const badYearOf = (run: SolverRun | null): RobustPlanDetail | null =>
  run?.result?.detail?.problem === 'robust_plan' ? run.result.detail : null;

export interface BadYearPanelProps {
  tenant: TenantSlug;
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
export function BadYearPanel({ tenant, run, current, busy, looked, levers, canWrite, newRequestId, onSaved }: BadYearPanelProps) {
  const api = useApiClient();
  const serverState = useServerState();
  const detail = badYearOf(run);
  const runId = run?.id ?? null;
  const [names, setNames] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ runId: string; scenario: Scenario } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const defaultName = detail ? COPY.planName(fmt.money(detail.bar)) : '';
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

  const status = detail ? (
    <span className="gp-qt-status">
      {!current && (
        <span className="gp-qt-chip" title={COPY.staleTitle}>
          {COPY.stale}
        </span>
      )}
      <span className="gp-qt-faint">{COPY.futures(count(detail.scenarios), String(detail.seed))}</span>
    </span>
  ) : undefined;

  // WHY-01: "why not keep this lever off / at 80 %?" asks tier 2 to re-run the plan with that lever pinned.
  const plan = run && run.result && run.spec.problem === 'robust_plan' ? { base: run.spec, original: run.result } : null;
  const keys = detail ? Object.keys(detail.mix) : [];
  const rows = [
    ...levers.filter((l) => keys.includes(l.key)),
    ...keys.filter((k) => !levers.some((l) => l.key === k)).map((k) => ({ key: k, label: k })),
  ];
  const tail = detail ? fmt.pct(1 - detail.alpha, { digits: 0 }) : '';

  return (
    <GlassPanel
      span={8}
      className="gp-qt-badyear-panel"
      data-testid="quant-badyear"
      loading={!looked && !detail}
      header={{ label: COPY.badYearPanel, status }}
    >
      {!detail ? (
        <div className="gp-qt-empty">
          {busy && <ComputeFlow active variant="field" />}
          <p>{COPY.noBadYear}</p>
        </div>
      ) : (
        <div className="gp-qt-badyear" data-stale={!current || undefined}>
          {busy && (
            <div className="gp-qt-flow" aria-hidden="true">
              <ComputeFlow active variant="field" />
            </div>
          )}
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
          <aside className="gp-qt-card" aria-label={COPY.levers}>
            <p className="gp-qt-eyebrow">{COPY.levers}</p>
            {rows.length === 0 ? (
              <p className="gp-qt-faint">{COPY.noMoves}</p>
            ) : (
              <ul className="gp-qt-mix" aria-label={COPY.mix}>
                {rows.map((l) => (
                  <li key={l.key} data-lever={l.key}>
                    {plan && <WhyNot plan={plan} target={{ kind: 'lever', lever: l.key, label: l.label }} />}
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
        </div>
      )}
    </GlassPanel>
  );
}
