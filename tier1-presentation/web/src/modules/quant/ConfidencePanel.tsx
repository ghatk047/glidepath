import type { CSSProperties } from 'react';
import type { ConfidenceDetail, SolverRun, StressPrior } from '@glidepath/api-contract';
import { ComputeFlow } from '@glidepath/ui/compute';
import { fmt } from '@glidepath/ui/format';
import { GlassPanel } from '@glidepath/ui/glass';
import { formatByUnit } from '@glidepath/ui/inputs/slider';
import { COPY } from './copy';
import { count, extent, indexText } from './format';
import type { PriorEdits } from './params';

/** Curve viewBox (svg user units). */
const W = 360;
const H = 200;
const L = 40;
const R = 12;
const T = 12;
const B = 30;

/** The run's confidence result, or null when it has none to draw. */
export const confidenceOf = (run: SolverRun | null): ConfidenceDetail | null =>
  run?.result?.detail?.problem === 'confidence' ? run.result.detail : null;

export interface ConfidencePanelProps {
  run: SolverRun | null;
  current: boolean;
  busy: boolean;
  looked: boolean;
  /** Default ranges (the look-up's), else the last run's. */
  defaults: readonly StressPrior[];
  edits: PriorEdits;
  onEdit: (id: string, range: { min: number; mode: number; max: number } | null) => void;
}

function Curve({ detail }: { detail: ConfidenceDetail }) {
  const ss = detail.curve.map((c) => c.s);
  const [lo, hi] = extent([...ss, detail.bar]);
  const sx = (v: number) => L + ((W - L - R) * (v - lo)) / (hi - lo);
  const sy = (p: number) => T + (H - T - B) * (1 - p);
  const line = detail.curve.map((c) => `${sx(c.s)},${sy(c.p)}`).join(' ');
  const area = `${sx(lo)},${sy(0)} ${line} ${sx(hi)},${sy(0)}`;
  return (
    <svg className="gp-qt-exceed" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={COPY.curve} data-chart="exceedance" data-points={detail.curve.length}>
      <line className="gp-qt-axis" x1={L} y1={T} x2={L} y2={H - B} />
      <line className="gp-qt-axis" x1={L} y1={H - B} x2={W - R} y2={H - B} />
      {[0, 0.5, 1].map((p) => (
        <g key={p}>
          <line className="gp-qt-grid" x1={L} y1={sy(p)} x2={W - R} y2={sy(p)} />
          <text className="gp-qt-tick" x={L - 6} y={sy(p) + 4} textAnchor="end">
            {fmt.pct(p, { digits: 0 })}
          </text>
        </g>
      ))}
      <text className="gp-qt-tick" x={sx(lo)} y={H - B + 14} textAnchor="start">
        {fmt.money(lo)}
      </text>
      <text className="gp-qt-tick" x={sx(hi)} y={H - B + 14} textAnchor="end">
        {fmt.money(hi)}
      </text>
      <text className="gp-qt-axis-label" x={(L + W - R) / 2} y={H - 4} textAnchor="middle">
        {COPY.axisS}
      </text>
      <polygon className="gp-qt-exceed-area" points={area} />
      <polyline className="gp-qt-curve" data-part="curve" points={line} />
      <line className="gp-qt-bar-line" data-part="bar-line" x1={sx(detail.bar)} y1={T} x2={sx(detail.bar)} y2={H - B} />
      <circle className="gp-qt-dot" data-part="bar-dot" cx={sx(detail.bar)} cy={sy(detail.pBar)} r={4.5} />
    </svg>
  );
}

function RangeRow({
  prior,
  edit,
  onEdit,
}: {
  prior: StressPrior;
  edit: { min: number; mode: number; max: number } | undefined;
  onEdit: (range: { min: number; mode: number; max: number } | null) => void;
}) {
  const v = edit ?? { min: prior.min, mode: prior.mode, max: prior.max };
  const { lo, hi, step } = prior.bounds;
  const show = (x: number) => formatByUnit(x, prior.unit, step);
  const set = (key: 'min' | 'mode' | 'max', raw: string) => {
    const x = Number(raw);
    if (Number.isFinite(x)) onEdit({ ...v, [key]: x });
  };
  const edited = edit !== undefined;
  // Each thumb stays between its neighbours, so min ≤ mode ≤ max holds as the sliders move.
  const cell = (key: 'min' | 'mode' | 'max', from: number, to: number, label: string) => (
    <label className="gp-qt-range" data-part={key}>
      <span className="gp-qt-sr">{`${prior.label} ${label}`}</span>
      <input
        type="range"
        aria-label={`${prior.label} ${label}`}
        min={from}
        max={to}
        step={step}
        value={v[key]}
        onChange={(e) => set(key, e.target.value)}
      />
      <span className="gp-qt-mono" data-field={key}>
        {show(v[key])}
      </span>
    </label>
  );
  return (
    <li className="gp-qt-prior" data-prior={prior.id} data-edited={edited || undefined}>
      <span className="gp-qt-srow-label" title={prior.label}>
        {prior.label}
        {edited && (
          <button type="button" className="gp-qt-link" onClick={() => onEdit(null)}>
            {COPY.reset}
          </button>
        )}
      </span>
      <div className="gp-qt-ranges">
        {cell('min', lo, v.mode, COPY.rangeMin)}
        {cell('mode', v.min, v.max, COPY.rangeMode)}
        {cell('max', v.mode, hi, COPY.rangeMax)}
      </div>
    </li>
  );
}

/**
 * "Target confidence test" (CNF-01 result): the chance of clearing the bar as the big number, the exceedance curve
 * (chance of reaching each savings level), the top three drivers by variance contribution, and the editable expert
 * ranges (min / likely / max sliders per stress family, starting from tier 2's defaults). Only edited families go in
 * the request. Every figure is tier 2's; the svg only scales them.
 */
export function ConfidencePanel({ run, current, busy, looked, defaults, edits, onEdit }: ConfidencePanelProps) {
  const detail = confidenceOf(run);
  const top = detail ? Math.max(0, ...detail.drivers.map((d) => d.total)) : 0;
  const status = detail ? (
    <span className="gp-qt-status">
      {!current && (
        <span className="gp-qt-chip" title={COPY.staleTitle}>
          {COPY.stale}
        </span>
      )}
      <span className="gp-qt-faint">{COPY.samples(count(detail.samples * 2), String(detail.seed))}</span>
    </span>
  ) : undefined;

  return (
    <GlassPanel
      span={8}
      className="gp-qt-confidence-panel"
      data-testid="quant-confidence"
      loading={!looked && !detail && defaults.length === 0}
      header={{ label: COPY.confidencePanel, status }}
    >
      <div className="gp-qt-confidence" data-stale={!current || undefined}>
        {busy && (
          <div className="gp-qt-flow" aria-hidden="true">
            <ComputeFlow active variant="field" />
          </div>
        )}
        <div className="gp-qt-conf-result">
          {detail ? (
            <>
              <div className="gp-qt-big" data-part="p-bar" aria-label={COPY.atBar(fmt.money(detail.bar))}>
                <strong>{fmt.pct(detail.pBar, { digits: 0 })}</strong>
                <span className="gp-qt-faint">{COPY.atBar(fmt.money(detail.bar))}</span>
              </div>
              <Curve detail={detail} />
              <p className="gp-qt-faint gp-qt-spread">{COPY.spread(fmt.money(detail.p10), fmt.money(detail.p50), fmt.money(detail.p90))}</p>
              <p className="gp-qt-eyebrow">{COPY.drivers}</p>
              <ol className="gp-qt-drivers" aria-label={COPY.drivers}>
                {detail.drivers.map((d) => (
                  <li key={d.id} data-driver={d.id}>
                    <div className="gp-qt-srow-head">
                      <span className="gp-qt-srow-label">{d.label}</span>
                      <span className="gp-qt-mono">{indexText(d.total)}</span>
                    </div>
                    <span className="gp-qt-sbar" data-kind="total" style={{ '--v': d.total, '--max': top > 0 ? top : 1 } as CSSProperties} aria-hidden="true">
                      <i />
                    </span>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <div className="gp-qt-empty">
              <p>{COPY.noConfidence}</p>
            </div>
          )}
        </div>
        <div className="gp-qt-conf-edit">
          <p className="gp-qt-eyebrow">{COPY.ranges}</p>
          <ul className="gp-qt-priors" aria-label={COPY.ranges}>
            {defaults.map((p) => (
              <RangeRow key={p.id} prior={p} edit={edits[p.id]} onEdit={(r) => onEdit(p.id, r)} />
            ))}
          </ul>
        </div>
      </div>
    </GlassPanel>
  );
}
