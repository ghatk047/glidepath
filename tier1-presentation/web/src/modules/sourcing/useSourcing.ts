import { useCallback, useEffect, useState } from 'react';
import {
  ApiError,
  type BenchmarkGap,
  type ConsolidationResult,
  type RenewalCalendar,
  type RenewalPlan,
  type ScenarioId,
  type SourcingMembers,
  type SourcingParams,
  type TenantSlug,
  type VendorSpend,
} from '@glidepath/api-contract';
import { useApiClient } from '../../data';

/** One sourcing read as tier 2 last answered it. `data` is kept while a reload is out. */
export interface Read<T> {
  data: T | null;
  /** Tier 2's one line (`problem.detail`) when the last request failed. */
  error: string | null;
  /** A request is out (first load or reload). */
  busy: boolean;
}

export interface SourcingData {
  vendors: Read<VendorSpend>;
  renewals: Read<RenewalCalendar>;
  /** CRT-01: the renewal plan (notice-by dates, actions, locked spend, the bar month). */
  plan: Read<RenewalPlan>;
  benchmarks: Read<BenchmarkGap>;
  params: Read<SourcingParams>;
  consolidation: Read<ConsolidationResult>;
  /** Stored `contract` and `benchmark` rows (what an edit writes back whole). */
  contracts: Read<SourcingMembers>;
  benchmarkRows: Read<SourcingMembers>;
  /** Reads everything again and re-runs the consolidation optimizer (after a commit). */
  reload(): void;
}

const lineOf = (e: unknown): string =>
  e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : 'Tier 2 did not answer';

const EMPTY = { data: null, error: null, busy: true } as const;

/**
 * The four sourcing views, the parameters and the consolidation run for one scenario, straight from
 * tier 2 (`GET /sourcing/*`, `POST /sourcing/consolidation`). Values are kept as tier 2 sent them;
 * nothing is derived here. A newer request supersedes an older one (scenario switch, reload).
 */
export function useSourcing(tenant: TenantSlug, scenarioId: ScenarioId): SourcingData {
  const api = useApiClient();
  const [rev, setRev] = useState(0);
  const [vendors, setVendors] = useState<Read<VendorSpend>>(EMPTY);
  const [renewals, setRenewals] = useState<Read<RenewalCalendar>>(EMPTY);
  const [plan, setPlan] = useState<Read<RenewalPlan>>(EMPTY);
  const [benchmarks, setBenchmarks] = useState<Read<BenchmarkGap>>(EMPTY);
  const [params, setParams] = useState<Read<SourcingParams>>(EMPTY);
  const [consolidation, setConsolidation] = useState<Read<ConsolidationResult>>(EMPTY);
  const [contracts, setContracts] = useState<Read<SourcingMembers>>(EMPTY);
  const [benchmarkRows, setBenchmarkRows] = useState<Read<SourcingMembers>>(EMPTY);

  useEffect(() => {
    let live = true;
    const follow = <T,>(set: (f: (r: Read<T>) => Read<T>) => void, request: () => Promise<T>) => {
      set((r) => ({ ...r, busy: true }));
      request().then(
        (data) => live && set(() => ({ data, error: null, busy: false })),
        (e: unknown) => live && set((r) => ({ data: r.data, error: lineOf(e), busy: false })),
      );
    };
    const query = { scenario: scenarioId };
    follow(setVendors, () => api.sourcingVendors({ params: { tenant }, query }));
    follow(setRenewals, () => api.sourcingRenewals({ params: { tenant }, query }));
    follow(setPlan, () => api.sourcingRenewalPlan({ params: { tenant }, body: { scenarioId } }));
    follow(setBenchmarks, () => api.sourcingBenchmarks({ params: { tenant }, query }));
    follow(setParams, () => api.sourcingParams({ params: { tenant }, query }));
    follow(setContracts, () => api.sourcingMembers({ params: { tenant }, query: { dim: 'contract' } }));
    follow(setBenchmarkRows, () => api.sourcingMembers({ params: { tenant }, query: { dim: 'benchmark' } }));
    follow(setConsolidation, () =>
      api.sourcingConsolidation({ params: { tenant }, body: { scenarioId } }),
    );
    return () => {
      live = false;
    };
  }, [api, tenant, scenarioId, rev]);

  const reload = useCallback(() => setRev((n) => n + 1), []);
  return { vendors, renewals, plan, benchmarks, params, consolidation, contracts, benchmarkRows, reload };
}
