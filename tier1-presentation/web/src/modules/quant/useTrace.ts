import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import type { SolverTrace } from '@glidepath/api-contract';
import { useJobsContext } from '../../jobs';
import type { JobMessage } from '../../session/state';

/** Rows the tape keeps on screen (a display bound; older rows scroll away for good). */
export const TAPE_ROWS = 80;

export interface TapeRow {
  /** Local running number, the React key (tier 2's `iter` repeats across phases). */
  readonly seq: number;
  readonly trace: SolverTrace;
}

export interface Tape {
  /** The run the tape follows; `null` before any. */
  readonly runId: string | null;
  /** The newest `TAPE_ROWS` trace events, oldest first. */
  readonly rows: readonly TapeRow[];
  /** Trace events received for this run so far. */
  readonly events: number;
  /** Arrival clock (ms) when the run was first seen, and of the newest trace message. */
  readonly startedAt: number | null;
  readonly lastAt: number | null;
}

const empty = (runId: string | null, at: number | null): Tape => ({
  runId,
  rows: [],
  events: 0,
  startedAt: at,
  lastAt: null,
});

/**
 * The run tape's rows: the `trace` arrays tier 2 sends on the session's `job` messages for `runId` (QNT-04: the
 * events since the previous message, oldest first). The session store keeps only the newest message per job, so
 * each new message object is appended once (a ref guards against a second effect pass). Messages are stamped with
 * the arrival clock `now` for display only (elapsed, samples/s); the trace itself carries no time. The rows stay
 * after the job ends and reset when another run starts. Needs a `JobsProvider` above it.
 */
export function useTrace(runId: string | null, now: () => number): Tape {
  const { session } = useJobsContext();
  const job = useStore(session.store, (s) => (runId ? s.jobs.get(runId) : undefined));
  const [tape, setTape] = useState<Tape>(() => empty(null, null));
  const seen = useRef<JobMessage | undefined>(undefined);

  useEffect(() => {
    if (runId === null) return;
    setTape((t) => (t.runId === runId ? t : empty(runId, now())));
  }, [runId, now]);

  useEffect(() => {
    if (!job || job === seen.current) return;
    seen.current = job;
    const trace = job.trace;
    if (!trace || trace.length === 0) return;
    const at = now();
    setTape((t) => {
      const base = t.runId === job.id ? t : empty(job.id, at);
      const added = trace.map((e, i) => ({ seq: base.events + i + 1, trace: e }));
      const rows = [...base.rows, ...added];
      return {
        ...base,
        rows: rows.length > TAPE_ROWS ? rows.slice(rows.length - TAPE_ROWS) : rows,
        events: base.events + trace.length,
        lastAt: at,
      };
    });
  }, [job, now]);

  return tape.runId === runId ? tape : empty(runId, null);
}
