import type { StudyDataCell, StudyDataUnit } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';

export const NONE = '–';

/** A tier 2 value as its unit says. Formatting only: nothing is added, scaled or derived. */
export function cellText(v: StudyDataCell | undefined, unit: StudyDataUnit): string {
  if (v === null || v === undefined) return NONE;
  if (typeof v === 'string') return v;
  switch (unit) {
    case 'usd_m':
      return fmt.money(v);
    case 'usd':
      return `$${fmt.fte(v)}`;
    case 'years':
      return fmt.mult(v, { digits: 1 }).replace('×', '');
    case 'pct':
      return fmt.pct(v);
    default:
      return fmt.fte(v);
  }
}

/** The fuller figure for a hover. */
export function cellTitle(v: StudyDataCell | undefined, unit: StudyDataUnit): string | undefined {
  return typeof v === 'number' && unit === 'usd_m' ? fmt.money(v, { digits: 4 }) : undefined;
}
