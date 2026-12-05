/**
 * Bar scale of a set of values tier 2 sent (per-VP bars, compare bars): the largest magnitude, so every
 * bar in the set shares one length unit. Presentation only (like `cockpit/scale.ts`); the CSS draws each
 * bar's magnitude from the raw value (`max(v, -v)`), negatives in the warning tone. `1` when every value
 * is zero or missing, so an empty set draws no bar.
 */
export function barScale(values: Iterable<number | null | undefined>): number {
  let top = 0;
  for (const v of values) {
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    if (v > top) top = v;
    else if (-v > top) top = -v;
  }
  return top > 0 ? top : 1;
}
