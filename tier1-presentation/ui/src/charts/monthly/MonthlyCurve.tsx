import type { LeversMonthlyView } from '@glidepath/api-contract';
import { fmt } from '../../format';
import { tipProps } from '../../overlays/drawer';
import {
  MONTHLY_OFFSETS as O,
  MONTHLY_PLOT,
  MONTHLY_SLOTS,
  MONTHLY_VIEWBOX,
  MONTH_LETTERS,
  MONTH_NAMES,
  monthlyDomain,
  monthlyGeometry,
  type MonthlyDomain,
} from './layout';
import { scaleLinear } from 'd3-scale';
import { monthlyCss } from './styles';

/**
 * Item contract `MonthlyCurve(series, selected)`: `series` is the CON-02 `levers.monthly` view
 * payload as tier 2 sends it (family areas already summed, one series per lever); `selected` is
 * the lever member key whose own series is drawn as the ink line.
 */
export interface MonthlyCurveProps {
  series: LeversMonthlyView;
  /** Lever key of the selected lever (a `series.levers[].key`); none or unknown draws no line. */
  selected?: string | null;
  /** Value axis [floor, ceiling] in $M / month. Defaults to `monthlyDomain(series, selected)`. */
  domain?: MonthlyDomain;
  /** Display names by family key and lever key (the view carries keys only). Default: the key. */
  labels?: Readonly<Record<string, string>>;
  /** Accessible name of the chart, e.g. `Monthly savings in 2027 by lever family`. */
  title?: string;
  className?: string;
  /**
   * `area` (default): the stacked areas of the Levers screen. `bars` (LOC-24): one stacked bar per point of the series, for
   * counts by year; bars carry no direct labels (the caller draws its own legend with the `gp-monthly-swatch` slots).
   */
  mode?: 'area' | 'bars';
  /** Labels under the axis in place of the month letters (a year axis: `Today`, `Y1`...). */
  xLabels?: readonly string[];
  /** `money` (default): `$M / mo`. `count`: whole units such as heads, formatted `1,234`. */
  unit?: 'money' | 'count';
}

/** Colour slots of the bars mode (a categorical run of the tokens: see `styles.ts`) and the share of a step a bar fills. */
export const BAR_SLOTS = 8;
const BAR_FILL = 0.62;

/** Injects the chart CSS once (React 19 hoists and de-duplicates `<style href precedence>`). */
function MonthlyStyles() {
  return (
    <style href="glidepath-monthly" precedence="glidepath">
      {monthlyCss}
    </style>
  );
}

/** Monthly curve (#26): stacked area by family with direct labels, selected lever as an ink line. */
export function MonthlyCurve({
  series,
  selected = null,
  domain,
  labels,
  title = 'Monthly savings by lever family',
  className,
  mode = 'area',
  xLabels,
  unit = 'money',
}: MonthlyCurveProps) {
  const lever = selected === null ? undefined : series.levers.find((l) => l.key === selected);
  const axis = domain ?? monthlyDomain(series, lever);
  const g = monthlyGeometry(series, lever ?? null, axis);
  const name = (key: string) => labels?.[key] ?? key;
  const months = series.families[0]?.values.length ?? lever?.values.length ?? 0;
  const monthName = (i: number) => MONTH_NAMES[i] ?? String(i + 1);
  const pointName = (i: number) => xLabels?.[i] ?? monthName(i);
  const perMonth = (i: number, value: number) => (unit === 'count' ? `${pointName(i)} ${fmt.fte(value)}` : `${pointName(i)} ${fmt.money(value)}/mo`);
  const bars = mode === 'bars';
  const slotOf = (i: number): number => (bars ? i % BAR_SLOTS : i % MONTHLY_SLOTS);
  // bars sit between half-steps so the first and last stay inside the plot
  const steps = months > 0 ? months : 1;
  const barX = scaleLinear()
    .domain([-0.5, steps - 0.5])
    .range([MONTHLY_PLOT.left, MONTHLY_PLOT.right]);
  const barW = ((MONTHLY_PLOT.right - MONTHLY_PLOT.left) / steps) * BAR_FILL;

  // labels from the bottom band up; a band too thin to hold its label, or one closer than the
  // minimum gap to the last kept label, is dropped
  const crowded = new Set<number>();
  let lastY: number | null = null;
  for (const [bi, b] of g.bands.map((b, i) => [i, b] as const).sort((x, y) => y[1].labelY - x[1].labelY)) {
    if (b.labelRoom < O.familyLabelMinBand) crowded.add(bi);
    else if (lastY !== null && Math.abs(lastY - b.labelY) < O.familyLabelMinGap) crowded.add(bi);
    else lastY = b.labelY;
  }

  return (
    <>
      <MonthlyStyles />
      <svg
        className={className ? `gp-monthly ${className}` : 'gp-monthly'}
        viewBox={`0 0 ${MONTHLY_VIEWBOX.width} ${MONTHLY_VIEWBOX.height}`}
        role="group"
        aria-label={title}
      >
        <g aria-hidden="true" data-part="axis">
          {g.ticks.map((t) => (
            <g key={t}>
              <line
                className="gp-monthly-grid"
                x1={MONTHLY_PLOT.left}
                x2={MONTHLY_PLOT.right}
                y1={g.y(t)}
                y2={g.y(t)}
              />
              <text
                data-part="tick"
                x={MONTHLY_PLOT.left - O.tickLabel}
                y={g.y(t) + O.tickBaseline}
                textAnchor="end"
              >
                {unit === 'count' || !g.tickDigits ? fmt.fte(t) : fmt.money(t, { digits: g.tickDigits })}
              </text>
            </g>
          ))}
          {Array.from({ length: months }, (_, i) => (
            <text
              key={i}
              data-part="month"
              x={bars ? barX(i) : g.x(i)}
              y={MONTHLY_VIEWBOX.height - O.monthLabel}
              textAnchor="middle"
            >
              {xLabels?.[i] ?? MONTH_LETTERS[i] ?? i + 1}
            </text>
          ))}
        </g>

        {bars &&
          g.bands.map((b, bi) => (
            <g key={b.family.key} data-part="family" data-family={b.family.key}>
              {b.family.values.map((v, m) => {
                const top = g.y(b.upper[m]!);
                const text = perMonth(m, v);
                return (
                  <rect
                    key={m}
                    className="gp-monthly-bar"
                    data-slot={slotOf(bi)}
                    data-family={b.family.key}
                    data-point={m}
                    x={barX(m) - barW / 2}
                    y={top}
                    width={barW}
                    height={g.y(b.lower[m]!) - top}
                    role="img"
                    aria-label={`${name(b.family.key)} ${text}`}
                    tabIndex={0}
                    {...tipProps<SVGRectElement>(
                      <>
                        <b>{name(b.family.key)}</b>
                        <br />
                        {text}
                      </>,
                    )}
                  />
                );
              })}
            </g>
          ))}
        {!bars && g.bands.map((b, bi) => {
          const key = b.family.key;
          // thin bands crowd the right edge: a label too close to one already drawn is left out
          // (the band keeps its name in the tooltip and the accessible name)
          const shown = !crowded.has(bi);
          const last = b.family.values.length - 1;
          const text = last >= 0 ? perMonth(last, b.family.values[last]!) : '';
          const tip = (
            <>
              <b>{name(key)}</b>
              <br />
              {text}
            </>
          );
          return (
            <g key={key} data-part="family" data-family={key}>
              <path
                className="gp-monthly-area"
                data-slot={slotOf(bi)}
                data-family={key}
                d={b.path}
                role="img"
                aria-label={`${name(key)} ${text}`}
                tabIndex={0}
                {...tipProps<SVGPathElement>(tip)}
              />
              {shown && (
                <text
                  className="gp-monthly-family-label"
                  data-part="family-label"
                  aria-hidden="true"
                  x={MONTHLY_PLOT.right - O.familyLabelInset}
                  y={b.labelY + O.familyLabelBaseline}
                  textAnchor="end"
                >
                  {name(key)}
                </text>
              )}
            </g>
          );
        })}

        {!bars && g.line && lever && (
          <g
            data-part="selected"
            data-lever={lever.key}
            role="img"
            aria-label={`${name(lever.key)} ${perMonth(lever.values.length - 1, lever.values[lever.values.length - 1]!)}`}
          >
            <path className="gp-monthly-line" data-part="line" d={g.line.path} />
            <circle
              className="gp-monthly-end"
              data-part="end-dot"
              cx={g.line.endX}
              cy={g.line.endY}
              r={O.endDotRadius}
            />
          </g>
        )}
      </svg>
    </>
  );
}
