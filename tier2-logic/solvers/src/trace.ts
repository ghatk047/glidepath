/**
 * QNT-01: the solver trace protocol, an iteration log every solver may stream while it runs (contract
 * `SolverTrace`, `contract/api-contract/src/quant.ts`, which rides on WS `job` messages as `trace`).
 *
 * A solver reports one event per natural iteration (a greedy step, a Monte Carlo batch, a seek batch, an
 * outer iteration of the frontier) through `SolverRun.trace(build, final)`. The throttle here keeps the
 * stream bounded and deterministic, by iteration count and never by clock: an event passes when it is the
 * 1st, (1 + every)th, (1 + 2·every)th … report of the run and fewer than `limit` have passed; the run's one
 * `final` event always passes. `build` is called only for an event that passes, so a run without a sink
 * computes nothing for its trace. A sink never changes a result: events are built from numbers the solver
 * already holds, with no engine call and no checkpoint.
 *
 * Events are cleaned to the contract's schema before they leave: an event whose `objective` or `bestSoFar`
 * is not finite is dropped (it does not count), constraints with a non-finite value or limit are left out,
 * `samples` must be a non-negative integer, and `note` is collapsed to one line (absent when empty).
 */
import { SolverError } from './errors';

/** One constraint of a trace event: held when `value <= limit`; `limit` null for a quantity with no bound. */
export interface TraceConstraint {
  readonly name: string;
  readonly value: number;
  readonly limit: number | null;
}

/**
 * One iteration log row (contract `SolverTrace`): `objective` at the iteration, `bestSoFar` the incumbent's,
 * `samples` the evaluations so far (engine lanes or draws), `note` a one-line comment.
 */
export interface SolverTrace {
  readonly iter: number;
  readonly objective: number;
  readonly bestSoFar: number;
  readonly constraints: readonly TraceConstraint[];
  readonly samples?: number;
  readonly note?: string;
}

/** The sink of a run's trace events (`RunOptions.onTrace`). */
export type TraceFn = (event: SolverTrace) => void;

/** Default stride: every report passes until the limit. */
export const TRACE_EVERY = 1;
/** Default cap on the events of one run (the final event comes on top). */
export const TRACE_LIMIT = 256;

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const count = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;

/** The event cleaned to the contract's schema, or null when it cannot be (see the module comment). */
export function cleanTrace(e: SolverTrace): SolverTrace | null {
  if (!finite(e.objective) || !finite(e.bestSoFar) || !count(e.iter)) return null;
  const constraints = e.constraints
    .filter((c) => c.name.trim() !== '' && finite(c.value) && (c.limit === null || finite(c.limit)))
    .map((c) => ({ name: c.name.trim(), value: c.value, limit: c.limit }));
  const note = e.note?.replace(/\s+/g, ' ').trim();
  return {
    iter: e.iter,
    objective: e.objective,
    bestSoFar: e.bestSoFar,
    constraints,
    ...(count(e.samples) ? { samples: e.samples } : {}),
    ...(note === undefined || note === '' ? {} : { note }),
  };
}

/** Bounded, iteration-decimated trace stream of one run (see the module comment). */
export class TraceThrottle {
  private reports = 0;
  private passed = 0;
  private finalSent = false;
  private readonly every: number;
  private readonly limit: number;

  constructor(
    private readonly sink: TraceFn | undefined,
    every: number = TRACE_EVERY,
    limit: number = TRACE_LIMIT,
  ) {
    if (!Number.isSafeInteger(every) || every < 1) throw new SolverError('BAD_PARAMS', `traceEvery ${every} is not a positive integer`);
    if (!Number.isSafeInteger(limit) || limit < 0) throw new SolverError('BAD_PARAMS', `traceLimit ${limit} is not a non-negative integer`);
    this.every = every;
    this.limit = limit;
  }

  /** True when the run has a sink: solvers may skip bookkeeping kept only for the trace otherwise. */
  get active(): boolean {
    return this.sink !== undefined;
  }

  /** Events passed so far (the final one included). */
  get emitted(): number {
    return this.passed + (this.finalSent ? 1 : 0);
  }

  /** Reports one iteration; `build` runs only when the event passes. */
  report(build: () => SolverTrace, final = false): void {
    if (this.sink === undefined) return;
    const n = this.reports;
    this.reports += 1;
    if (final ? this.finalSent : n % this.every !== 0 || this.passed >= this.limit) return;
    const event = cleanTrace(build());
    if (event === null) return;
    if (final) this.finalSent = true;
    else this.passed += 1;
    this.sink(event);
  }
}
