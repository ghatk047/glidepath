/**
 * WHY-01: the words of a why-not, as data. Numbers come from the results, labels from the registry and the tenant's
 * members; nothing here is a business number.
 */
import type { WhyNotProblemId } from '../types';

/** The headline figures compared, in order; `cells` are the metric keys that carry them, by problem. */
export interface Headline {
  readonly id: string;
  readonly label: string;
  /** Registry-style unit used to format it (see `format.ts`). */
  readonly unit: string;
  /** Metric keys to try, first present wins. */
  readonly keys: readonly string[];
  /** Which direction is better for the user. */
  readonly better: 'high' | 'low';
  /** The noun in the sentence ("of net savings"). */
  readonly noun: string;
}

export const HEADLINES: readonly Headline[] = [
  { id: 'net', label: 'Net savings', unit: '$M', keys: ['res.net', 'expected_net', 'netAfter'], better: 'high', noun: 'net savings' },
  { id: 'risk_adjusted', label: 'Risk-adjusted', unit: '$M', keys: ['res.risk'], better: 'high', noun: 'risk-adjusted savings' },
  { id: 'one_time', label: 'One-time cost', unit: '$M', keys: ['res.tot_ot_it', 'res.tot_ot_all'], better: 'low', noun: 'one-time cost' },
  { id: 'p_clear', label: 'Chance to clear', unit: '%', keys: ['p_clear_bar'], better: 'high', noun: 'chance of clearing the bar' },
  { id: 'worst_avg', label: 'Bad-year average', unit: '$M', keys: ['worst_avg'], better: 'high', noun: 'bad-year average' },
];

/** A change smaller than this (in the headline's own unit, after rounding) is "no change". */
export const FLAT_EPS = 0.05;

/** Others' moves smaller than this share of a variable's range are not reported as compensation. */
export const SHIFT_MIN_SHARE = 0.02;
/** Most compensating moves named in the sentence and listed. */
export const SHIFT_LIMIT = 3;
export const SHIFT_NAMED = 2;
/** Most clauses of the cost sentence. */
export const CLAUSE_LIMIT = 3;
/** Share to points. */
export const PERCENT = 100;

/** Phrases of the limits a forced decision can break. */
export const BREACH: Readonly<Record<string, string>> = {
  total: 'savings target',
  one_time_cap: 'one-time cost cap',
  per_vp: 'per-VP bar',
  rate_share: 'rate share',
  us_floor: 'US headcount floor',
  gcc_hiring: 'GCC hiring',
  eps: 'EPS',
  quarterly_one_time: 'quarterly one-time cap',
  launches: 'launch capacity',
  bar: 'bad-year bar',
  limits: 'limits',
};

export const COPY = {
  lever_off: 'Keeping {what} off',
  lever_level: 'Forcing {what} to {value}',
  cell_set: 'Forcing {what} to {value}',
  start_in: 'Starting {what} in {value}',
  and: ' and ',
  gains: 'would gain',
  costs: 'costs',
  of: ' of {noun}',
  raises: 'raises {noun} by {amount}',
  cuts: 'cuts {noun} by {amount}',
  gains_noun: 'gains {amount} of {noun}',
  no_change: 'changes nothing material',
  compensates: 'the solver compensates by {parts}',
  up: 'turning up {what}',
  down: 'turning down {what}',
  later: 'delaying {what}',
  earlier: 'bringing {what} forward',
  not_possible: 'Not possible: forcing {what} breaks the {limit} limit.',
  not_possible_all: 'Not possible: forcing {what} leaves no plan that meets the limits.',
  with_all_forced: 'Forcing {what} changes nothing: it is already the plan.',
} as const;

/** Problems whose headline is an expectation over futures (their pass/fail is the bad-year bar). */
export const BAR_PROBLEMS: readonly WhyNotProblemId[] = ['robust_plan'];

export const fill = (template: string, values: Readonly<Record<string, string>>): string =>
  template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '');
