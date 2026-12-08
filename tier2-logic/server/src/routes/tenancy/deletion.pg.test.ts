import { TenantDeletionInfo, TenantsResponse, UserId } from '@glidepath/api-contract';
import { createTenant, setTenantLifecycle, withTenant, withUser } from '@glidepath/data-access';
import type { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app';
import type { AppEnv } from '../../app/tenant';
import { captureLogger } from '../../app/testing/fixtures';
import { dbMemberships, loadTenants } from '../../auth/memberships';
import { specBundleFromDir } from '../read/spec-source';
import { AA_ID, ANA, BOB, CAROL, asUser, startAaDatabase } from '../read/testing/aa-db';
import type { AaDatabase } from '../read/testing/aa-db';

/**
 * TEN-05 (manual migration 0022) on the seeded test database, app role, RLS on: a member deletes a company with all its
 * rows; American Airlines is refused by the route and by the database; a stranger gets the 404 of an unknown company.
 */

let env: AaDatabase;
let app: Hono<AppEnv>;

const info = (who: string, slug: string) => app.request(`/api/t/${slug}/deletion`, { headers: asUser(who).headers });
const remove = (who: string, slug: string, confirm = slug) =>
  app.request(`/api/t/${slug}/deletion`, { method: 'POST', headers: { ...asUser(who).headers, 'content-type': 'application/json' }, body: JSON.stringify({ confirm }) });

/** Rows of `tenantId` in every public table that has a tenant_id column, read past RLS as the superuser sees them. */
async function leftOf(tenantId: string): Promise<Record<string, number>> {
  return env.database.withClient(async (c) => {
    const tables = (
      await c.query<{ t: string }>(
        `select c.relname as t from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
         where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace`,
      )
    ).rows.map((r) => r.t);
    const out: Record<string, number> = {};
    await c.query('begin');
    await c.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    for (const t of [...tables, 'tenant']) {
      const col = t === 'tenant' ? 'id' : 'tenant_id';
      const n = Number((await c.query(`select count(*) as n from ${t} where ${col} = $1`, [tenantId])).rows[0]?.n);
      if (n > 0) out[t] = n;
    }
    await c.query('rollback');
    return out;
  });
}

/** A company ANA created, with BOB as a viewer and a few rows of its own. */
async function company(slug: string, failed = false): Promise<string> {
  const t = await withUser(env.app.db, ANA, (tx) => createTenant(tx, { slug, name: `Company ${slug}`, clientType: 'other', industry: null }));
  await env.database.withClient(async (c) => {
    await c.query('begin');
    await c.query(`select set_config('app.tenant_id', $1, true)`, [t.id]);
    await c.query(`insert into tenant_membership (tenant_id, user_id, role) values ($1, $2, 'viewer')`, [t.id, BOB]);
    await c.query(`insert into dimension_member (tenant_id, dim_key, member_key, label, attrs, sort, active) values ($1, 'inv_licence', 'a|b|c|user', 'b c', '{}', 1, true)`, [t.id]);
    await c.query(`insert into source (tenant_id, id, code, kind, title, url, as_of) values ($1, gen_random_uuid(), 'S-1', 'filing', 'Filing', null, '2026-02-01')`, [t.id]);
    await c.query(`insert into stored_object (tenant_id, bucket, key, content_type, bytes, sha256, size) values ($1, 'imports', 'k', 'text/csv', '\\x61', repeat('a', 64), 1)`, [t.id]);
    await c.query('commit');
  });
  if (failed) await withTenant(env.app.db, t.id, ANA, (tx) => setTenantLifecycle(tx, { status: 'failed', error: { step: 'profile', message: 'model down' } }));
  return t.id;
}

beforeAll(async () => {
  env = await startAaDatabase();
  const { logger } = captureLogger();
  app = createApp({
    logger,
    db: env.app,
    authenticate: (c) => {
      const u = c.req.header('x-test-user');
      return u ? UserId.parse(u) : null;
    },
    membership: dbMemberships(env.app.db),
    specBundle: specBundleFromDir(),
  });
}, 180_000);

afterAll(() => env?.close());

describe('TEN-05 delete a company', () => {
  it('names the creator, and unknown when there is no creation record', async () => {
    await company('named-co');
    expect(TenantDeletionInfo.parse(await (await info(BOB, 'named-co')).json())).toMatchObject({ name: 'Company named-co', deletable: true, createdByEmail: expect.stringContaining('@') });
    expect(TenantDeletionInfo.parse(await (await info(ANA, 'aa')).json())).toMatchObject({ createdByEmail: null, deletable: false });
  });

  it('refuses the protected company in the route and in the database', async () => {
    expect((await remove(ANA, 'aa')).status).toBe(403);
    const direct = (scope: string) => env.database.withClient(async (c) => {
      await c.query("select set_config('app.tenant_id', $1, false)", [scope]);
      try {
        await c.query('select delete_tenant($1, $2)', [AA_ID, ANA]);
      } finally {
        await c.query("select set_config('app.tenant_id', '', false)");
      }
    });
    await expect(direct(AA_ID)).rejects.toThrow(/protected/);
    // a connection not scoped to the company cannot remove it, whoever it names
    await expect(direct('')).rejects.toThrow(/no such tenant/);
    expect((await leftOf(AA_ID)).tenant).toBe(1);
    const mine = TenantsResponse.parse(await loadTenants(env.app.db, UserId.parse(ANA)));
    expect(mine.tenants.find((t) => t.slug === 'aa')?.deletable).toBeUndefined();
    expect(mine.tenants.find((t) => t.slug === 'named-co')?.deletable).toBe(true);
  });

  it('a viewer deletes a failed company with every row; a stranger and a wrong confirmation delete nothing', async () => {
    const id = await company('doomed-co', true);
    const aaBefore = await leftOf(AA_ID);
    expect((await remove(CAROL, 'doomed-co')).status).toBe(404);
    expect((await remove(BOB, 'doomed-co', 'other')).status).toBe(400);
    expect(Object.keys(await leftOf(id))).toContain('dimension_member');
    const res = await remove(BOB, 'doomed-co');
    expect(res.status).toBe(200);
    expect(await leftOf(id)).toEqual({});
    expect(await leftOf(AA_ID)).toEqual(aaBefore);
    expect((await info(BOB, 'doomed-co')).status).toBe(404);
  });
});
