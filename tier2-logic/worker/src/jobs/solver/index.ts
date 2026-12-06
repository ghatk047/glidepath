/**
 * Solver jobs (JOB-03): `solver.min_risk_mix`, `solver.vp_feasible`, `solver.monte_carlo`, `solver.wave_plan` (SRC-15), and, behind the
 * `JOB_SOLVER_PARETO` / `JOB_SOLVER_SOBOL` flags, `solver.pareto` and `solver.sensitivity`; QNT-04 adds `solver.cvar_frontier` and
 * `solver.sobol`. Importing this module registers them; tests import `runSolverJob`, `registerSolverHandlers` and
 * `registerQuantHandlers` and pass their own deps.
 */
import './register';

export { runSolverJob } from './run';
export type { SolverHandlerSpec, SolverJobResult } from './run';
export { engineCellKey, loadSolverInput, specOf, toEngineParams } from './load';
export type { SolverJobInput } from './load';
export { saveAsScenario, toDraftChange, SOLVER_KIND } from './save';
export type { SavedScenario, SaveInput } from './save';
export { defaultSolverDeps, DEFAULT_STRETCH_PRESETS } from './deps';
export type { DefaultSolverDepsOptions } from './deps';
export { registerQuantHandlers, registerSolverHandlers, quantQueues, solverQueues, CORE_QUEUES, QUANT_QUEUES } from './register';
export { TraceWriter, TRACE_KEEP } from './trace';
export type { TraceSnapshot } from './trace';
export {
  NO_FLAGS,
  QUEUE_CONFIDENCE,
  QUEUE_DEVICE_LIFECYCLE,
  QUEUE_LICENCE_MIX,
  QUEUE_NETWORK_DESIGN,
  QUEUE_LEASEBACK,
  QUEUE_LOCATION_PLAN,
  QUEUE_CVAR_FRONTIER,
  QUEUE_MIN_RISK_MIX,
  QUEUE_MONTE_CARLO,
  QUEUE_PARETO,
  QUEUE_ROBUST_PLAN,
  QUEUE_SENSITIVITY,
  QUEUE_SOBOL,
  QUEUE_VP_FEASIBLE,
  QUEUE_WHY_NOT,
  QUEUE_WAVE_PLAN,
  FEASIBLE_ONLY_PROBLEMS,
  SAVING_PROBLEMS,
  SolverJobError,
  solverFlagsFromEnv,
} from './types';
export type { SolverFlags, SolverJobContext, SolverJobDeps, SolverJobPayload, StoredSolverResult } from './types';
