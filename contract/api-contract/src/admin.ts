import { z } from 'zod';
import { MembershipRole } from './core';

/**
 * Platform administration (outside any tenant): which tenants the people of an e-mail domain see when they sign in
 * through Cloudflare Access. Only users whose address is in PLATFORM_ADMIN_EMAILS may call these routes; everyone
 * else gets 403. `GET /api/me` says `admin: true` for them.
 *
 * - `GET    /api/admin/domain-access`                      → `DomainAccessResponse`
 * - `PUT    /api/admin/domain-access`  `DomainAccessRule`  → `DomainAccessResponse` (add a rule or change its role)
 * - `DELETE /api/admin/domain-access?domain=&tenant=`      → `DomainAccessResponse`
 *
 * Every answer is the whole list after the change. Removing a rule does not remove memberships it already granted.
 */

/** `*`: every ready tenant, including ones created later. */
export const ALL_TENANTS = '*';

/** A lower-case host name with at least one dot (`bp.com`); input is trimmed and lower-cased. */
export const AccessDomain = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/, 'must be a domain name such as example.com');
export type AccessDomain = z.infer<typeof AccessDomain>;

/** A tenant slug, or `*` for every ready tenant. */
export const AccessTenant = z.union([
  z.literal(ALL_TENANTS),
  z.string().regex(/^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$/, 'must be a tenant slug or *'),
]);
export type AccessTenant = z.infer<typeof AccessTenant>;

/** The role a rule grants: never owner. */
export const AccessRole = MembershipRole.exclude(['owner']);
export type AccessRole = z.infer<typeof AccessRole>;

/** One rule; also the body of `PUT /api/admin/domain-access`. */
export const DomainAccessRule = z.object({
  domain: AccessDomain,
  tenant: AccessTenant,
  role: AccessRole,
});
export type DomainAccessRule = z.infer<typeof DomainAccessRule>;

/** Query of `DELETE /api/admin/domain-access`. */
export const DomainAccessKey = z.object({
  domain: AccessDomain,
  tenant: AccessTenant,
});
export type DomainAccessKey = z.infer<typeof DomainAccessKey>;

/** Every rule, by domain then tenant. */
export const DomainAccessResponse = z.object({ rules: z.array(DomainAccessRule) });
export type DomainAccessResponse = z.infer<typeof DomainAccessResponse>;
