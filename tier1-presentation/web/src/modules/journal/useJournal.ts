import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  type JournalCompare,
  type JournalInsights,
  type JournalKind,
  type JournalQuery,
  type JournalRun,
  type Scenario,
  type TenantSlug,
} from '@glidepath/api-contract';
import { useApiClient, useTenants } from '../../data';

/** Owners and editors write; viewers and advisors read (tier 2 answers their POSTs 403). `undefined` until known. */
export function useCanWrite(tenant: TenantSlug): boolean | undefined {
  const tenants = useTenants();
  const row = tenants.data?.tenants.find((t) => t.slug === tenant);
  if (!row) return undefined;
  return row.role === 'owner' || row.role === 'editor';
}

const lineOf = (e: unknown): string =>
  e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : 'Tier 2 did not answer';

export interface JournalFilter {
  scenario: string | null;
  user: string | null;
  kind: JournalKind | null;
  /** Debounced search text; empty means no `q`. */
  q: string;
}

/** The query as sent: unset filters are left out (`q` is not allowed empty). */
export const toQuery = (f: JournalFilter, cursor?: string): JournalQuery =>
  ({
    ...(f.scenario !== null ? { scenario: f.scenario } : {}),
    ...(f.user !== null ? { user: f.user } : {}),
    ...(f.kind !== null ? { kind: f.kind } : {}),
    ...(f.q !== '' ? { q: f.q } : {}),
    ...(cursor !== undefined ? { cursor } : {}),
  }) as JournalQuery;

export interface JournalData {
  runs: JournalRun[];
  /** Who wrote runs, as listed so far (the person filter's options): the unfiltered list. */
  people: { id: string; name: string }[];
  nextCursor: string | null;
  error: string | null;
  busy: boolean;
  /** True while an older page is out. */
  paging: boolean;
  insights: JournalInsights | null;
  /** The next (older) page. */
  more(): void;
  /** Restore a run as my draft; resolves to the new scenario, or to tier 2's one line when refused. */
  restore(runId: string): Promise<{ scenario: Scenario } | { error: string }>;
}

/**
 * The tenant's journal as tier 2 last answered it (`GET journal?scenario&user&kind&q&cursor`), its insights
 * (`GET journal/insights`) and the restore action. A new filter replaces the list; `more()` appends the next page.
 * Nothing is derived here: the order, the headline and what changed are tier 2's.
 */
export function useJournal(tenant: TenantSlug, filter: JournalFilter): JournalData {
  const api = useApiClient();
  const [runs, setRuns] = useState<JournalRun[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [paging, setPaging] = useState(false);
  const [insights, setInsights] = useState<JournalInsights | null>(null);
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const { scenario, user, kind, q } = filter;
  const cursorRef = useRef<string | null>(null);
  cursorRef.current = nextCursor;

  useEffect(() => {
    const ctrl = new AbortController();
    setBusy(true);
    api
      .journalList({ params: { tenant }, query: toQuery({ scenario, user, kind, q }), signal: ctrl.signal })
      .then((page) => {
        if (ctrl.signal.aborted) return;
        setRuns(page.runs);
        setNextCursor(page.nextCursor);
        setError(null);
        setBusy(false);
        setPeople((known) => {
          const seen = new Map(known.map((p) => [p.id, p.name]));
          for (const r of page.runs) if (r.author) seen.set(r.author.id, r.author.name);
          return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
        });
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return;
        setError(lineOf(e));
        setBusy(false);
      });
    return () => ctrl.abort();
  }, [api, tenant, scenario, user, kind, q]);

  useEffect(() => {
    const ctrl = new AbortController();
    api
      .journalInsights({ params: { tenant }, signal: ctrl.signal })
      .then((body) => !ctrl.signal.aborted && setInsights(body))
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [api, tenant]);

  const more = useCallback(() => {
    const cursor = cursorRef.current;
    if (cursor === null) return;
    setPaging(true);
    api
      .journalList({ params: { tenant }, query: toQuery({ scenario, user, kind, q }, cursor) })
      .then((page) => {
        setRuns((r) => [...r, ...page.runs]);
        setNextCursor(page.nextCursor);
      })
      .catch((e: unknown) => setError(lineOf(e)))
      .finally(() => setPaging(false));
  }, [api, tenant, scenario, user, kind, q]);

  const restore = useCallback(
    async (runId: string) => {
      try {
        return await api.journalRestore({ params: { tenant, runId: runId as never } });
      } catch (e) {
        return { error: lineOf(e) };
      }
    },
    [api, tenant],
  );

  return { runs, people, nextCursor, error, busy, paging, insights, more, restore };
}

export interface CompareData {
  compare: JournalCompare | null;
  error: string | null;
  busy: boolean;
}

/** `GET journal/compare?a&b` for the two selected runs (older first); null until two are picked. */
export function useCompare(tenant: TenantSlug, ids: readonly [string, string] | null): CompareData {
  const api = useApiClient();
  const [state, setState] = useState<CompareData>({ compare: null, error: null, busy: false });
  const a = ids?.[0];
  const b = ids?.[1];
  useEffect(() => {
    if (a === undefined || b === undefined) {
      setState({ compare: null, error: null, busy: false });
      return;
    }
    const ctrl = new AbortController();
    setState((s) => ({ ...s, busy: true }));
    api
      .journalCompare({ params: { tenant }, query: { a: a as never, b: b as never }, signal: ctrl.signal })
      .then((compare) => !ctrl.signal.aborted && setState({ compare, error: null, busy: false }))
      .catch((e: unknown) => !ctrl.signal.aborted && setState({ compare: null, error: lineOf(e), busy: false }));
    return () => ctrl.abort();
  }, [api, tenant, a, b]);
  return state;
}
