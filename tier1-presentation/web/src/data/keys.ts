import type { ScenarioId, StudyId, TenantSlug } from '@glidepath/api-contract';

/**
 * Query keys, one place. Tenant-scoped keys start with `['t', tenant]` and per-scenario keys
 * continue with `['scenario', id, <resource>]`, so a prefix invalidates a whole resource.
 */
export const dataKeys = {
  me: () => ['me'] as const,
  tenants: () => ['tenants'] as const,
  bundle: (tenant: TenantSlug) => ['t', tenant, 'bundle'] as const,
  members: (tenant: TenantSlug) => ['t', tenant, 'members'] as const,
  scenarios: (tenant: TenantSlug) => ['t', tenant, 'scenarios'] as const,
  inputs: (tenant: TenantSlug, id: ScenarioId) => ['t', tenant, 'scenario', id, 'inputs'] as const,
  calc: (tenant: TenantSlug, id: ScenarioId) => ['t', tenant, 'scenario', id, 'calc'] as const,
  /** Prefix of every page set of one scenario's history, whatever its page size. */
  history: (tenant: TenantSlug, id: ScenarioId) =>
    ['t', tenant, 'scenario', id, 'history'] as const,
  studies: (tenant: TenantSlug, id: ScenarioId) => ['t', tenant, 'scenario', id, 'studies'] as const,
  inventory: (tenant: TenantSlug) => ['t', tenant, 'inventory'] as const,
  /** UAT-10: one study's grouped data. Nested under `studies`, so whatever invalidates the tiles invalidates it too. */
  studyData: (tenant: TenantSlug, id: ScenarioId, study: StudyId, split?: unknown) =>
    ['t', tenant, 'scenario', id, 'studies', 'data', study, split ?? null] as const,
  historyPages: (tenant: TenantSlug, id: ScenarioId, limit: number | undefined) =>
    ['t', tenant, 'scenario', id, 'history', { limit: limit ?? null }] as const,
};
