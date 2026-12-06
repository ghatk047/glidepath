/**
 * The package's problem implementations, one per `solvers.json` problem id. Each later SOL item replaces
 * its entry; until then the entry rejects with NOT_IMPLEMENTED naming the item.
 */
import type { ProblemTable } from '../run';
import type { ProblemId } from '../types';
import { breakevenProblem, goalSeekProblem } from './goal-seek';
import { monteCarlo } from './monte-carlo';

/** Backlog item that implements each problem (docs/backlog/SOL.md, SRC.md, QNT.md). */
export const PENDING_PROBLEMS: Readonly<Record<ProblemId, string>> = {
  goal_seek: 'SOL-02',
  breakeven: 'SOL-02',
  scenario_blend: 'SOL-03',
  min_risk_mix: 'SOL-04',
  vp_feasible: 'SOL-05',
  monte_carlo: 'SOL-06',
  sensitivity: 'SOL-07',
  stress_presets: 'SOL-08',
  pareto: 'SOL-09',
  wave_plan: 'SRC-14',
  cvar_frontier: 'QNT-02',
  sobol: 'QNT-03',
  robust_plan: 'CNF-01',
  confidence: 'CNF-01',
  why_not: 'WHY-01',
  device_lifecycle: 'DEV-17',
  licence_mix: 'LIC-20',
  network_design: 'TEL-16',
  leaseback: 'SLB-15',
  location_plan: 'LOC-24',
};

export const PROBLEMS: ProblemTable = {
  goal_seek: goalSeekProblem,
  breakeven: breakevenProblem,
  scenario_blend: async (run, params) => (await import('./blend')).scenarioBlendProblem(run, params),
  min_risk_mix: async (run, params) => (await import('./reference-points')).minRiskMixWithReferences(run, params),
  pareto: async (run, params) => (await import('./pareto')).paretoProblem(run, params),
  vp_feasible: async (run, params) => (await import('./vp-feasible')).vpFeasibleProblem(run, params),
  monte_carlo: monteCarlo,
  sensitivity: async (run, params) => (await import('./sensitivity')).sensitivity(run, params),
  stress_presets: async (run, params) => (await import('./stress')).stressPresetsProblem(run, params),
  wave_plan: async (run, params) => (await import('./wave-plan')).wavePlanProblem(run, params),
  cvar_frontier: async (run, params) => (await import('../quant/frontier')).cvarFrontierProblem(run, params),
  sobol: async (run, params) => (await import('../quant/sobol')).sobolProblem(run, params),
  robust_plan: async (run, params) => (await import('../quant/robust-plan')).robustPlanProblem(run, params),
  confidence: async (run, params) => (await import('../quant/confidence')).confidenceProblem(run, params),
  why_not: async (run, params) => (await import('../why-not/why-not')).whyNotProblem(run, params),
  device_lifecycle: async (run, params) => (await import('../studies/devices')).deviceLifecycleProblem(run, params),
  licence_mix: async (run, params) => (await import('../studies/licences')).licenceMixProblem(run, params),
  network_design: async (run, params) => (await import('../studies/network')).networkDesignProblem(run, params),
  leaseback: async (run, params) => (await import('../studies/leaseback')).leasebackProblem(run, params),
  location_plan: async (run, params) => (await import('../studies/location')).locationPlanProblem(run, params),
};
