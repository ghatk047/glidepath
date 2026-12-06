import { useCallback, useEffect, useState } from 'react';
import { ApiError, MemberKey, type LeverInteractions, type ScenarioId, type TenantSlug } from '@glidepath/api-contract';
import { useNode } from '../../bind';
import { useApiClient, useTenants } from '../../data';

/** How long the bound totals sit still before the committed scenario is read again. */
const SETTLE_MS = 500;

const lineOf = (e: unknown): string =>
  e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : 'Tier 2 did not answer';

export interface InteractionsData {
  /** The overlap view as tier 2 last answered; kept while the next read is out. */
  view: LeverInteractions | null;
  error: string | null;
  busy: boolean;
  /** Owners and editors write; viewers and advisors do not (tier 2 answers their POST 403). */
  canWrite: boolean;
  /** Pair being written (`a,b`), or null. */
  saving: string | null;
  /** `POST interactions/:a/:b`: sets the dial (0..1) or resets it (null). Resolves to tier 2's line when refused. */
  set(a: string, b: string, factor: number | null): Promise<string | null>;
  reload(): void;
}

/**
 * The lever overlap view of one scenario from tier 2 (`GET interactions`) and the per-pair dial write. Nothing is
 * derived here. The read follows the scenario's pushed net (`res.net`): when it has sat still for a moment after an
 * edit, the committed scenario is read again. A newer request supersedes an older.
 */
export function useInteractions(tenant: TenantSlug, scenarioId: ScenarioId): InteractionsData {
  const api = useApiClient();
  const tenants = useTenants();
  const row = tenants.data?.tenants.find((t) => t.slug === tenant);
  const canWrite = row?.role === 'owner' || row?.role === 'editor';
  const follow = String(useNode('res.net').value ?? '');
  const [rev, setRev] = useState(0);
  const [settled, setSettled] = useState(follow);
  const [view, setView] = useState<LeverInteractions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setSettled(follow), SETTLE_MS);
    return () => clearTimeout(t);
  }, [follow]);

  useEffect(() => {
    const ctrl = new AbortController();
    setBusy(true);
    api
      .interactionsRead({ params: { tenant }, query: { scenario: scenarioId }, signal: ctrl.signal })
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
  }, [api, tenant, scenarioId, rev, settled]);

  const set = useCallback(
    async (a: string, b: string, factor: number | null): Promise<string | null> => {
      setSaving(`${a},${b}`);
      try {
        setView(await api.interactionsOverride({ params: { tenant, a: MemberKey.parse(a), b: MemberKey.parse(b) }, body: { scenarioId, factor } }));
        setError(null);
        return null;
      } catch (e) {
        setRev((n) => n + 1);
        return lineOf(e);
      } finally {
        setSaving(null);
      }
    },
    [api, tenant, scenarioId],
  );

  const reload = useCallback(() => setRev((n) => n + 1), []);
  return { view, error, busy, canWrite, saving, set, reload };
}
