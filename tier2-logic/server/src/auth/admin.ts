import { DomainAccessKey, DomainAccessRule, TelemetryQuery } from '@glidepath/api-contract';
import type { DomainAccessResponse } from '@glidepath/api-contract';
import type { Db } from '@glidepath/data-access';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { ApiError } from '../app/problem';
import type { AppEnv } from '../app/tenant';
import type { AuthCore } from './service';
import type { AuthSettings } from './settings';
import { adminTelemetry } from '../telemetry/telemetry';
import { listPeople } from './people';
import { deleteDomainRule, findUserById, listDomainRules, putDomainRule } from './store';

/**
 * Platform administration (contract `adminRoutes`): the e-mail domain -> tenant access rules of manual migration 0010,
 * which the Cloudflare Access sign-in applies (auth/access.ts). Only a signed-in user whose address is in
 * PLATFORM_ADMIN_EMAILS may list or change them: 401 without a session, 403 for anyone else. Writes go through the
 * SECURITY DEFINER functions (the app role cannot write the table) and the CSRF guard like every other mutation.
 * Removing a rule does not remove memberships it already granted. `GET /api/admin/users` (NXT-05) lists everyone who
 * has an account: name, address, registered, last seen, number of companies (manual migration 0011).
 * `GET /api/admin/telemetry` is the UAT usage report (manual migration 0021, telemetry/telemetry.ts).
 */

/** True when `email` is one of the platform administrators (case-insensitive). */
export function isPlatformAdmin(settings: Pick<AuthSettings, 'adminEmails'>, email: string): boolean {
  return settings.adminEmails.includes(email.trim().toLowerCase());
}

export const ADMIN_ONLY = 'Only a platform administrator may change who sees which companies.';

async function listAnswer(db: Db): Promise<DomainAccessResponse> {
  const rules = await listDomainRules(db);
  return { rules: rules.map((r) => DomainAccessRule.parse({ domain: r.domain, tenant: r.tenant, role: r.role })) };
}

export function platformAdminRoutes(core: AuthCore, db: Db): Hono<AppEnv> {
  const r = new Hono<AppEnv>();

  /** The administrator's user id; 401 when signed out, 403 when not an administrator. */
  async function admin(c: Context<AppEnv>): Promise<string> {
    const s = await core.session(c);
    if (!s) throw ApiError.unauthenticated();
    const user = await findUserById(db, s.userId);
    if (!user || !isPlatformAdmin(core.settings, user.email)) throw ApiError.forbidden(ADMIN_ONLY);
    c.header('cache-control', 'private, no-store');
    return user.id;
  }

  r.get('/api/admin/domain-access', async (c) => {
    await admin(c);
    return c.json(await listAnswer(db));
  });

  r.put('/api/admin/domain-access', async (c) => {
    const actor = await admin(c);
    const rule = DomainAccessRule.parse(await c.req.json());
    await putDomainRule(db, rule, actor);
    c.get('log').info('admin: domain access rule set', { domain: rule.domain, tenant: rule.tenant, role: rule.role });
    return c.json(await listAnswer(db));
  });

  r.delete('/api/admin/domain-access', async (c) => {
    await admin(c);
    const key = DomainAccessKey.parse({ domain: c.req.query('domain'), tenant: c.req.query('tenant') });
    const removed = await deleteDomainRule(db, key);
    if (removed) c.get('log').info('admin: domain access rule removed', { domain: key.domain, tenant: key.tenant });
    return c.json(await listAnswer(db));
  });

  r.get('/api/admin/users', async (c) => {
    await admin(c);
    return c.json(await listPeople(db));
  });

  r.get('/api/admin/telemetry', async (c) => {
    await admin(c);
    return c.json(await adminTelemetry(db, TelemetryQuery.parse({ days: c.req.query('days') }), core.now()));
  });

  return r;
}
