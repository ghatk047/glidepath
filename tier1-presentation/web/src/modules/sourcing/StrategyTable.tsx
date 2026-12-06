import type { StrategyComparison, StrategyPercentiles, StrategyResult, StrategyRowId } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';

type Row = { id: StrategyRowId; label: string; hero?: boolean };
/** The rows of the compare table, in reading order. */
const ROWS: readonly Row[] = [
  { id: 'net', label: 'NET · 3Y', hero: true },
  { id: 'npv', label: 'NPV' },
  { id: 'savings', label: 'SAVINGS' },
  { id: 'transition', label: 'TRANSITION' },
  { id: 'dualRun', label: 'DUAL RUN' },
  { id: 'ktRisk', label: 'KT RISK' },
  { id: 'hhi', label: 'HHI' },
  { id: 'topVendor', label: 'TOP VENDOR' },
];

const rangeText = (p: StrategyPercentiles) => `${fmt.money(p.p10)} – ${fmt.money(p.p90)}`;

/** P10–P90 whisker with the P50 mark: positions are CSS `calc()` from the numbers tier 2 sent (`--lo`..`--hi` over all columns). */
function Whisker({ p, lo, hi }: { p: StrategyPercentiles; lo: number; hi: number }) {
  return (
    <span className="gp-sl-whisker" style={{ '--lo': lo, '--hi': hi, '--a': p.p10, '--m': p.p50, '--b': p.p90 } as React.CSSProperties} aria-hidden="true">
      <i className="band" />
      <i className="mid" />
    </span>
  );
}

function Cell({ row, s, lo, hi }: { row: Row; s: StrategyResult; lo: number; hi: number }) {
  switch (row.id) {
    case 'net':
      return (
        <>
          <strong className="gp-sl-hero" data-value={s.range.net.p50}>{fmt.money(s.range.net.p50)}</strong>
          <Whisker p={s.range.net} lo={lo} hi={hi} />
          <small className="gp-src-sub">{rangeText(s.range.net)}</small>
        </>
      );
    case 'npv':
    case 'savings':
    case 'transition':
    case 'dualRun': {
      const p = s.range[row.id];
      return (
        <>
          <span data-value={p.p50}>{fmt.money(p.p50)}</span>
          <small className="gp-src-sub">{rangeText(p)}</small>
        </>
      );
    }
    case 'ktRisk':
      return (
        <>
          <span data-value={s.ktRisk}>{fmt.pct(s.ktRisk)}</span>
          <small className="gp-src-sub">overrun {fmt.pct(s.pOverrun)}</small>
        </>
      );
    case 'hhi':
      return (
        <>
          <span data-value={s.concentration.hhiAfter}>{fmt.fte(s.concentration.hhiAfter)}</span>
          <small className="gp-src-sub">from {fmt.fte(s.concentration.hhiBefore)}</small>
        </>
      );
    case 'topVendor':
      return (
        <>
          <span data-value={s.concentration.topShareAfter}>{fmt.pct(s.concentration.topShareAfter)}</span>
          <small className="gp-src-sub" title={s.concentration.topVendor ?? undefined}>{s.concentration.topVendor ?? '-'}</small>
        </>
      );
  }
}

/** Skeleton cells while the first comparison is out. */
export function TableSkeleton({ columns }: { columns: number }) {
  return (
    <table className="gp-sl-table" aria-busy="true" aria-label="Strategy comparison">
      <tbody>
        {ROWS.map((r) => (
          <tr key={r.id}>
            <th scope="row">{r.label}</th>
            {Array.from({ length: columns }, (_, i) => (
              <td key={i}>
                <span className="gp-sl-skel" />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The compare table: a column per strategy, tier 2's `best` marks the better value of each row. */
export function StrategyTable({ data, stale, onSave }: { data: StrategyComparison; stale: boolean; onSave(id: string): void }) {
  const { lo, hi } = data.extent.net;
  return (
    <table className={stale ? 'gp-sl-table gp-src-stale' : 'gp-sl-table'} aria-label="Strategy comparison" aria-busy={stale || undefined}>
      <thead>
        <tr>
          <td />
          {data.strategies.map((s) => (
            <th key={s.id} scope="col" data-strategy={s.id} title={s.name}>
              {s.name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {ROWS.map((r) => (
          <tr key={r.id} data-row={r.id} data-hero={r.hero ? '' : undefined}>
            <th scope="row">{r.label}</th>
            {data.strategies.map((s) => (
              <td key={s.id} data-strategy={s.id}>
                {data.best[r.id] === s.id && (
                  <i className="gp-sl-best" data-best="" role="img" aria-label="best in row" />
                )}
                <Cell row={r} s={s} lo={lo} hi={hi} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td />
          {data.strategies.map((s) => (
            <td key={s.id}>
              <button type="button" className="gp-src-more" data-save={s.id} aria-label={`Save ${s.name} as scenario`} onClick={() => onSave(s.id)}>
                Save as scenario
              </button>
            </td>
          ))}
        </tr>
      </tfoot>
    </table>
  );
}

const W = 360;
const H = 96;
const PAD = 4;

/** Cumulative net P50 by month, one line per strategy with a direct label at its end. */
export function CumulativeLines({ data }: { data: StrategyComparison }) {
  const { lo, hi } = data.extent.cumulative;
  const span = hi - lo || 1;
  const n = data.horizonMonths - 1 || 1;
  const x = (m: number) => PAD + (m / n) * (W - 2 * PAD - 70);
  const y = (v: number) => H - PAD - ((v - lo) / span) * (H - 2 * PAD);
  return (
    <svg className="gp-sl-lines" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Cumulative net by month, P50">
      <line className="zero" x1={PAD} x2={W - PAD - 70} y1={y(0)} y2={y(0)} />
      {data.strategies.map((s, i) => (
        <g key={s.id} data-series={i + 1} data-strategy={s.id}>
          <polyline fill="none" points={s.monthlyNetP50.map((v, m) => `${x(m)},${y(v)}`).join(' ')} />
          <text x={x(n) + 4} y={y(s.monthlyNetP50[n] ?? 0)} dominantBaseline="middle">
            {s.name.length > 12 ? `${s.name.slice(0, 11)}…` : s.name}
          </text>
        </g>
      ))}
    </svg>
  );
}
