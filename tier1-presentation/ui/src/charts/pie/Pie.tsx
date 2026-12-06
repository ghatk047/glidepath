import { useState } from 'react';
import { fmt } from '../../format';
import { PIE_VIEWBOX, pieGeometry } from './layout';
import { PIE_SLOTS, pieCss } from './styles';

export interface PieSlice {
  readonly key: string;
  readonly label: string;
  /** The slice's value, shown in the legend (formatted by `format`). */
  readonly value: number;
  /** Its share of the whole, 0..1, as tier 2 sent it; it sets the slice's angle. */
  readonly share: number;
}

export interface PieProps {
  slices: readonly PieSlice[];
  /** The whole, shown in the hole. */
  total?: number | undefined;
  /** Caption under the total (`run-rate`). */
  totalLabel?: string;
  format?: (v: number) => string;
  /** Accessible name of the chart. */
  title: string;
}

function PieStyles() {
  return (
    <style href="glidepath-pie" precedence="glidepath">
      {pieCss}
    </style>
  );
}

const slotOf = (i: number) => ((i % PIE_SLOTS) + PIE_SLOTS) % PIE_SLOTS;

/**
 * Donut chart with a legend (UAT-05: savings by broad lever category). Slice angles are tier 2's shares; values and
 * shares are printed as sent, colours are the palette's series tokens by slot. Hovering a slice or its legend row
 * lights both.
 */
export function Pie({ slices, total, totalLabel, format = (v) => fmt.money(v), title }: PieProps) {
  const [hover, setHover] = useState<string | null>(null);
  const geometry = pieGeometry(slices);
  const slot = new Map(slices.map((s, i) => [s.key, slotOf(i)]));
  return (
    <div className="gp-pie" data-hover={hover ?? undefined}>
      <PieStyles />
      <svg className="gp-pie-svg" viewBox={`0 0 ${String(PIE_VIEWBOX)} ${String(PIE_VIEWBOX)}`} role="img" aria-label={title}>
        {geometry.map((g) => {
          const s = slices.find((x) => x.key === g.key)!;
          return (
            <path
              key={g.key}
              className="gp-pie-slice"
              d={g.path}
              data-slice={g.key}
              data-slot={slot.get(g.key)}
              data-hover={hover === g.key || undefined}
              onPointerEnter={() => setHover(g.key)}
              onPointerLeave={() => setHover(null)}
            >
              <title>{`${s.label}: ${format(s.value)} (${fmt.pct(s.share, { digits: 0 })})`}</title>
            </path>
          );
        })}
        {total !== undefined ? (
          <>
            <text className="gp-pie-centre" x={PIE_VIEWBOX / 2} y={PIE_VIEWBOX / 2 + (totalLabel ? 1 : 4)} textAnchor="middle">
              {format(total)}
            </text>
            {totalLabel ? (
              <text className="gp-pie-centre-sub" x={PIE_VIEWBOX / 2} y={PIE_VIEWBOX / 2 + 10} textAnchor="middle">
                {totalLabel}
              </text>
            ) : null}
          </>
        ) : null}
      </svg>
      <ul className="gp-pie-legend">
        {slices.map((s) => (
          <li
            key={s.key}
            data-legend={s.key}
            data-hover={hover === s.key || undefined}
            onPointerEnter={() => setHover(s.key)}
            onPointerLeave={() => setHover(null)}
          >
            <span className="gp-pie-swatch" data-slot={slot.get(s.key)} aria-hidden="true" />
            <span className="gp-pie-name" title={s.label}>
              {s.label}
            </span>
            <span className="gp-pie-value" data-value={s.value}>
              {format(s.value)}
            </span>
            <span className="gp-pie-share" data-share={s.share}>
              {fmt.pct(s.share, { digits: 0 })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
