import { EM_DASH, fmt, type PercentScale } from '@glidepath/ui/format';
import { formatByUnit } from '@glidepath/ui/inputs/slider';

/** Digits for a unit with no `fmt` kind (`months`, `$/gal`): two, like a 0.01 step. */
const OTHER_STEP = 0.01;

/**
 * Display of a result value or delta tier 2 sent, by the unit the bundle (or compare row) names.
 * Presentation only: every number is shown as received.
 */
export function valueText(
  v: number | null | undefined,
  unit: string | undefined,
  scale?: PercentScale | null,
  signed = false,
): string {
  if (unit !== undefined && unit.startsWith('%')) return `${fmt.pct(v, { scale, signed })}${unit.slice(1)}`;
  switch (unit) {
    case 'FTE':
      return fmt.fte(v, { signed });
    case 'x':
      return fmt.mult(v, { signed });
    case '$M':
    case undefined:
      return fmt.money(v, { signed });
    default:
      if (typeof v !== 'number' || !Number.isFinite(v)) return EM_DASH;
      return `${signed && v > 0 ? '+' : ''}${formatByUnit(v, unit, OTHER_STEP)}`;
  }
}

export const deltaText = (
  v: number | null | undefined,
  unit: string | undefined,
  scale?: PercentScale | null,
): string => valueText(v, unit, scale, true);

/** Lever intensity (unit x) as the slider label shows it. */
export const intensityText = (k: number): string => fmt.mult(k);

/** Phasing shift in months, signed. */
export const monthsText = (n: number): string => fmt.fte(n, { signed: true });
