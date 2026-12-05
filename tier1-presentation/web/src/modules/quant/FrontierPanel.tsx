import { useState, type KeyboardEvent } from 'react';
import {
  ApiError,
  type CvarFrontierDetail,
  type FrontierPoint,
  type MemberKey,
  type Scenario,
  type SolverRun,
  type TenantSlug,
} from '@glidepath/api-contract';
import { ComputeFlow } from '@glidepath/ui/compute';
import { fmt } from '@glidepath/ui/format';
import { GlassPanel } from '@glidepath/ui/glass';
import { dataKeys, useApiClient, useServerState } from '../../data';
import { COPY } from './copy';
import { count, extent } from './format';

/** Scatter viewBox (svg user units): room on the left for the net axis and under for the CVaR axis. */
const W = 420;
const H = 270;
const L = 52;
const R = 14;
const T = 14;
const B = 34;
const PAD = 0.1;

export interface LeverName {
  readonly key: string;
  readonly label: string;
}

interface Saved {
  readonly key: string;
  readonly scenario: Scenario;
}

/** The run's frontier, or null when it has none to draw. */
export const frontierOf = (run: SolverRun | null): CvarFrontierDetail | null =>
  run?.result?.detail?.problem === 'cvar_frontier' ? run.result.detail : null;

export interface FrontierPanelProps {
  tenant: TenantSlug;
  /** The run whose result is drawn (done, or cancelled with a partial result). */
  run: SolverRun | null;
  /** The drawn run was computed from the scenario's present inputs. */
  current: boolean;
  /** A frontier job is working (the drawn result is about to change). */
  busy: boolean;
  /** The look-up answered: no run means no frontier yet. */
  looked: boolean;
  /** `lever` members as tier 2 lists them (key → label), for the lever mix. */
  levers: readonly LeverName[];
  /** Owners and editors may save; undefined while the role is loading. */
  canWrite: boolean | undefined;
  newRequestId: () => string;
  onSaved: (scenario: Scenario) => void;
}

const lineOf = (e: unknown): string =>
  e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : COPY.failed;

/**
 * CVaR efficient frontier (QNT-02 result): E[net] against CVaR of the shortfall vs plan, one point per risk budget.
 * Efficient points are joined in CVaR order, dominated ones greyed, the current plan (`detail.current`) marked.
 * A point opens a card with its lever mix (labels from tier 2's `lever` members) and "Save as scenario", which
 * posts `builder/save` with a recipe on the run's base scenario whose lever intensities are the point's mix
 * (the same intensity semantics as the frontier), then refreshes the scenario list (the Custom group).
 * Tier 1 only scales the values to the svg.
 */
export function FrontierPanel({
  tenant,
  run,
  current,
  busy,
  looked,
  levers,
  canWrite,
  newRequestId,
  onSaved,
}: FrontierPanelProps) {
  const api = useApiClient();
  const serverState = useServerState();
  const detail = frontierOf(run);
  const runId = run?.id ?? null;
  const [picked, setPicked] = useState<{ runId: string; index: number } | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const index = picked && picked.runId === runId ? picked.index : null;
  const point = detail && index !== null ? (detail.points[index] ?? null) : null;
  const pointKey = runId !== null && index !== null ? `${runId}#${index}` : null;
  const defaultName = point && index !== null ? COPY.pointName(index + 1, fmt.money(point.cvar95)) : '';
  const name = pointKey !== null ? (names[pointKey] ?? defaultName) : '';

  const select = (i: number) => {
    if (runId === null) return;
    setPicked({ runId, index: i });
    setSaveError(null);
  };

  const save = async () => {
    if (!run || !point || pointKey === null || name.trim() === '') return;
    setSaving(true);
    setSaveError(null);
    try {
      const { scenario } = await api.builderSave({
        params: { tenant },
        body: {
          recipe: {
            baseScenarioId: run.scenarioId,
            name: name.trim(),
            leverIntensities: point.mix,
            inputOverrides: [],
            phasingShiftMonths: 0,
          },
          clientRequestId: newRequestId() as never,
        },
      });
      await serverState.invalidate(dataKeys.scenarios(tenant), { exact: true });
      setSaved({ key: pointKey, scenario });
      onSaved(scenario);
    } catch (e) {
      setSaveError(lineOf(e));
    } finally {
      setSaving(false);
    }
  };

  const status = detail ? (
    <span className="gp-qt-status">
      {run?.status === 'cancelled' && (
        <span className="gp-qt-chip" data-tone="warn" title={COPY.partialTitle}>
          {COPY.partial}
        </span>
      )}
      {!current && (
        <span className="gp-qt-chip" title={COPY.staleTitle}>
          {COPY.stale}
        </span>
      )}
      <span className="gp-qt-faint">{COPY.runSummary(count(detail.scenarios), String(detail.seed))}</span>
    </span>
  ) : undefined;

  return (
    <GlassPanel
      span={5}
      className="gp-qt-frontier-panel"
      data-testid="quant-frontier"
      loading={!looked && !detail}
      header={{ label: COPY.frontierPanel, status }}
    >
      {!detail ? (
        <div className="gp-qt-empty">
          {busy && <ComputeFlow active variant="field" />}
          <p>{COPY.noFrontier}</p>
        </div>
      ) : (
        <div className="gp-qt-frontier" data-stale={!current || undefined}>
          <Scatter detail={detail} index={index} busy={busy} onSelect={select} />
          <PointCard
            point={point}
            index={index}
            levers={levers}
            name={name}
            onName={(v) => pointKey !== null && setNames((n) => ({ ...n, [pointKey]: v }))}
            canWrite={canWrite}
            saving={saving}
            saved={saved && saved.key === pointKey ? saved.scenario : null}
            error={saveError}
            onSave={() => void save()}
          />
        </div>
      )}
    </GlassPanel>
  );
}

function Scatter({
  detail,
  index,
  busy,
  onSelect,
}: {
  detail: CvarFrontierDetail;
  index: number | null;
  busy: boolean;
  onSelect: (i: number) => void;
}) {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const p of detail.points) {
    xs.push(p.cvar95);
    ys.push(p.expectedNet);
  }
  if (detail.current) {
    xs.push(detail.current.cvar95);
    ys.push(detail.current.expectedNet);
  }
  const [xlo, xhi] = extent(xs);
  const [ylo, yhi] = extent(ys);
  const x0 = xlo - (xhi - xlo) * PAD;
  const x1 = xhi + (xhi - xlo) * PAD;
  const y0 = ylo - (yhi - ylo) * PAD;
  const y1 = yhi + (yhi - ylo) * PAD;
  const sx = (v: number) => L + ((W - L - R) * (v - x0)) / (x1 - x0);
  const sy = (v: number) => T + (H - T - B) * (1 - (v - y0) / (y1 - y0));

  // Efficient points joined in CVaR order (a comparison sort; no value changes).
  const efficient = detail.points
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.efficient)
    .sort((a, b) => (a.p.cvar95 < b.p.cvar95 ? -1 : a.p.cvar95 > b.p.cvar95 ? 1 : 0));
  const curve = efficient.map(({ p }) => `${sx(p.cvar95)},${sy(p.expectedNet)}`).join(' ');
  // Dominated first, so an efficient point sharing its spot is on top (and takes the click).
  const order = [
    ...detail.points.map((p, i) => ({ p, i })).filter(({ p }) => !p.efficient),
    ...efficient,
  ];
  const alpha = fmt.pct(detail.alpha, { digits: 0 });
  const key = (i: number) => (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect(i);
    }
  };

  return (
    <div className="gp-qt-scatter-wrap">
      {busy && (
        <div className="gp-qt-flow" aria-hidden="true">
          <ComputeFlow active variant="field" />
        </div>
      )}
      <svg
        className="gp-qt-scatter"
        viewBox={`0 0 ${W} ${H}`}
        role="group"
        aria-label={COPY.frontierChart}
        data-chart="frontier"
      >
        <line className="gp-qt-axis" x1={L} y1={T} x2={L} y2={H - B} />
        <line className="gp-qt-axis" x1={L} y1={H - B} x2={W - R} y2={H - B} />
        <text className="gp-qt-tick" x={L - 6} y={sy(yhi) + 4} textAnchor="end">
          {fmt.money(yhi)}
        </text>
        <text className="gp-qt-tick" x={L - 6} y={sy(ylo) + 4} textAnchor="end">
          {fmt.money(ylo)}
        </text>
        <text className="gp-qt-tick" x={sx(xlo)} y={H - B + 14} textAnchor="middle">
          {fmt.money(xlo)}
        </text>
        <text className="gp-qt-tick" x={sx(xhi)} y={H - B + 14} textAnchor="middle">
          {fmt.money(xhi)}
        </text>
        <text className="gp-qt-axis-label" x={(L + W - R) / 2} y={H - 4} textAnchor="middle">
          {COPY.axisX(alpha)}
        </text>
        <text
          className="gp-qt-axis-label"
          x={12}
          y={(T + H - B) / 2}
          textAnchor="middle"
          transform={`rotate(-90 12 ${(T + H - B) / 2})`}
        >
          {COPY.axisY}
        </text>
        {curve !== '' && <polyline className="gp-qt-curve" data-part="frontier-line" points={curve} />}
        {detail.current && (
          <g data-part="plan" aria-label={COPY.planPoint(fmt.money(detail.current.expectedNet), fmt.money(detail.current.cvar95))} role="img">
            <rect
              className="gp-qt-plan"
              x={sx(detail.current.cvar95) - 5}
              y={sy(detail.current.expectedNet) - 5}
              width={10}
              height={10}
              transform={`rotate(45 ${sx(detail.current.cvar95)} ${sy(detail.current.expectedNet)})`}
            />
            <text className="gp-qt-plan-label" x={sx(detail.current.cvar95) + 9} y={sy(detail.current.expectedNet) + 4}>
              {COPY.plan}
            </text>
          </g>
        )}
        {order.map(({ p, i }) => (
          <g
            key={i}
            role="button"
            tabIndex={0}
            className="gp-qt-point"
            data-part="point"
            data-index={i}
            data-efficient={p.efficient}
            aria-pressed={index === i}
            aria-label={COPY.point(i + 1, fmt.money(p.expectedNet), fmt.money(p.cvar95), p.efficient)}
            onClick={() => onSelect(i)}
            onKeyDown={key(i)}
          >
            <circle className="gp-qt-hit" cx={sx(p.cvar95)} cy={sy(p.expectedNet)} r={11} />
            <circle className="gp-qt-dot" cx={sx(p.cvar95)} cy={sy(p.expectedNet)} r={index === i ? 6.5 : 4.5} />
          </g>
        ))}
      </svg>
    </div>
  );
}

function PointCard({
  point,
  index,
  levers,
  name,
  onName,
  canWrite,
  saving,
  saved,
  error,
  onSave,
}: {
  point: FrontierPoint | null;
  index: number | null;
  levers: readonly LeverName[];
  name: string;
  onName: (v: string) => void;
  canWrite: boolean | undefined;
  saving: boolean;
  saved: Scenario | null;
  error: string | null;
  onSave: () => void;
}) {
  if (!point || index === null)
    return (
      <aside className="gp-qt-card" aria-label={COPY.pointCard}>
        <p className="gp-qt-faint">{COPY.pickPoint}</p>
      </aside>
    );
  // The mix in tier 2's lever order, then any key it did not list.
  const keys = Object.keys(point.mix);
  const rows = [
    ...levers.filter((l) => keys.includes(l.key)),
    ...keys.filter((k) => !levers.some((l) => l.key === k)).map((k) => ({ key: k, label: k })),
  ];
  return (
    <aside className="gp-qt-card" aria-label={COPY.pointCard} data-index={index}>
      <div className="gp-qt-card-head">
        <span className="gp-qt-eyebrow">{`P${index + 1}`}</span>
        <span className="gp-qt-chip" data-tone={point.efficient ? 'accent' : undefined}>
          {point.efficient ? COPY.efficient : COPY.dominated}
        </span>
      </div>
      <dl className="gp-qt-kv">
        <div>
          <dt>{COPY.expectedNet}</dt>
          <dd data-field="expectedNet">{fmt.money(point.expectedNet)}</dd>
        </div>
        <div>
          <dt>{COPY.cvar}</dt>
          <dd data-field="cvar95">{fmt.money(point.cvar95)}</dd>
        </div>
        <div>
          <dt>{COPY.var}</dt>
          <dd data-field="var95">{fmt.money(point.var95)}</dd>
        </div>
        <div>
          <dt>{COPY.budget}</dt>
          <dd data-field="budget">{fmt.money(point.budget)}</dd>
        </div>
      </dl>
      <p className="gp-qt-eyebrow">{COPY.mix}</p>
      <ul className="gp-qt-mix" aria-label={COPY.mix}>
        {rows.map((l) => (
          <li key={l.key} data-lever={l.key}>
            <span className="gp-qt-mix-label" title={l.label}>
              {l.label}
            </span>
            <span className="gp-qt-mono">{fmt.mult(point.mix[l.key as MemberKey])}</span>
          </li>
        ))}
      </ul>
      <label className="gp-qt-field gp-qt-name">
        <span className="gp-qt-eyebrow">{COPY.name}</span>
        <input
          className="gp-qt-input"
          type="text"
          value={name}
          disabled={canWrite === false}
          onChange={(e) => onName(e.target.value)}
        />
      </label>
      <button
        type="button"
        className="gp-qt-btn"
        data-primary
        disabled={canWrite !== true || saving || name.trim() === ''}
        onClick={onSave}
      >
        {saving ? COPY.saving : COPY.save}
      </button>
      {canWrite === false && <p className="gp-qt-faint">{COPY.readOnly}</p>}
      {saved && <p className="gp-qt-faint" data-part="saved">{COPY.savedNote(saved.shortLabel)}</p>}
      {error && (
        <p className="gp-qt-problem" role="alert">
          {error}
        </p>
      )}
    </aside>
  );
}
