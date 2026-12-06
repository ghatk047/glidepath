import { CapacityInput, SolverSpec as SolverSpecSchema } from '@glidepath/api-contract';
import type { SolverSpec } from '@glidepath/api-contract';
import { loadCapacityRoles, loadLeverDemand, loadMembers, loadSourcingMembers } from '@glidepath/data-access';
import { capacityInputOf, resolveCapacity } from '@glidepath/domain';
import type { TenantTx } from '@glidepath/data-access';

/**
 * SRC-15: the tenant's defaults of a `wave_plan` run. The solver is pure and treats an absent cap as no cap, so the
 * route fills every field the request leaves out from the tenant's `sourcing_param` members of group `wave_plan`
 * (tier3-data/seed/aa/sourcing.json), before the run is stored: the stored spec, its cache key and the lookup all
 * carry the caps the run was solved with. A parameter the tenant lacks stays absent (no cap, the registry window).
 */

/** `sourcing_param` member ids the wave planner reads. */
export const WAVE_PLAN_PARAMS = {
  quarterlyOneTimeCap: 'quarterly_onetime_cap_musd',
  maxLaunchesPerQuarter: 'max_launches_per_quarter',
  earliestStart: 'earliest_start_month',
  latestStart: 'latest_start_month',
} as const;

type WavePlanParams = Extract<SolverSpec, { problem: 'wave_plan' }>['params'];

/** The `value` of each `sourcing_param` member that has a finite number there, by member id. */
export type SourcingParamValues = ReadonlyMap<string, number>;

export function sourcingParamValues(members: readonly { readonly id: string; readonly [attr: string]: unknown }[]): SourcingParamValues {
  const out = new Map<string, number>();
  for (const m of members) {
    const v = m.value;
    if (typeof v === 'number' && Number.isFinite(v)) out.set(m.id, v);
  }
  return out;
}

/** `params` with every absent field taken from the tenant's values (fields the request sent win). */
export function withWavePlanDefaults(params: WavePlanParams, values: SourcingParamValues): WavePlanParams {
  const cap = values.get(WAVE_PLAN_PARAMS.quarterlyOneTimeCap);
  const launches = values.get(WAVE_PLAN_PARAMS.maxLaunchesPerQuarter);
  const from = values.get(WAVE_PLAN_PARAMS.earliestStart);
  const to = values.get(WAVE_PLAN_PARAMS.latestStart);
  return {
    ...(params.quarterlyOneTimeCap === undefined && cap !== undefined ? { quarterlyOneTimeCap: cap } : {}),
    ...(params.maxLaunchesPerQuarter === undefined && launches !== undefined ? { maxLaunchesPerQuarter: launches } : {}),
    ...(params.window === undefined && from !== undefined && to !== undefined ? { window: { from, to } } : {}),
    ...params,
  };
}

/**
 * CAP-01: `params` with the capacity settled. `useCapacity` defaults to on when the request names a `capacity` or the tenant
 * has a calendar of its own (any `capacity_role` member), else off. Off: both fields are left out, so the spec is the one
 * a run before CAP-01 had (same cache key, same result). On: `capacity` is filled from the tenant's calendar and demand
 * (the illustrative defaults for what it has no rows for), so the stored spec carries the exact calendar the run used.
 */
export async function withCapacity(tx: TenantTx, params: WavePlanParams): Promise<WavePlanParams> {
  const { capacity: given, ...rest } = params;
  delete (rest as { useCapacity?: boolean }).useCapacity;
  const roles = await loadCapacityRoles(tx);
  const on = params.useCapacity ?? (given !== undefined || roles.length > 0);
  if (!on) return rest;
  if (given !== undefined) return { ...rest, useCapacity: true, capacity: given };
  const levers = (await loadMembers(tx)).members['lever'] ?? [];
  return { ...rest, useCapacity: true, capacity: CapacityInput.parse(capacityInputOf(resolveCapacity(levers, roles, await loadLeverDemand(tx)))) };
}

/**
 * A `wave_plan` spec with the tenant's defaults filled in, checked against the contract again (a tenant value out of
 * range is a 422 like a bad request); any other spec as given.
 */
export async function withTenantDefaults(tx: TenantTx, spec: SolverSpec): Promise<SolverSpec> {
  if (spec.problem !== 'wave_plan') return spec;
  const { members } = await loadSourcingMembers(tx);
  const values = sourcingParamValues(members['sourcing_param'] ?? []);
  const params = await withCapacity(tx, withWavePlanDefaults(spec.params, values));
  return SolverSpecSchema.parse({ ...spec, params });
}
