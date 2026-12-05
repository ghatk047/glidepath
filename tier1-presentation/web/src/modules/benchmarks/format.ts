import { fmt } from '@glidepath/ui/format';

/**
 * Display of one benchmark value by its unit. Values are tier 2's, shown as sent: only the digits
 * shown are chosen here (enough to keep what the source published). Percent units are stored in
 * points (3.6 is 3.6%); USD units show dollars with cents under 1,000; anything else a bare number.
 */
const decimalsOf = (v: number, cap: number): number => {
  const s = String(Math.abs(v));
  if (/e/i.test(s)) return cap;
  const dot = s.indexOf('.');
  return dot < 0 ? 0 : Math.min(s.length - dot - 1, cap);
};

export function showValue(v: number, unit: string): string {
  if (unit.startsWith('%')) return fmt.pct(v, { scale: 'points', digits: decimalsOf(v, 2) });
  if (unit.startsWith('USD')) {
    return fmt.eps(v, { digits: Math.max(decimalsOf(v, 6), Math.abs(v) < 1000 ? 2 : 0) });
  }
  return fmt.eps(v, { digits: decimalsOf(v, 4) }).replace('$', '');
}

/** The unit next to the value; a percent unit drops its `%` because the value carries it. */
export function showUnit(unit: string): string {
  return unit.startsWith('%') ? unit.slice(1).trim() : unit;
}

/** `2026-12-04T10:00:00.000Z` to `2026-12-04`; a date stays as it is. */
export const dayOf = (iso: string): string => iso.slice(0, 10);

/** Host of a source URL, the visible text of its link. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}
