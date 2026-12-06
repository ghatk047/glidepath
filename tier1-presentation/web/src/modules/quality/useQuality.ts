import { useCallback, useEffect, useState } from 'react';
import {
  ApiError,
  MemberKey,
  type QualityAxis,
  type SavingsQuality,
  type ScenarioId,
  type TenantSlug,
} from '@glidepath/api-contract';
import { useNode } from '../../bind';
import { useApiClient, useTenants } from '../../data';

/** How long the bound totals sit still before the committed scenario is read again. */
const SETTLE_MS = 500;

const lineOf = (e: unknown): string =>
  e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : 'Tier 2 did not answer';

export interface QualityData {
  /** The waterfall as tier 2 last answered; kept while the next read is out. */
  view: SavingsQuality | null;
  error: string | null;
  busy: boolean;
  /** Owners and editors write; viewers and advisors do not (tier 2 answers their POST 403). */
  canWrite: boolean;
  /** Lever being written, or null. */
  saving: string | null;
  /** `POST quality/levers/:lever`: sets axes (a share) or resets them (null). Resolves to tier 2's line when refused. */
  set(lever: string, patch: Partial<Record<QualityAxis, number | null>>): Promise<string | null>;
  reload(): void;
}

/**
 * The savings quality waterfall of one scenario from tier 2 (`GET quality`) and the per-lever write. Nothing is
 * derived here. The read follows the scenario's pushed totals (`res.tot_iy`, `res.tot_ot_it`): when they have sat
 * still for a moment after an edit, the committed scenario is read again. A newer request supersedes an older.
 */
export function useQuality(tenant: TenantSlug, scenarioId: ScenarioId): QualityData {
  const api = useApiClient();
  const tenants = useTenants();
  const row = tenants.data?.tenants.find((t) => t.slug === tenant);
  const canWrite = row?.role === 'owner' || row?.role === 'editor';
  const iy = useNode('res.tot_iy').value;
  const ot = useNode('res.tot_ot_it').value;
  const follow = `${iy ?? ''}|${ot ?? ''}`;
  const [rev, setRev] = useState(0);
  const [settled, setSettled] = useState(follow);
  const [view, setView] = useState<SavingsQuality | null>(null);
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
      .qualityRead({ params: { tenant }, query: { scenario: scenarioId }, signal: ctrl.signal })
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
    async (lever: string, patch: Partial<Record<QualityAxis, number | null>>): Promise<string | null> => {
      setSaving(lever);
      try {
        setView(await api.qualityOverride({ params: { tenant, lever: MemberKey.parse(lever) }, body: { scenarioId, ...patch } }));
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
