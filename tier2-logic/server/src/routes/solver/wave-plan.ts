import { CapacityInput, SolverSpec as SolverSpecSchema } from '@glidepath/api-contract';
import type { SolverSpec } from '@glidepath/api-contract';
import { listBenchmarks, loadCapacityRoles, loadInventoryMembers, loadLeverDemand, loadMembers, loadSourcingMembers } from '@glidepath/data-access';
import { capacityInputOf, deviceCatalog, inventoryHash, leasebackCatalog, licenceCatalog, locationCatalog, networkCatalog, resolveCapacity, resolveLocationCatalog, studyOfProblem } from '@glidepath/domain';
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
  if (spec.problem === 'device_lifecycle') return withDeviceDefaults(tx, spec);
  if (spec.problem === 'licence_mix') return withLicenceDefaults(tx, spec);
  if (spec.problem === 'network_design') return withNetworkDefaults(tx, spec);
  if (spec.problem === 'leaseback') return withLeasebackDefaults(tx, spec);
  if (spec.problem === 'location_plan') return withLocationDefaults(tx, spec);
  if (spec.problem !== 'wave_plan') return spec;
  const { members } = await loadSourcingMembers(tx);
  const values = sourcingParamValues(members['sourcing_param'] ?? []);
  const params = await withCapacity(tx, withWavePlanDefaults(spec.params, values));
  return SolverSpecSchema.parse({ ...spec, params });
}

/**
 * DEV-17: a `device_lifecycle` spec with the study's data pinned. `catalog` (the classes, defaults, hand-off map and sample
 * mix of the domain's data files) and `basis` (the registry's node) are filled when absent; a tenant run carries the hash of
 * the asset register it is solved on (always recomputed here, never taken from the request), so the stored spec and a
 * changed register can never be mistaken for each other. The sample carries no hash: it reads nothing of the tenant's.
 */
async function withDeviceDefaults(tx: TenantTx, spec: Extract<SolverSpec, { problem: 'device_lifecycle' }>): Promise<SolverSpec> {
  const study = studyOfProblem('device_lifecycle')!;
  const data =
    spec.params.data.source === 'tenant'
      ? { source: 'tenant' as const, hashes: { inv_asset: inventoryHash(await loadInventoryMembers(tx, 'asset')) } }
      : { source: 'sample' as const };
  return SolverSpecSchema.parse({
    ...spec,
    params: {
      ...spec.params,
      data,
      catalog: spec.params.catalog ?? deviceCatalog(),
      ...(spec.params.basis === undefined && study.basis !== null ? { basis: study.basis } : {}),
    },
  });
}

/**
 * LIC-20: a `licence_mix` spec with the study's data pinned, as `withDeviceDefaults` does for devices. A tenant run carries
 * the hash of the licence upload and, unless the run reads a sample usage picture, of the usage upload (recomputed here,
 * never taken from the request). The sample carries no hash: it reads nothing of the tenant's.
 */
async function withLicenceDefaults(tx: TenantTx, spec: Extract<SolverSpec, { problem: 'licence_mix' }>): Promise<SolverSpec> {
  const study = studyOfProblem('licence_mix')!;
  const sample = spec.params.data.source === 'sample';
  const hashes: Record<string, string> = {};
  if (!sample) {
    hashes['inv_licence'] = inventoryHash(await loadInventoryMembers(tx, 'licence'));
    if (spec.params.sampleUsage !== true) hashes['inv_usage'] = inventoryHash(await loadInventoryMembers(tx, 'usage'));
  }
  return SolverSpecSchema.parse({
    ...spec,
    params: {
      ...spec.params,
      data: sample ? { source: 'sample' as const } : { source: 'tenant' as const, hashes },
      catalog: spec.params.catalog ?? licenceCatalog(),
      ...(spec.params.basis === undefined && study.basis !== null ? { basis: study.basis } : {}),
    },
  });
}

/**
 * TEL-16: a `network_design` spec with the study's data pinned. A tenant run carries the hashes of the site list and of the
 * price quotes (recomputed here, never taken from the request); the sample carries none: it reads nothing of the tenant's.
 */
async function withNetworkDefaults(tx: TenantTx, spec: Extract<SolverSpec, { problem: 'network_design' }>): Promise<SolverSpec> {
  const study = studyOfProblem('network_design')!;
  const sample = spec.params.data.source === 'sample';
  const hashes: Record<string, string> = {};
  if (!sample) {
    hashes['inv_site'] = inventoryHash(await loadInventoryMembers(tx, 'site'));
    hashes['inv_offer'] = inventoryHash(await loadInventoryMembers(tx, 'offer'));
  }
  return SolverSpecSchema.parse({
    ...spec,
    params: {
      ...spec.params,
      data: sample ? { source: 'sample' as const } : { source: 'tenant' as const, hashes },
      catalog: spec.params.catalog ?? networkCatalog(),
      ...(spec.params.basis === undefined && study.basis !== null ? { basis: study.basis } : {}),
    },
  });
}

/**
 * SLB-15: a `leaseback` spec with the study's data pinned. A tenant run carries the hash of the asset register it is solved
 * on (recomputed here, never taken from the request); the sample carries none: it reads nothing of the tenant's.
 */
async function withLeasebackDefaults(tx: TenantTx, spec: Extract<SolverSpec, { problem: 'leaseback' }>): Promise<SolverSpec> {
  const study = studyOfProblem('leaseback')!;
  const data =
    spec.params.data.source === 'tenant'
      ? { source: 'tenant' as const, hashes: { inv_asset: inventoryHash(await loadInventoryMembers(tx, 'asset')) } }
      : { source: 'sample' as const };
  return SolverSpecSchema.parse({
    ...spec,
    params: {
      ...spec.params,
      data,
      catalog: spec.params.catalog ?? leasebackCatalog(),
      ...(spec.params.basis === undefined && study.basis !== null ? { basis: study.basis } : {}),
    },
  });
}

/**
 * The footprint study's catalog for the caller's tenant: the domain's illustrative locations with every benchmark link
 * replaced by the tenant's effective value (its `bmk_override` over the global snapshot), so a tenant that overrides a
 * benchmark gets its own rates and a run's stored spec pins the numbers it was solved on.
 */
export async function footprintCatalog(tx: TenantTx): Promise<ReturnType<typeof resolveLocationCatalog>> {
  const effective = new Map((await listBenchmarks(tx)).map((b) => [b.id, b.effective]));
  return resolveLocationCatalog(locationCatalog(), (id) => effective.get(id));
}

/**
 * LOC-24: a `location_plan` spec with its catalog filled. The study reads no upload (today's heads are the scenario's own
 * cells), so there is no data hash: the catalog, with the tenant's benchmark values in it, is what the stored spec pins.
 */
async function withLocationDefaults(tx: TenantTx, spec: Extract<SolverSpec, { problem: 'location_plan' }>): Promise<SolverSpec> {
  return SolverSpecSchema.parse({ ...spec, params: { ...spec.params, catalog: spec.params.catalog ?? (await footprintCatalog(tx)) } });
}
