import { toCellKey, type SolverObjective } from '@glidepath/api-contract';

/**
 * Path copy and the spec ids it binds (03_screens "Find a path"; solvers.json `min_risk_mix`).
 * Ids are verbatim from `docs/spec`; words are UX copy. No numbers: every value on the screen
 * comes from tier 2 (the session or a solver run).
 */

/** `min_risk_mix.objective_options`, in the render's order, with the render's words. */
export const OBJECTIVES: readonly {
  readonly id: SolverObjective;
  readonly label: string;
  /** Lower-case name in the result header ("Path found · lowest risk"). */
  readonly short: string;
}[] = [
  { id: 'min_risk_exposure', label: 'Lowest delivery risk', short: 'lowest risk' },
  { id: 'max_risk_adjusted_net', label: 'Most risk-adjusted savings', short: 'most risk-adjusted' },
  { id: 'min_one_time', label: 'Least one-time cost', short: 'least one-time' },
  { id: 'min_people_impact', label: 'Fewest people moves', short: 'fewest people moves' },
  { id: 'min_change', label: 'Smallest change from plan', short: 'smallest change' },
];

/** solvers.json: `min_risk_exposure` is the default objective. */
export const DEFAULT_OBJECTIVE: SolverObjective = 'min_risk_exposure';

/** solvers.json `methods`: `explainable` is the default in the UI (an ordered list of moves). */
export const METHOD = 'explainable' as const;

/**
 * Goal: the bar (`res.bar`) is shown; editing it sets the target. UAT-07: the target moved here from Build, beside the
 * solver (the Cockpit gauge shows it read only; the Cockpit's "Your inputs" still lists it as a registry hero input): `g.target_net`, or `g.target_pct` when `g.target_mode`
 * says the target is a percentage, plus `g.absorb_growth` (whether savings must also cover cost growth).
 */
export const GOAL_NODE = 'res.bar';
export const TARGET_VARIABLE = 'g.target_net';
export const TARGET_PCT_VARIABLE = 'g.target_pct';
export const TARGET_MODE_VARIABLE = 'g.target_mode';
export const ABSORB_VARIABLE = 'g.absorb_growth';
/** `g.target_mode` value for "target as a percentage" (registry enum). */
export const TARGET_MODE_PCT = 2;
/** The bar's parts: target and cost growth (`res.bar = res.target + base.headwinds` when growth is absorbed). */
export const TARGET_NODE = 'res.target';
export const GROWTH_NODE = 'base.headwinds';

/** Nodes the optional constraints act on (solvers.json `us_floor`, `one_time_cap`). */
export const FLOOR_NODE = 'res.fte_us';
export const CAP_NODE = 'res.tot_ot_it';

/** `SolverResult.metrics` keys: cell keys of the headline nodes. */
export const METRIC = {
  net: toCellKey('res.net'),
  gap: toCellKey('res.gap'),
  risk: toCellKey('res.risk'),
  oneTime: toCellKey('res.tot_ot_it'),
  fteUs: toCellKey('res.fte_us'),
  eps: toCellKey('br.eps27'),
} as const;

/**
 * Metrics named by tier 2 (not cells): expected non-delivery (`min_risk_exposure`), and its
 * references per scenario key, `risk_exposure[C]`, `risk_exposure[D]` (the render's
 * "C: $37.3M · D: $54.8M"); search size `evaluations`, `steps`.
 */
export const RISK_EXPOSURE = 'risk_exposure';
export const EVALUATIONS = 'evaluations';
export const STEPS = 'steps';

/** The net and bar cells the Monte Carlo odds and the savings-vs-risk bar line read. */
export const NET_CELL = toCellKey('res.net');
export const BAR_CELL = toCellKey('res.bar');

/**
 * Savings vs risk (MOD-07): the four labelled points. "Path" is the run's own
 * (`res.net[]`, `risk_exposure`); the comparison points read the reference pair tier 2 reports on the same
 * `min_risk_mix` run (SOL-13), `net[<key>]` and `risk_exposure[<key>]` for C, D and `allvps`, so one run draws
 * all four. A point renders only when both of its metrics are present (a tenant without the C and D presets
 * has none). The frontier curve comes from a `pareto` run's points.
 */
export const RISK_REF = (key: string): string => `${RISK_EXPOSURE}[${key}]`;
export const NET_REF = (key: string): string => `net[${key}]`;
export const SCATTER_REFS: readonly { readonly key: string; readonly label: string }[] = [
  { key: 'C', label: 'C' },
  { key: 'allvps', label: 'All VPs' },
  { key: 'D', label: 'D' },
];
export const PATH_POINT = 'Path';

/** Odds (MOD-07): P(`res.net` ≥ `res.bar`) per scenario and the net histogram, from Monte Carlo. */
export const ODDS = { net: NET_CELL, bar: BAR_CELL } as const;

/**
 * What moves net most (MOD-07): policy and timing inputs are amber, levers blue (04 inventory #22;
 * 01_moodboard). Tier 2 classifies each input (`category` on every sensitivity row, SOL-13); tier 1
 * only maps the word to a colour. How many bars the panel shows is display.
 */
export const TORNADO_TOP = 10;

/** Preset keys of the quick blend (`scenario_blend`), as the render's "Blend C → D". */
export const BLEND_PAIR = { from: 'C', to: 'D' } as const;

/** Rows of "Compare with C": the start scenario's cells beside the result's metrics. */
export const COMPARE_ROWS: readonly {
  readonly label: string;
  readonly node: string;
  readonly format: 'money' | 'fte' | 'eps';
}[] = [
  { label: 'Net', node: 'res.net', format: 'money' },
  { label: 'Risk-adjusted', node: 'res.risk', format: 'money' },
  { label: 'One-time in IT', node: 'res.tot_ot_it', format: 'money' },
  { label: 'US headcount', node: 'res.fte_us', format: 'fte' },
  { label: 'EPS 27', node: 'br.eps27', format: 'eps' },
];

/** Two-digit calendar year label (`2027` → `CY27`). Text only. */
export const cy = (year: number): string => `CY${String(year).slice(-2)}`;

export const COPY = {
  module: 'Find a path',
  goal: 'Goal',
  goalNote: (year: string | null) => (year ? `net, ${year}` : 'net'),
  editGoal: 'Edit the net target',
  target: 'Target',
  growth: 'growth',
  absorbGrowth: 'Absorb growth',
  optimiseFor: 'Optimise for',
  holdTo: 'Hold to',
  perVp: 'Every VP clears its own bar',
  usFloor: 'US headcount ≥',
  usFloorName: 'US headcount floor',
  gccHiring: 'GCC hiring ≤',
  gccHiringName: 'GCC hiring capacity, FTE',
  oneTimeCap: 'One-time in IT ≤',
  oneTimeCapName: 'One-time in IT cap, $M',
  stretch: 'No lever past full stretch',
  estimates: 'Estimates stay fixed',
  alwaysOn: 'always on',
  find: 'Find a path',
  finding: 'Finding a path…',
  blendAction: (from: string, to: string) => `Blend ${from} → ${to}`,
  result: 'Path',
  found: (objective: string) => `Path found · ${objective}`,
  notFound: (objective: string) => `No path found · ${objective}`,
  searching: (objective: string) => `Finding a path · ${objective}`,
  blendFound: (from: string, to: string) => `Blend ${from} → ${to}`,
  blendAt: (pct: string, from: string, to: string) =>
    `Bar cleared ${pct} of the way from ${from} to ${to}`,
  noBlend: (from: string, to: string) => `No mix of ${from} and ${to} clears the bar`,
  search: (evaluations: string, steps: string) => `${evaluations} evaluations · ${steps} steps`,
  empty: 'No path on this scenario yet.',
  barCleared: 'Bar cleared',
  barShort: 'Bar not cleared',
  riskExposure: 'Risk exposure',
  oneTimeIt: 'One-time in IT',
  usHeadcount: 'US headcount',
  unchanged: 'unchanged',
  fromNow: (value: string) => `from ${value}`,
  eps: 'EPS 27',
  moves: (from: string) => `Moves from ${from}, most valuable first`,
  tick: (from: string) => `grey tick = ${from}`,
  save: 'Save as scenario',
  saving: 'Saving…',
  saved: 'Saved as scenario',
  compare: (from: string) => `Compare with ${from}`,
  compareTable: (from: string) => `Path compared with ${from}`,
  pathColumn: 'Path',
  failed: 'The run failed.',

  // Savings vs risk (4)
  savingsRisk: 'Savings vs risk',
  savingsUnit: '$M',
  savingsChart: 'Net savings versus risk exposure',
  frontierNote: 'Line: frontier through solved bars; ringed point is the current bar',
  frontierPoint: (bar: string, net: string, risk: string) =>
    `Bar ${bar}: net ${net}, risk exposure ${risk}`,
  barLineLabel: (value: string) => `Bar ${value}`,

  // Odds (4)
  odds: 'Odds of clearing',
  oddsRunsEach: (runs: string) => `${runs} runs each`,
  clearsBar: 'clears the bar',
  oddsNote: 'Delivery weighted by lever confidence.',
  notSimulated: (name: string) => `${name} has not been simulated.`,
  runTrials: (trials: string | null) => (trials === null ? 'Run trials' : `Run ${trials} trials`),
  distribution: (name: string) => `Distribution of net savings for ${name}`,
  startFailed: 'The run could not start',

  // What moves net most (4)
  tornado: 'What moves net most',
  swingUnit: 'swing $M',
  tornadoChart: 'What moves net savings most',
  tornadoNote: 'Amber: policy and timing, not levers',
  runSensitivity: 'Run sensitivity',
  noSensitivity: 'This scenario has not been analysed.',
} as const;
