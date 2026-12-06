import { fmt } from '@glidepath/ui/format';
import { formatByUnit } from '@glidepath/ui/inputs/slider';
import type { TraceConstraint } from '@glidepath/api-contract';
import { CONSTRAINT_LABEL } from './copy';
import type { QuantProblem } from './params';

/** Display of the numbers tier 2 sent. Presentation only: nothing here changes a value. */

const PLAIN_STEP = 0.001;
const SECONDS_STEP = 0.1;
const MS_PER_S = 1000;

/** A plain number to three decimals (trust radius, variance). */
export const plain = (v: number): string => formatByUnit(v, '', PLAIN_STEP);

/** A Sobol index (a share of variance) as a percentage. */
export const indexText = (v: number): string => fmt.pct(v);

/** A whole count (iterations, samples). */
export const count = (v: number | null | undefined): string => fmt.fte(v);

/** A trace objective: E[net] in $M for the frontier and the bad-year plan, the leading total index for Sobol, P(at bar) for the confidence test. */
export const objectiveText = (problem: QuantProblem, v: number): string =>
  problem === 'cvar_frontier' || problem === 'robust_plan' ? fmt.money(v) : indexText(v);

/** A trace constraint's value or limit, in its own unit. */
export function constraintValue(problem: QuantProblem, name: string, v: number): string {
  if (problem === 'cvar_frontier') return name === 'cvar' || name === 'var' ? fmt.money(v) : plain(v);
  if (problem === 'robust_plan') return fmt.money(v);
  if (problem === 'confidence') return indexText(v);
  return name === 'variance' ? plain(v) : indexText(v);
}

export const constraintLabel = (name: string): string => CONSTRAINT_LABEL[name] ?? name;

/** The constraint the gauge and the tape show: the first one held to a limit, else the first reported. */
export const leadConstraint = (cs: readonly TraceConstraint[]): TraceConstraint | undefined =>
  cs.find((c) => c.limit !== null) ?? cs[0];

/** Display timing (presentation only): milliseconds as seconds. */
export const secondsText = (ms: number | null): string =>
  ms === null ? fmt.fte(null) : formatByUnit(ms / MS_PER_S, 's', SECONDS_STEP);

/** Display timing (presentation only): tier 2's sample count over the elapsed display time. */
export const rate = (samples: number | undefined, ms: number | null): number | null =>
  samples === undefined || ms === null || ms <= 0 ? null : (samples * MS_PER_S) / ms;

/** [min, max] of the values for scaling a chart (a plain scan; an empty or flat set gets a unit span). */
export function extent(values: readonly number[]): [number, number] {
  let lo = values[0] ?? 0;
  let hi = values[0] ?? 1;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return lo === hi ? [lo - 1, hi + 1] : [lo, hi];
}
