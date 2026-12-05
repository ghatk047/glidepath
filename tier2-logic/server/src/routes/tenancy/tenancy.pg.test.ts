import {
  Problem,
  TenantBundle,
  TenantBundleImportResult,
  TenantId,
  UserId,
  tenancyRoutes,
} from '@glidepath/api-contract';
import { createChangesetStore, createTenant, sql, withTenant, withUser } from '@glidepath/data-access';
import { bundleDigest, engineOverrides, engineValues, resolveInputs, type TenantBundleDoc } from '@glidepath/domain';
import { compile } from '@glidepath/engine';
import type { ModelBundle } from '@glidepath/spec';
import { specBundle as loadSpecBundle } from '@glidepath/testkit';
import type { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app';
import type { AppEnv, MembershipResolver } from '../../app/tenant';
import { captureLogger } from '../../app/testing/fixtures';
import { specBundleFromDir } from '../read/spec-source';
import { AA_ID, ANA, BOB, MINE, ZZ_ID, ZZ_SCENARIO, asUser, startAaDatabase } from '../read/testing/aa-db';
import type { AaDatabase } from '../read/testing/aa-db';

/**
 * TEN-03 on the seeded tenants (pg-local, app role, RLS on): aa (the AA seed: members, 415 lines with their lever
 * links, defaults, the five presets and a user child of C with a pin; ANA owner, EVE editor) and zz (BOB editor). A
 * fresh tenant made by `createTenant` (empty) takes aa's bundle and must evaluate exactly as aa does.
 */

const EVE = '00000000-0000-4000-8000-0000000000e5';
const SOURCE_ID = '00000000-0000-4000-8000-0000000005a1';
/** A valid `contract` member (SRC-02), as the leak spec's. */
const CONTRACT_ATTRS = {
  vendor_name: 'Mainframe supplier', vendor: null, category: 'Infrastructure', lines: [], start_month: '2025-06', term_months: 36,
  renewal_month: '2027-06', notice_days: 90, escalator_pct: 0.03, auto_renew: 0, target_cut_pct: 0.07, source: 'Filing 10-K', confidence: 'L',
};
/** Nodes compared across the round trip; every output node is compared too. */
const HEADLINE = ['base.total', 'res.net', 'res.gap'];
const sqlOrigins = sql`select distinct origin::text as origin from changeset`;

let env: AaDatabase;
let app: Hono<AppEnv>;
let spec: ModelBundle;

const json = (headers: Record<string, string>) => ({ ...headers, 'content-type': 'application/json' });
const path = (tenant: string) => tenancyRoutes.tenantBundleExport.path.replace(':tenant', tenant);
const exportAs = (who: string, tenant = 'aa', a: Hono<AppEnv> = app) => a.request(path(tenant), { headers: asUser(who).headers });
const importAs = (who: string, tenant: string, body: unknown, a: Hono<AppEnv> = app) =>
  a.request(path(tenant), { method: 'POST', headers: json(asUser(who).headers), body: typeof body === 'string' ? body : JSON.stringify(body) });

async function exported(tenant = 'aa'): Promise<TenantBundle> {
  const res = await exportAs(ANA, tenant);
  expect(res.status).toBe(200);
  return TenantBundle.parse(await res.json());
}

/** Rows a superuser sees with `tenant`'s RLS context: a count per tenant table. */
async function counts(tenant: string): Promise<Record<string, number>> {
  return env.database.withClient(async (c) => {
    await c.query('begin');
    try {
      await c.query(`select set_config('app.tenant_id', $1, true)`, [tenant]);
      const out: Record<string, number> = {};
      for (const table of ['dimension_member', 'line_item', 'line_item_lever', 'variable_value', 'scenario', 'scenario_value', 'node_override', 'changeset', 'change', 'calc_run', 'source', 'audit_log']) {
        out[table] = Number((await c.query(`select count(*) as n from ${table} where tenant_id = $1`, [tenant])).rows[0]?.n);
      }
      return out;
    } finally {
      await c.query('rollback');
    }
  });
}

/** The engine on the tenant's stored members and inputs, per scenario key: the headline nodes and every output node. */
async function evaluate(tenantId: string): Promise<Record<string, Record<string, number>>> {
  return withTenant(env.app.db, tenantId, ANA, async (tx) =>
    createChangesetStore(tx).transaction(async (t) => {
      const model = compile(spec, await t.loadMembers());
      const variables = spec.variables.map((v) => v.id);
      const nodes = [...new Set([...HEADLINE, ...spec.nodes.filter((n) => n.output && n.dims.length === 0).map((n) => n.id)])];
      const out: Record<string, Record<string, number>> = {};
      for (const s of await t.loadScenarios()) {
        const input = await t.loadInputs(s.id);
        const values = resolveInputs(input.defaults, input.chain, input.overrides, { variables }).values;
        const ev = model.evaluate(engineValues(values), engineOverrides(input.overrides));
        out[s.key] = Object.fromEntries(nodes.map((n) => [n, ev.get(n)]));
      }
      return out;
    }),
  );
}

beforeAll(async () => {
  env = await startAaDatabase();
  spec = await loadSpecBundle();
  await env.database.withClient(async (c) => {
    await c.query(`insert into app_user (id, email, name) values ($1, 'eve@example.test', 'Eve')`, [EVE]);
    await c.query('begin');
    await c.query(`select set_config('app.tenant_id', $1, true)`, [AA_ID]);
    await c.query(`insert into tenant_membership (tenant_id, user_id, role) values ($1, $2, 'editor')`, [AA_ID, EVE]);
    // what the real AA seed has and the fixture lacks: a tenant source two lines cite, a sourcing member, an override
    await c.query(`insert into source (tenant_id, id, code, kind, title, url, as_of) values ($1, $2, 'S-FIL1', 'filing', 'Filing 10-K', null, '2026-02-01')`, [AA_ID, SOURCE_ID]);
    await c.query(`update line_item set source_id = $2 where tenant_id = $1 and member_key in (select member_key from line_item where tenant_id = $1 order by member_key limit 2)`, [AA_ID, SOURCE_ID]);
    await c.query(`insert into dimension_member (tenant_id, dim_key, member_key, label, attrs, sort, active) values ($1, 'contract', 'ct_mainframe', 'Mainframe contract', $2, 1, true)`, [AA_ID, JSON.stringify(CONTRACT_ATTRS)]);
    await c.query(`insert into dimension_member (tenant_id, dim_key, member_key, label, attrs, sort, active) values ($1, 'bmk_override', 'aws-ec2-m5', 'EC2 m5', $2, 1, true)`, [AA_ID, JSON.stringify({ value: 0.0917, by: BOB, at: '2026-11-30T09:00:00.000Z' })]);
    await c.query('commit');
  });
  const { logger } = captureLogger();
  app = createApp({
    logger,
    db: env.app,
    authenticate: (c) => {
      const u = c.req.header('x-test-user');
      return u ? UserId.parse(u) : null;
    },
    membership: env.membership,
    specBundle: specBundleFromDir(),
  });
}, 180_000);

afterAll(() => env?.close());

describe('GET /api/t/:tenant/data/bundle', () => {
  it('owner downloads a versioned bundle with a sha256 digest of its own rows only (two tenants)', async () => {
    const res = await exportAs(ANA);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="glidepath-aa-\d{4}-\d{2}-\d{2}\.json"$/);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const text = await res.text();
    const b = TenantBundle.parse(JSON.parse(text));
    expect(b).toMatchObject({ format: 'glidepath.tenant-bundle', version: 1, members: [], exportedBy: null });
    expect(bundleDigest(b as unknown as TenantBundleDoc)).toBe(b.digest);
    expect(b.tenant.slug).toBe('aa');
    expect(b.scenarios.map((s) => s.key)).toEqual(['rates', 'A', 'B', 'C', 'D', 'custom-c']);
    expect(b.scenarios.find((s) => s.key === 'custom-c')).toMatchObject({ parentKey: 'C', locked: false, kind: 'user' });
    expect(b.dimensionMembers.filter((m) => m.dim === 'line')).toHaveLength(415);
    expect(b.overrides).toEqual([expect.objectContaining({ scenarioKey: 'custom-c', reason: 'CFO pin', value: 99.5 })]);
    expect(b.changesets.every((c) => c.authorEmail === null)).toBe(true);
    // none of zz's rows, ids or words; no user id or address of anyone
    for (const foreign of ['vp_zz', 'ZZ VP', 'zz-own', 'zz only', ZZ_ID, ZZ_SCENARIO, 'Example Air', ANA, BOB, EVE, '@example.test', AA_ID, MINE]) {
      expect(text, foreign).not.toContain(foreign);
    }
    expect(b.values.some((v) => v.value === 777)).toBe(false);
  });

  it('only an owner may export: an editor gets 403, a stranger the 404 of an unknown tenant', async () => {
    expect((await exportAs(EVE)).status).toBe(403);
    expect((await exportAs(BOB)).status).toBe(404);
    expect((await exportAs(BOB, 'zz')).status).toBe(403);
  });
});

describe('POST /api/t/:tenant/data/bundle', () => {
  let bundle: TenantBundle;
  let fresh: { id: string; slug: string };

  beforeAll(async () => {
    bundle = await exported();
    const t = await withUser(env.app.db, ANA, (tx) => createTenant(tx, { slug: 'nb', name: 'Northbank', clientType: 'other', industry: null }));
    fresh = { id: t.id, slug: t.slug };
  }, 60_000);

  it('only an owner may import: an editor gets 403 and nothing is written', async () => {
    const before = await counts(AA_ID);
    const res = await importAs(EVE, 'aa', { bundle, dryRun: true });
    expect(res.status).toBe(403);
    expect(Problem.parse(await res.json()).status).toBe(403);
    expect(await counts(AA_ID)).toEqual(before);
  });

  it('a tampered bundle (a value changed after export) is refused with 422 and writes nothing', async () => {
    const before = await counts(fresh.id);
    const tampered = { ...bundle, values: bundle.values.map((v, i) => (i === 0 ? { ...v, value: v.value + 1 } : v)) };
    const res = await importAs(ANA, fresh.slug, { bundle: tampered });
    expect(res.status).toBe(422);
    expect(Problem.parse(await res.json()).detail).toMatch(/digest does not match/);
    const forged = await importAs(ANA, fresh.slug, { bundle: { ...bundle, digest: `sha256:${'a'.repeat(64)}` } });
    expect(forged.status).toBe(422);
    expect(await counts(fresh.id)).toEqual(before);
  });

  it('a dry run counts what it would add and writes nothing', async () => {
    const before = await counts(fresh.id);
    const res = await importAs(ANA, fresh.slug, { bundle, dryRun: true });
    expect(res.status).toBe(200);
    const r = TenantBundleImportResult.parse(await res.json());
    expect(r).toMatchObject({ dryRun: true, digest: bundle.digest, changesetId: null });
    expect(r.added.scenarios).toBe(6);
    expect(r.added.overrides).toBe(1);
    expect(r.added.values).toBe(bundle.values.length);
    expect(r.added.dimensionMembers).toBe(bundle.dimensionMembers.length);
    expect(r.added.changesets).toBe(7);
    expect(r.updated).toEqual({ scenarios: 0, values: 0, overrides: 0, dimensionMembers: 0, members: 0, changesets: 0 });
    expect(await counts(fresh.id)).toEqual(before);
  });

  it('round trip: aa → an empty tenant reproduces identical engine results for every preset and the user scenario', async () => {
    const res = await importAs(ANA, fresh.slug, { bundle });
    const text = await res.text();
    expect(res.status, text).toBe(200);
    const r = TenantBundleImportResult.parse(JSON.parse(text));
    expect(r.dryRun).toBe(false);
    expect(r.changesetId).not.toBeNull();
    expect(r.added.scenarios).toBe(6);

    const [mine, theirs] = [await evaluate(AA_ID), await evaluate(fresh.id)];
    expect(Object.keys(theirs).sort()).toEqual(Object.keys(mine).sort());
    for (const key of Object.keys(mine)) expect(theirs[key], key).toEqual(mine[key]);
    for (const key of ['rates', 'C', 'custom-c']) expect(Number.isFinite(mine[key]!['res.net'])).toBe(true);
    expect(Object.keys(mine)).toEqual(expect.arrayContaining(['rates', 'A', 'B', 'C', 'D', 'custom-c']));

    // the copy exports the same model data (its own tenant record and history aside)
    const copy = await exported(fresh.slug);
    const data = (b: TenantBundle) => ({ scenarios: b.scenarios, values: b.values.map((v) => ({ ...v, confidence: null })), overrides: b.overrides, dimensionMembers: b.dimensionMembers });
    expect(data(copy)).toEqual(data(bundle));
    expect(copy.tenant).toMatchObject({ slug: 'nb', name: 'Northbank', currency: bundle.tenant.currency, baseYear: bundle.tenant.baseYear });
    // the cited source exists in the copy (its own row) and its two lines point at it; the override names the importer
    const cited = await env.database.withClient(async (c) => {
      await c.query('begin');
      try {
        await c.query(`select set_config('app.tenant_id', $1, true)`, [fresh.id]);
        const src = (await c.query<{ id: string; code: string; tenant_id: string }>('select id, code, tenant_id from source where tenant_id = $1', [fresh.id])).rows;
        const lines = Number((await c.query('select count(*) as n from line_item where tenant_id = $1 and source_id = $2', [fresh.id, src[0]?.id])).rows[0]?.n);
        const bmk = (await c.query<{ attrs: { by: string; value: number } }>(`select attrs from dimension_member where tenant_id = $1 and dim_key = 'bmk_override'`, [fresh.id])).rows;
        const contract = Number((await c.query(`select count(*) as n from dimension_member where tenant_id = $1 and dim_key = 'contract'`, [fresh.id])).rows[0]?.n);
        return { src, lines, bmk, contract };
      } finally {
        await c.query('rollback');
      }
    });
    expect(cited.src.map((r) => r.code)).toEqual(['S-FIL1']);
    expect(cited.src[0]!.id).not.toBe(SOURCE_ID);
    expect(cited.lines).toBe(2);
    expect(cited.bmk.map((r) => [r.attrs.by, r.attrs.value])).toEqual([[ANA, 0.0917]]);
    expect(cited.contract).toBe(1);
    // presets locked as they were, each with its calc_run; changesets have origin api
    const rows = await counts(fresh.id);
    expect(rows.line_item).toBe(415);
    expect(rows.line_item_lever).toBe((await counts(AA_ID)).line_item_lever);
    expect(rows.calc_run).toBeGreaterThanOrEqual(6);
    const origins = await withTenant(env.app.db, fresh.id, ANA, async (tx) => (await tx.execute<{ origin: string }>(sqlOrigins)).rows.map((x) => x.origin));
    expect(new Set(origins)).toEqual(new Set(['api']));
    // aa is untouched
    expect((await exported()).values).toEqual(bundle.values);
  }, 180_000);

  it('importing the same bundle again changes nothing: every row unchanged, no changeset', async () => {
    const before = await counts(fresh.id);
    const res = await importAs(ANA, fresh.slug, { bundle });
    expect(res.status).toBe(200);
    const r = TenantBundleImportResult.parse(await res.json());
    expect(r.changesetId).toBeNull();
    expect(r.added).toEqual({ scenarios: 0, values: 0, overrides: 0, dimensionMembers: 0, members: 0, changesets: 0 });
    expect(r.unchanged.scenarios).toBe(6);
    expect(await counts(fresh.id)).toEqual(before);
  }, 120_000);

  it('a body over the cap is a 413 before it is parsed', async () => {
    const { logger } = captureLogger();
    const small = createApp({
      logger, db: env.app, membership: env.membership, specBundle: specBundleFromDir(), tenancy: { maxBundleBytes: 1024 },
      authenticate: (c) => (c.req.header('x-test-user') ? UserId.parse(c.req.header('x-test-user')) : null),
    });
    const res = await importAs(ANA, 'aa', { bundle, dryRun: true }, small);
    expect(res.status).toBe(413);
  });

  it('a brewing tenant answers 409 (the brewing guard applies) to every role but its owner, who may still export and import the bundle (TEN-04)', async () => {
    const { logger } = captureLogger();
    const brewing: MembershipResolver = async (userId, slug) => {
      const m = await env.membership(userId, slug);
      return m ? { ...m, tenantId: TenantId.parse(m.tenantId), lifecycle: 'brewing' } : null;
    };
    const guarded = createApp({
      logger, db: env.app, membership: brewing, specBundle: specBundleFromDir(),
      authenticate: (c) => (c.req.header('x-test-user') ? UserId.parse(c.req.header('x-test-user')) : null),
    });
    // an editor: the guard applies to the bundle as to every other route
    expect((await exportAs(EVE, 'aa', guarded)).status).toBe(409);
    expect((await importAs(EVE, 'aa', { bundle, dryRun: true }, guarded)).status).toBe(409);
    // the owner: TEN-04 lets the bundle through so a brewing tenant can be filled by import; other routes stay 409
    expect((await exportAs(ANA, fresh.slug, guarded)).status).toBe(200);
    expect((await importAs(ANA, fresh.slug, { bundle, dryRun: true }, guarded)).status).toBe(200);
    expect((await guarded.request(`/api/t/${fresh.slug}/scenarios`, { headers: asUser(ANA).headers })).status).toBe(409);
  });
});
