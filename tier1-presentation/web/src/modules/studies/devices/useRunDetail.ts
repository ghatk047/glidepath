import { useEffect, useState } from 'react';
import { ApiError, DeviceLifecycleDetail, type JobId, type SolverRun, type TenantSlug } from '@glidepath/api-contract';
import { useApiClient } from '../../../data';

const POLL_MS = 1000;
const terminal = (s: string): boolean => s === 'done' || s === 'failed' || s === 'cancelled';

export interface RunDetail {
  run: SolverRun | null;
  detail: DeviceLifecycleDetail | null;
  error: string | null;
}

/** A study run with its result: read once, and again every second while it is still running (a quick run answers at once). */
export function useRunDetail(tenant: TenantSlug, runId: string | undefined): RunDetail {
  const api = useApiClient();
  const [held, setHeld] = useState<{ id: string; run: SolverRun } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (runId === undefined) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () =>
      api
        .solverRunGet({ params: { tenant, id: runId as JobId } })
        .then((run) => {
          if (!live) return;
          setHeld({ id: runId, run });
          setError(null);
          if (!terminal(run.status)) timer = setTimeout(read, POLL_MS);
        })
        .catch((e: unknown) => live && setError(e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : 'The run could not be read'));
    void read();
    return () => {
      live = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [api, tenant, runId]);
  const run = held !== null && held.id === runId ? held.run : null;
  const parsed = run?.result?.detail?.problem === 'device_lifecycle' ? DeviceLifecycleDetail.safeParse(run.result.detail) : null;
  return { run, detail: parsed?.success ? parsed.data : null, error };
}
