import { ApiError, problemTypes, type ApiClient, type Tenant } from '@glidepath/api-contract';

/**
 * Small shared reads of tier 2's answers (no rules of its own):
 * - `isTenantBrewing(e)`: a tenant route answered 409 `tenantBrewing` (ONB-03 guard).
 * - `openingScenario(client, tenant)`: the scenario a tenant opens on, as `/` picks it (WEB-12):
 *   tier 2's `defaultScenarioId`, else the first listed that is not archived.
 * - `notReady(t)`: the tenant row's lifecycle says brewing or failed (absent = ready).
 */

export const isTenantBrewing = (e: unknown): boolean =>
  e instanceof ApiError &&
  e.status === 409 &&
  !e.synthetic &&
  e.problem.type === problemTypes.tenantBrewing;

export async function openingScenario(
  client: Pick<ApiClient, 'scenarios'>,
  tenant: string,
): Promise<string | null> {
  const list = await client.scenarios({ params: { tenant } });
  return list.defaultScenarioId ?? list.scenarios.find((s) => !s.archived)?.id ?? null;
}

export type NotReady = 'brewing' | 'failed';

export const notReady = (t: Pick<Tenant, 'lifecycle'> | undefined): NotReady | null =>
  t?.lifecycle === 'brewing' || t?.lifecycle === 'failed' ? t.lifecycle : null;
