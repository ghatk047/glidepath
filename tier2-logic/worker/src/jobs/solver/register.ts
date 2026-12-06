import type { JsonValue } from '@glidepath/domain';
import { defaultRegistry } from '../../runtime';
import type { HandlerRegistry, JobContext } from '../../runtime';
import { defaultSolverDeps } from './deps';
import { runSolverJob } from './run';
import type { SolverHandlerSpec } from './run';
import {
  NO_FLAGS,
  QUEUE_CONFIDENCE,
  QUEUE_CVAR_FRONTIER,
  QUEUE_MIN_RISK_MIX,
  QUEUE_MONTE_CARLO,
  QUEUE_PARETO,
  QUEUE_ROBUST_PLAN,
  QUEUE_SENSITIVITY,
  QUEUE_SOBOL,
  QUEUE_VP_FEASIBLE,
  QUEUE_WAVE_PLAN,
  QUEUE_WHY_NOT,
  QUEUE_DEVICE_LIFECYCLE,
  QUEUE_LICENCE_MIX,
  QUEUE_NETWORK_DESIGN,
  QUEUE_LEASEBACK,
  QUEUE_LOCATION_PLAN,
  solverFlagsFromEnv,
} from './types';
import type { SolverFlags, SolverJobDeps, SolverJobPayload } from './types';

interface QueueDef {
  readonly queue: string;
  readonly handler: SolverHandlerSpec;
}

/** The queues every build has. */
export const CORE_QUEUES: readonly QueueDef[] = [
  { queue: QUEUE_MIN_RISK_MIX, handler: { problem: 'min_risk_mix' } },
  { queue: QUEUE_VP_FEASIBLE, handler: { problem: 'vp_feasible' } },
  { queue: QUEUE_MONTE_CARLO, handler: { problem: 'monte_carlo' } },
  { queue: QUEUE_WAVE_PLAN, handler: { problem: 'wave_plan' } },
];
/** Queues that wait for their solver: SOL-09 (pareto) and SOL-10 (Sobol), each behind a flag. */
export const PARETO_QUEUE: QueueDef = { queue: QUEUE_PARETO, handler: { problem: 'pareto' } };
export const SOBOL_QUEUE: QueueDef = { queue: QUEUE_SENSITIVITY, handler: { problem: 'sensitivity', method: 'sobol' } };

const defsFor = (flags: SolverFlags): QueueDef[] => [
  ...CORE_QUEUES,
  ...(flags.pareto ? [PARETO_QUEUE] : []),
  ...(flags.sobol ? [SOBOL_QUEUE] : []),
];

/** Queue names `registerSolverHandlers` registers for `flags`. */
export const solverQueues = (flags: SolverFlags = NO_FLAGS): string[] => defsFor(flags).map((q) => q.queue);

/**
 * QNT-04: the quant queues, `solver.cvar_frontier` and `solver.sobol`, which the server's `POST /solver-runs` sends
 * those problems to (`solver.<problem>`). Always on (their solvers are in the build), registered by
 * {@link registerQuantHandlers} beside the JOB-03 set.
 */
export const QUANT_QUEUES: readonly QueueDef[] = [
  { queue: QUEUE_CVAR_FRONTIER, handler: { problem: 'cvar_frontier' } },
  { queue: QUEUE_SOBOL, handler: { problem: 'sobol' } },
  // CNF-01
  { queue: QUEUE_ROBUST_PLAN, handler: { problem: 'robust_plan' } },
  { queue: QUEUE_CONFIDENCE, handler: { problem: 'confidence' } },
  // WHY-01
  { queue: QUEUE_WHY_NOT, handler: { problem: 'why_not' } },
  // DEV-17
  { queue: QUEUE_DEVICE_LIFECYCLE, handler: { problem: 'device_lifecycle' } },
  // LIC-20
  { queue: QUEUE_LICENCE_MIX, handler: { problem: 'licence_mix' } },
  // TEL-16
  { queue: QUEUE_NETWORK_DESIGN, handler: { problem: 'network_design' } },
  // SLB-15
  { queue: QUEUE_LEASEBACK, handler: { problem: 'leaseback' } },
  // LOC-24
  { queue: QUEUE_LOCATION_PLAN, handler: { problem: 'location_plan' } },
];

/** Queue names `registerQuantHandlers` registers. */
export const quantQueues = (): string[] => QUANT_QUEUES.map((q) => q.queue);

function register(registry: HandlerRegistry, defs: readonly QueueDef[], deps: () => SolverJobDeps): void {
  for (const { queue, handler } of defs) {
    registry.registerHandler<SolverJobPayload>(queue, async (ctx: JobContext<SolverJobPayload>) => {
      const out = await runSolverJob(ctx, handler, deps());
      return out.stored as JsonValue;
    });
  }
}

/**
 * Registers the solver handlers on `registry`: `solver.min_risk_mix`, `solver.vp_feasible`,
 * `solver.monte_carlo`, `solver.wave_plan` (SRC-15), and with the flags `solver.pareto` (SOL-09) and `solver.sensitivity` (SOL-10, Sobol
 * only). `deps` is resolved on the first job, so importing the module touches no spec files.
 */
export function registerSolverHandlers(
  registry: HandlerRegistry,
  deps: () => SolverJobDeps,
  flags: SolverFlags = NO_FLAGS,
): void {
  register(registry, defsFor(flags), deps);
}

/** QNT-04: registers `solver.cvar_frontier` and `solver.sobol` on `registry` (the same handler as every solver job). */
export function registerQuantHandlers(registry: HandlerRegistry, deps: () => SolverJobDeps): void {
  register(registry, QUANT_QUEUES, deps);
}

let shared: SolverJobDeps | undefined;
const sharedDeps = (): SolverJobDeps => (shared ??= defaultSolverDeps());
registerSolverHandlers(defaultRegistry, sharedDeps, solverFlagsFromEnv());
registerQuantHandlers(defaultRegistry, sharedDeps);
