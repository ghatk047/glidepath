import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  type BenchmarksQuery,
  type BenchmarksResponse,
  type MarketBenchmarkCategory,
  type TenantSlug,
} from '@glidepath/api-contract';
import { useApiClient, useTenants } from '../../data';

/** Owners and editors write; viewers and advisors are read-only (tier 2 answers their POSTs 403). `undefined` until known. */
export function useCanWrite(tenant: TenantSlug): boolean | undefined {
  const tenants = useTenants();
  const row = tenants.data?.tenants.find((t) => t.slug === tenant);
  if (!row) return undefined;
  return row.role === 'owner' || row.role === 'editor';
}

export interface BenchmarkFilter {
  category: MarketBenchmarkCategory | null;
  region: string | null;
  /** Debounced search text; empty means no `q`. */
  q: string;
}

const isEmpty = (f: BenchmarkFilter): boolean => f.category === null && f.region === null && f.q === '';

/** The query as sent: unset filters are left out (`q` is not allowed empty). */
export const toQuery = (f: BenchmarkFilter): BenchmarksQuery => ({
  ...(f.category !== null ? { category: f.category } : {}),
  ...(f.q !== '' ? { q: f.q } : {}),
  ...(f.region !== null ? { region: f.region } : {}),
});

const lineOf = (e: unknown): string =>
  e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : 'Tier 2 did not answer';

export interface BenchmarksData {
  /** The answer to the current filter, kept while the next one is out. */
  list: BenchmarksResponse | null;
  /** The whole snapshot (no filter): total, regions, same-unit peers. Refreshed with every write. */
  all: BenchmarksResponse | null;
  error: string | null;
  busy: boolean;
  /** Id being written (an override set or reset) or null. */
  saving: string | null;
  /** `POST benchmarks/:id/override`; `null` resets. Resolves to tier 2's one line when refused, else null. */
  setOverride(id: string, value: number | null): Promise<string | null>;
}

/**
 * The benchmarks as tier 2 last answered them (`GET benchmarks?category&q&region`) and the override
 * write. A write bumps `rev`, which reads both the filtered list and the snapshot again: an override
 * bumps the tenant defaults, so nothing here patches a row by hand. A newer request supersedes an older one.
 */
export function useBenchmarks(tenant: TenantSlug, filter: BenchmarkFilter): BenchmarksData {
  const api = useApiClient();
  const [rev, setRev] = useState(0);
  const [list, setList] = useState<BenchmarksResponse | null>(null);
  const [all, setAll] = useState<BenchmarksResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const empty = isEmpty(filter);
  const emptyRef = useRef(empty);
  emptyRef.current = empty;
  const { category, region, q } = filter;

  useEffect(() => {
    const ctrl = new AbortController();
    setBusy(true);
    api
      .benchmarksList({
        params: { tenant },
        query: toQuery({ category, region, q }),
        signal: ctrl.signal,
      })
      .then((data) => {
        if (ctrl.signal.aborted) return;
        setList(data);
        if (emptyRef.current) setAll(data);
        setError(null);
        setBusy(false);
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return;
        setError(lineOf(e));
        setBusy(false);
      });
    return () => ctrl.abort();
  }, [api, tenant, category, region, q, rev]);

  // The snapshot behind a filter: read again after a write (the filtered read above covers the unfiltered case).
  useEffect(() => {
    if (rev === 0 || emptyRef.current) return;
    const ctrl = new AbortController();
    api
      .benchmarksList({ params: { tenant }, signal: ctrl.signal })
      .then((data) => !ctrl.signal.aborted && setAll(data))
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [api, tenant, rev]);

  const setOverride = useCallback(
    async (id: string, value: number | null): Promise<string | null> => {
      setSaving(id);
      try {
        await api.benchmarkOverride({ params: { tenant, id: id as never }, body: { value } });
        setRev((n) => n + 1);
        return null;
      } catch (e) {
        // a refused write may still mean the snapshot moved (404): read again either way
        setRev((n) => n + 1);
        return lineOf(e);
      } finally {
        setSaving(null);
      }
    },
    [api, tenant],
  );

  return { list, all, error, busy, saving, setOverride };
}
