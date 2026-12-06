import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  type ScenarioId,
  type SolverResult,
  type SolverRun,
  type SolverSpec,
  type StressPrior,
  type TenantSlug,
} from '@glidepath/api-contract';
import { useApiClient } from '../../data';
import { useJob } from '../../jobs';
import type { QuantProblem } from './params';

export const terminal = (s: string | null | undefined): boolean =>
  s === 'done' || s === 'failed' || s === 'cancelled';

const lineOf = (e: unknown, fallback: string): string =>
  e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : fallback;

/** A run that carries a result to draw: done, or cancelled with the partial result tier 2 kept. */
const drawable = (r: SolverRun | null | undefined): r is SolverRun & { result: SolverResult } =>
  !!r && r.result !== null && (r.status === 'done' || r.status === 'cancelled');

export interface QuantRun {
  /** The run as tier 2 last reported it (the newest started here, else the look-up's); `null` = none. */
  readonly run: SolverRun | null;
  /** The newest run with a result to draw (kept on screen while a new run works). */
  readonly shown: (SolverRun & { result: SolverResult }) | null;
  /** `shown` was computed from the scenario's present inputs (the look-up's `current`, or started here). */
  readonly current: boolean;
  /** The look-up has answered (or failed): an empty panel is then truly empty. */
  readonly looked: boolean;
  /** Active job id, for the job header and cancel. */
  readonly jobId: string | null;
  /** `POST` in flight or job queued / running. */
  readonly busy: boolean;
  /** Started here and answered from tier 2's result cache (no job, no trace). */
  readonly cached: boolean;
  /** Started here (not the look-up's run): the run tape follows it. */
  readonly live: boolean;
  readonly error: string | null;
  /** Default stress families the look-up carried (confidence only). */
  readonly priors: readonly StressPrior[] | null;
  start(spec: SolverSpec): Promise<void>;
}

interface Held {
  readonly key: string;
  readonly run: SolverRun;
  readonly live: boolean;
}

/**
 * One quant problem on one scenario. On mount, a side-effect-free look-up (`GET /solver-runs/lookup`, params `{}`:
 * tier 2's defaults) shows the newest finished run tier 2 holds. `start` posts a worker job (`POST /solver-runs`,
 * `save: false`: a frontier point is saved through `builder/save`, never by the run), follows the session's `job`
 * messages and, once tier 2 says the job ended, reads the run with its result (`GET /solver-runs/:id`). Values stay
 * as tier 2 sent them. Needs a `JobsProvider` above it.
 */
export function useQuantRun(
  tenant: TenantSlug,
  scenarioId: ScenarioId,
  problem: QuantProblem,
  failed: string,
  /** false = no look-up yet (a problem the user has not opened); it starts when this turns true and stays. */
  enabled = true,
  /** RMO-11: params the look-up names (`{mode: 'worst_case'}`); absent = `{}`, tier 2's default (the bad-year plan). */
  lookup?: Readonly<Record<string, string>>,
): QuantRun {
  const api = useApiClient();
  const asked = lookup === undefined ? undefined : JSON.stringify(lookup);
  const key = `${tenant}|${scenarioId}|${problem}${asked === undefined ? '' : `|${asked}`}`;
  const [held, setHeld] = useState<Held | null>(null);
  const [shownHeld, setShownHeld] = useState<{ key: string; run: SolverRun; current: boolean } | null>(null);
  const [looked, setLooked] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [priorsHeld, setPriorsHeld] = useState<{ key: string; priors: readonly StressPrior[] } | null>(null);
  const keyRef = useRef(key);
  keyRef.current = key;

  const mine = held && held.key === key ? held : null;
  const run = mine?.run ?? null;
  const job = useJob(run && !terminal(run.status) ? run.id : null);

  const show = useCallback((k: string, r: SolverRun, current: boolean) => {
    if (drawable(r)) setShownHeld({ key: k, run: r, current });
  }, []);

  // Look-up once per scenario and problem (a read: nothing is queued, run, saved or written).
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    api
      .solverRunLookup({ params: { tenant }, query: { scenarioId, problem, ...(asked === undefined ? {} : { params: asked }) } })
      .then((found) => {
        if (!live) return;
        setLooked(key);
        if (found.priors) setPriorsHeld({ key, priors: found.priors });
        if (!found.run || found.run.spec.problem !== problem) return;
        const r = found.run;
        // A run started here meanwhile wins.
        setHeld((prev) => (prev && prev.key === key ? prev : { key, run: r, live: false }));
        setShownHeld((prev) => (prev && prev.key === key ? prev : drawable(r) ? { key, run: r, current: found.current } : prev));
      })
      .catch(() => live && setLooked(key));
    return () => {
      live = false;
    };
  }, [api, tenant, scenarioId, problem, key, enabled, asked]);

  // When the job ends, read the run with its result once.
  useEffect(() => {
    if (!mine || terminal(mine.run.status) || !terminal(job.status)) return;
    let live = true;
    api
      .solverRunGet({ params: { tenant, id: mine.run.id } })
      .then((next) => {
        if (!live) return;
        setHeld({ ...mine, run: next });
        show(mine.key, next, true);
        if (next.status === 'failed') setError(next.error?.detail ?? failed);
      })
      .catch((e: unknown) => live && setError(lineOf(e, failed)));
    return () => {
      live = false;
    };
  }, [api, tenant, mine, job.status, show, failed]);

  const start = useCallback(
    async (spec: SolverSpec) => {
      const k = keyRef.current;
      setStarting(true);
      setError(null);
      try {
        const next = await api.solverRunStart({ params: { tenant }, body: { scenarioId, spec, save: false } });
        if (keyRef.current !== k) return;
        setHeld({ key: k, run: next, live: true });
        show(k, next, true);
        if (next.status === 'failed') setError(next.error?.detail ?? failed);
      } catch (e) {
        setError(lineOf(e, failed));
      } finally {
        setStarting(false);
      }
    },
    [api, tenant, scenarioId, show, failed],
  );

  const active = run !== null && !terminal(run.status);
  const shown = shownHeld && shownHeld.key === key && drawable(shownHeld.run) ? shownHeld.run : null;
  return {
    run,
    shown,
    current: shownHeld && shownHeld.key === key ? shownHeld.current : false,
    looked: looked === key,
    jobId: active ? run.id : null,
    busy: starting || active,
    cached: !!mine?.live && mine.run.cached && terminal(mine.run.status),
    live: !!mine?.live,
    error,
    priors: priorsHeld && priorsHeld.key === key ? priorsHeld.priors : null,
    start,
  };
}
