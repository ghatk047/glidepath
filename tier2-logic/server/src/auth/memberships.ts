import type {
  ClientType,
  MeResponse,
  ModelVersionId,
  TenantId,
  TenantSlug,
  TenantsResponse,
  UserId,
} from '@glidepath/api-contract';
import {
  findMyMembership,
  getCurrentUser,
  listMyMemberships,
  listMyTenantLifecycles,
  withUser,
} from '@glidepath/data-access';
import type { Db, TenantLifecycleInfo, UserMembership } from '@glidepath/data-access';
import type { MembershipResolver } from '../app/tenant';
import { tenantMonogram } from './monogram';
import { isDeletable } from '../routes/tenancy/protected';

/**
 * Roles come from tenant_membership (ADR-014), read with DATA-05's `withUser` repositories: RLS
 * (own_memberships, own_tenants) shows a user only their own memberships and tenants, so neither
 * answer can name another user's tenant.
 */

/** The tenant middleware's membership lookup for `/api/t/:tenant/*`. */
export function dbMemberships(db: Db): MembershipResolver {
  return (userId, slug) =>
    withUser(db, userId, async (tx) => {
      const m = await findMyMembership(tx, slug);
      if (!m) return null;
      // ONB-03: a tenant still brewing (or failed) answers 409 on every tenant route but status, retry and invites.
      const life = (await listMyTenantLifecycles(tx, slug)).get(m.tenant.id);
      return {
        tenantId: m.tenant.id as TenantId,
        slug: m.tenant.slug as TenantSlug,
        role: m.role,
        ...(life ? { lifecycle: life.lifecycle } : {}),
      };
    });
}

const toMembership = (m: UserMembership): MeResponse['memberships'][number] => ({
  tenantId: m.tenant.id as TenantId,
  tenantSlug: m.tenant.slug as TenantSlug,
  tenantName: m.tenant.name,
  role: m.role,
});

const monogramOf = (t: { slug: string; name: string }): { monogram?: string } => {
  const monogram = tenantMonogram(t);
  return monogram === t.slug.toUpperCase() ? {} : { monogram };
};

const toTenant = (m: UserMembership, life: TenantLifecycleInfo | undefined): TenantsResponse['tenants'][number] => ({
  id: m.tenant.id as TenantId,
  slug: m.tenant.slug as TenantSlug,
  name: m.tenant.name,
  currency: m.tenant.currency,
  baseYear: m.tenant.base_year,
  targetYear: m.tenant.target_year,
  fiscalCalendar: m.tenant.fiscal_calendar,
  ticker: m.tenant.ticker,
  status: m.tenant.status,
  modelVersionId: m.tenant.model_version_id as ModelVersionId,
  role: m.role,
  // Sent when it is not simply the slug in capitals (the contract's reading of an absent monogram): `UA` for united-airlines.
  ...monogramOf(m.tenant),
  // The contract reads an absent lifecycle as `ready` and an absent client type or industry as unknown.
  ...(life && life.lifecycle !== 'ready' ? { lifecycle: life.lifecycle } : {}),
  ...(life?.clientType ? { clientType: life.clientType as ClientType } : {}),
  ...(life?.industry ? { industry: life.industry } : {}),
  ...(isDeletable(m.tenant.slug) ? { deletable: true } : {}),
});

/** `GET /api/me`: the user and their memberships with roles; null when the user no longer exists. */
export function loadMe(db: Db, userId: UserId): Promise<MeResponse | null> {
  return withUser(db, userId, async (tx) => {
    const user = await getCurrentUser(tx);
    if (!user) return null;
    const memberships = await listMyMemberships(tx);
    return {
      user: { id: user.id as UserId, email: user.email, name: user.name },
      memberships: memberships.map(toMembership),
    };
  });
}

/** `GET /api/tenants`: only the tenants the user belongs to, with their role in each. */
export function loadTenants(db: Db, userId: UserId): Promise<TenantsResponse> {
  return withUser(db, userId, async (tx) => {
    const lives = await listMyTenantLifecycles(tx);
    return { tenants: (await listMyMemberships(tx)).map((m) => toTenant(m, lives.get(m.tenant.id))) };
  });
}
