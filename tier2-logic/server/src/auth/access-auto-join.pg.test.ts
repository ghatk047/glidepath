import { MeResponse } from '@glidepath/api-contract';
import type { TestDatabase } from '@glidepath/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACCESS_JWT_HEADER } from './access';
import { startFakeAccess } from './testing/fake-access';
import type { FakeAccess } from './testing/fake-access';
import { DEMO, MODEL_VERSION, startAuthHarness } from './testing/harness';
import type { AuthHarness } from './testing/harness';
import { tenantIdForSlug } from './tenant-ids';

/**
 * TEN-04: ACCESS_AUTO_TENANTS (OPS-09) joins a new Access user only to a tenant the operator seeded and that is
 * ready. Every tenant below sits at the deterministic id of its slug (`tenantIdForSlug`, what the auto-join looks up),
 * so without the lifecycle and creator checks of `joinTenant` the new user would be joined to each of them:
 *
 * - `brew`: lifecycle `brewing` (no creator: a seeded tenant whose model data is being rebuilt);
 * - `fail`: lifecycle `failed`;
 * - `made`: ready, but a user created it (`created_by` set, as onboarding's `create_tenant` and the AI new-tenant
 *   seed set it), under a slug the operator happened to list;
 * - `ok`: ready, seeded (no creator): the one tenant the user joins.
 */

const TENANTS = [
  { slug: 'brew', lifecycle: 'brewing', createdBy: null },
  { slug: 'fail', lifecycle: 'failed', createdBy: null },
  { slug: 'made', lifecycle: 'ready', createdBy: DEMO.id },
  { slug: 'ok', lifecycle: 'ready', createdBy: null },
] as const;

/** The tenants above, as the owner role (FORCE RLS: one tenant context per insert). */
async function seedTenants(db: TestDatabase): Promise<void> {
  await db.withClient(async (c) => {
    for (const t of TENANTS) {
      const id = tenantIdForSlug(t.slug);
      await c.query('begin');
      await c.query(`select set_config('app.tenant_id', $1, true)`, [id]);
      await c.query(
        `insert into tenant (id, slug, name, currency, base_year, target_year, fiscal_calendar, ticker, model_version_id, status, created_at,
                             lifecycle, created_by)
         values ($1, $2, $3, 'USD', 2026, 2027, 'calendar', null, $4, 'active', now(), $5, $6)`,
        [id, t.slug, `Tenant ${t.slug}`, MODEL_VERSION, t.lifecycle, t.createdBy],
      );
      await c.query('commit');
    }
  });
}

let fake: FakeAccess;
let h: AuthHarness;

beforeAll(async () => {
  fake = await startFakeAccess();
  h = await startAuthHarness({
    env: fake.env({ ACCESS_AUTO_TENANTS: TENANTS.map((t) => t.slug).join(',') }),
    accessCertsUrl: fake.certsUrl,
    seed: seedTenants,
  });
}, 120_000);

afterAll(async () => {
  await h?.close();
  await fake?.close();
});

/** Signs a new address in through Access; its memberships (slug, role) as `/api/me` lists them (RLS: its own only). */
async function signIn(email: string): Promise<string[][]> {
  const res = await h.app.request('/api/me', { headers: { [ACCESS_JWT_HEADER]: await fake.sign(email) } });
  expect(res.status).toBe(200);
  return MeResponse.parse(await res.json()).memberships.map((m) => [m.tenantSlug, m.role]);
}

describe('ACCESS_AUTO_TENANTS never joins a brewing, failed or user-made tenant (TEN-04)', () => {
  it('a new Access user joins only the ready, seeded tenant; the others are skipped with a reason in the log', async () => {
    expect(await signIn('auto.join@gmail.com')).toEqual([['ok', 'editor']]);
    const logged = (msg: string, slug: string): boolean => h.lines.some((l) => l.includes(msg) && l.includes(`"tenant":"${slug}"`));
    expect(logged('ACCESS_AUTO_TENANTS names a tenant that is not ready; not joined', 'brew')).toBe(true);
    expect(logged('ACCESS_AUTO_TENANTS names a tenant that is not ready; not joined', 'fail')).toBe(true);
    expect(logged('ACCESS_AUTO_TENANTS names a tenant a user created; not joined', 'made')).toBe(true);
  });

  it('once the brewing tenant is ready, a later new user joins it too; the user-made tenant stays out', async () => {
    await h.test.withClient(async (c) => {
      await c.query('begin');
      await c.query(`select set_config('app.tenant_id', $1, true)`, [tenantIdForSlug('brew')]);
      await c.query(`update tenant set lifecycle = 'ready'`);
      await c.query('commit');
    });
    expect((await signIn('later.user@gmail.com')).sort()).toEqual([['brew', 'editor'], ['ok', 'editor']]);
  });
});
