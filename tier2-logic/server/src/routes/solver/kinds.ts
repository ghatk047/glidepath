import type { ProblemId } from '@glidepath/api-contract';
import type { SolverRunKind } from '@glidepath/data-access';

/**
 * `solver_run.kind` of each problem (JOB-02 note: the route maps). The column predates the problem list, so
 * several problems share a kind: both optimisers are `optimize`, a stress run is a `sensitivity` of named
 * shocks. The kind is only a label for lists: `spec.problem` decides what runs and which queue gets the job.
 */
export const KIND_OF_PROBLEM: Readonly<Record<ProblemId, SolverRunKind>> = {
  goal_seek: 'goal_seek',
  breakeven: 'breakeven',
  scenario_blend: 'blend',
  min_risk_mix: 'optimize',
  pareto: 'pareto',
  vp_feasible: 'optimize',
  monte_carlo: 'monte_carlo',
  sensitivity: 'sensitivity',
  stress_presets: 'sensitivity',
  wave_plan: 'optimize',
  // NXT-02: the quant problems (QNT-02, QNT-03), worker jobs on `solver.cvar_frontier` and `solver.sobol` (QNT-04).
  cvar_frontier: 'optimize',
  sobol: 'sensitivity',
  // CNF-01: the bad-year plan is an optimiser, the confidence test a sensitivity of named stress families.
  robust_plan: 'optimize',
  confidence: 'sensitivity',
  // WHY-01: a re-run of an optimiser with a decision pinned.
  why_not: 'optimize',
  // DEV-17: the studies are optimisers of a lever input (kind `optimize`, STU-01).
  device_lifecycle: 'optimize',
  // LIC-20
  licence_mix: 'optimize',
  // TEL-16
  network_design: 'optimize',
  // SLB-15
  leaseback: 'optimize',
  // LOC-24
  location_plan: 'optimize',
};

export const solverKind = (problem: ProblemId): SolverRunKind => KIND_OF_PROBLEM[problem];
