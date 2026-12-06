import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, MemberKey, type CapacityView, type ScenarioId, type TenantSlug } from '@glidepath/api-contract';
import { useNode } from '../../bind';
import { useApiClient, useTenants } from '../../data';

/** How long the bound net sits still before the committed scenario is read again. */
const SETTLE_MS = 500;

const lineOf = (e: unknown): string =>
  e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : 'Tier 2 did not answer';

export interface DemandPatch {
  total?: number;
  months?: number;
  lag?: number;
}

export interface CapacityData {
  /** The view as tier 2 last answered; kept while the next read is out. */
  view: CapacityView | null;
  error: string | null;
  busy: boolean;
  /** Owners and editors write; viewers and advisors do not (tier 2 answers their PUT 403). */
  canWrite: boolean;
  /** What is being written (`role:architects`, `lever:L03`), or null. */
  saving: string | null;
  /** `PUT capacity/roles/:role` with one month changed (month 1..12), on the calendar as shown. Resolves to tier 2's line when refused. */
  setFte(role: string, month: number, value: number): Promise<string | null>;
  /** `PUT capacity/levers/:lever`: sets any of total, months, lag of a role's demand, or resets it to the default. */
  setDemand(lever: string, role: string, patch: DemandPatch | 'reset'): Promise<string | null>;
  reload(): void;
}

/**
 * The change-capacity view of one scenario from tier 2 (`GET capacity`) and its writes. Nothing is derived here. The
 * read follows the scenario's pushed net (`res.net`, which moves with start months): when it has sat still for a moment
 * after an edit, the committed scenario is read again. Writes go one after the other, each on the calendar as the last
 * one left it, so a burst of steps adds up; every answer replaces the view. A newer read supersedes an older.
 */
export function useCapacity(tenant: TenantSlug, scenarioId: ScenarioId): CapacityData {
  const api = useApiClient();
  const tenants = useTenants();
  const row = tenants.data?.tenants.find((t) => t.slug === tenant);
  const canWrite = row?.role === 'owner' || row?.role === 'editor';
  const follow = String(useNode('res.net').value ?? '');
  const [rev, setRev] = useState(0);
  const [settled, setSettled] = useState(follow);
  const [view, setViewState] = useState<CapacityView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  /** The view including edits not answered yet: the base of the next write. */
  const latest = useRef<CapacityView | null>(null);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const setView = useCallback((v: CapacityView | null) => {
    latest.current = v;
    setViewState(v);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setSettled(follow), SETTLE_MS);
    return () => clearTimeout(t);
  }, [follow]);

  useEffect(() => {
    const ctrl = new AbortController();
    setBusy(true);
    api
      .capacityRead({ params: { tenant }, query: { scenarioId }, signal: ctrl.signal })
      .then((data) => {
        if (ctrl.signal.aborted) return;
        setView(data);
        setError(null);
        setBusy(false);
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return;
        setError(lineOf(e));
        setBusy(false);
      });
    return () => ctrl.abort();
  }, [api, tenant, scenarioId, rev, settled, setView]);

  /** Runs `write` after the writes before it; a refusal reads the view again so the steppers fall back to tier 2's. */
  const queued = useCallback(
    (what: string, write: () => Promise<CapacityView>): Promise<string | null> => {
      const next = chain.current.then(async (): Promise<string | null> => {
        setSaving(what);
        try {
          setView(await write());
          setError(null);
          return null;
        } catch (e) {
          setRev((n) => n + 1);
          return lineOf(e);
        } finally {
          setSaving(null);
        }
      });
      chain.current = next;
      return next;
    },
    [setView],
  );

  const setFte = useCallback(
    (role: string, month: number, value: number): Promise<string | null> => {
      // The edit shows at once (the stepper holds it); the write sends the calendar as it now stands.
      const shown = latest.current;
      const mine = shown?.roles.find((r) => r.id === role);
      if (shown !== null && mine !== undefined) {
        const fte = mine.available.map((x, i) => (i === month - 1 ? value : x));
        setView({ ...shown, roles: shown.roles.map((r) => (r.id === role ? { ...r, available: fte } : r)) });
      }
      return queued(`role:${role}`, () => {
        const fte = latest.current?.roles.find((r) => r.id === role)?.available;
        if (fte === undefined) throw new Error('No such role');
        return api.capacityRoleSet({ params: { tenant, role }, query: { scenarioId }, body: { fte: [...fte] } });
      });
    },
    [api, tenant, scenarioId, queued, setView],
  );

  const setDemand = useCallback(
    (lever: string, role: string, patch: DemandPatch | 'reset'): Promise<string | null> =>
      queued(`lever:${lever}`, () =>
        api.capacityDemandSet({
          params: { tenant, lever: MemberKey.parse(lever) },
          query: { scenarioId },
          body: patch === 'reset' ? { role, reset: true } : { role, ...patch },
        }),
      ),
    [api, tenant, scenarioId, queued],
  );

  const reload = useCallback(() => setRev((n) => n + 1), []);
  return { view, error, busy, canWrite, saving, setFte, setDemand, reload };
}
