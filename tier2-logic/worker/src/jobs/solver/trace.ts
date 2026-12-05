import type { SolverTrace } from '@glidepath/solvers';
import { ProgressThrottle, systemClock } from '../../runtime';
import type { Clock } from '../../runtime';

/**
 * QNT-04: a solver job's trace (QNT-01's iteration log) on its way to the WS `job` messages. The JobRelay only polls
 * `solver_run` (ADR-024), so while the run is live the newest {@link TRACE_KEEP} events and a running count `seq`
 * (events reported so far, the first is 1) are written to `solver_run.result` as `{ trace: { seq, events } }`, at
 * most every 250 ms (the progress cadence, through the runtime's `ProgressThrottle`, so writes never overlap). The
 * result column is free until the run ends (`toSolverRun` reads a result only once the run is done or cancelled),
 * and the job's final result carries the same snapshot, so the relay can still deliver the events written last.
 * A failed write is reported and dropped: the trace is advisory and never fails the job.
 */

/** Events kept in a snapshot: the relay sends each session only those it has not seen. */
export const TRACE_KEEP = 64;

export interface TraceSnapshot {
  /** Events reported so far; `events` are the newest of them, the last one numbered `seq`. */
  readonly seq: number;
  readonly events: readonly SolverTrace[];
}

export class TraceWriter {
  private readonly ring: SolverTrace[] = [];
  private seq = 0;
  private readonly throttle: ProgressThrottle;

  constructor(
    write: (snapshot: TraceSnapshot) => Promise<void>,
    onError: (err: unknown) => void,
    clock: Clock = systemClock,
    intervalMs?: number,
  ) {
    this.throttle = new ProgressThrottle(() => write(this.snapshot()!), clock, onError, intervalMs);
  }

  /** The sink handed to `runSolver` as `onTrace`. */
  readonly push = (event: SolverTrace): void => {
    this.ring.push(event);
    if (this.ring.length > TRACE_KEEP) this.ring.shift();
    this.seq += 1;
    this.throttle.report(1); // the value is unused: a write takes the snapshot of its moment
  };

  /** The newest events and their count, or null before the first event. */
  snapshot(): TraceSnapshot | null {
    return this.seq === 0 ? null : { seq: this.seq, events: [...this.ring] };
  }

  /** Stops writing and waits for a write in flight, so nothing lands after the job's own result. */
  close(): Promise<void> {
    return this.throttle.close();
  }
}
