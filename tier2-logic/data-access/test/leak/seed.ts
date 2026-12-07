/**
 * The two-tenant database of the leak tests (DATA-10): migrated as a non-superuser owner, seeded with
 * the DATA-05 minimal seed (tenants A and B) plus rows of both tenants in every tenant table the
 * minimal seed leaves empty, so each table, and each repository that reads it, has a tenant-B row
 * that must never reach tenant A. Values are synthetic; B's strings say "tenant-b" so a leak is legible.
 */
import { createHash } from 'node:crypto';
import { clientConfig, getTestDatabaseUrl } from '@glidepath/pg-local';
import pg from 'pg';
import { loadMarketBenchmarks } from '../../src/benchmarks';
import { createDb } from '../../src/db';
import type { Db, DbHandle } from '../../src/db';
import { createAiReconfigJob, createExportJob, createImportJob, createSolverRun } from '../../src/jobs';
import { migrate } from '../../src/migrate';
import { sha256Hex } from '../../src/objects/port';
import { app_user, ask_job, audit_log, changeset, dimension_member, inventory_import, line_item_lever, market_snapshot, scenario_run, source, stored_object, tenant_invite, tenant_membership } from '../../src/schema';
import { withTenant } from '../../src/tenant';
import { createAppRoleDb } from '../../src/testing/app-db';
import { ANA, BOB, SCN, TENANT_A, TENANT_B, seedMinimal, twinB } from '../../src/testing/minimal-seed';
import { createOwnedDatabase } from '../../src/testing/owner-db';
import type { OwnedDatabase } from '../../src/testing/owner-db';
import type { Query } from './catalog';

const lid = (n: number): string => `00000000-0000-4000-8000-${(0xf000 + n).toString(16).padStart(12, '0')}`;

/** Editor of tenant A only: the user of the pre-tenant (withUser) reads, who must not see tenant B. */
export const DORA = lid(0xe5);
/** A changeset idempotency key used by both tenants. */
export const CLIENT_REQUEST = 'rq-leak';
export const GC_A = SCN.grandchild!;
export const GC_B = twinB(GC_A);

/** Ids of the rows this seed adds, per tenant. */
export const IDS = {
  A: {
    source: lid(0x01), market: lid(0x02), exportJob: lid(0x03), importJob: lid(0x04), solverRun: lid(0x05),
    aiJob: lid(0x06), changeset: lid(0x07), invite: lid(0x08), scenarioRun: lid(0x09), ask: lid(0x0a), askDora: lid(0x0b), inventory: lid(0x0c),
  },
  B: {
    source: lid(0x81), market: lid(0x82), exportJob: lid(0x83), importJob: lid(0x84), solverRun: lid(0x85),
    aiJob: lid(0x86), changeset: lid(0x87), invite: lid(0x88), scenarioRun: lid(0x89), ask: lid(0x8a), inventory: lid(0x8c),
  },
} as const;

/**
 * Raw tokens of the seeded invites (TEN-02); only their sha256 is stored. A's invites DORA (already its
 * editor), B's invites an address of B's that is nobody in the leak database.
 */
export const INVITE_TOKENS = { A: 'leak-invite-token-of-tenant-a-0001', B: 'leak-invite-token-of-tenant-b-0001' } as const;
export const INVITE_EMAILS = { A: 'dora@example.test', B: 'tenant-b-invitee@example.test' } as const;

/**
 * BMK-02: two global market benchmarks (owner-loaded, as the seed loader does) and one override of the first per tenant,
 * a `bmk_override` member; B's value is a number tenant A never holds.
 */
export const BENCHMARKS = [
  { id: 'leak-bmk-compute', category: 'compute_cloud', name: 'Leak compute benchmark', value: 0.25, unit: 'USD/hour', region: 'us-east-1', source: { title: 'Leak source', url: 'https://example.test/compute' }, asOf: '2026-12-01', confidence: 'H' },
  { id: 'leak-bmk-labor', category: 'labor_contingent', name: 'Leak labor benchmark', value: 61.5, unit: 'USD/hour', region: 'US', source: { title: 'Leak source', url: 'https://example.test/labor' }, asOf: '2026-12-01', confidence: 'M' },
] as const;
export const BENCHMARK_OVERRIDES = { A: 0.375, B: 7654.321 } as const;

/** stored_object rows per tenant: one live, one expired (purgeExpired). */
export const OBJECTS = {
  A: { live: { bucket: 'exports', key: 'a/report.xlsx' }, expired: { bucket: 'ai', key: 'a/old.json' } },
  B: { live: { bucket: 'exports', key: 'tenant-b-only/report.xlsx' }, expired: { bucket: 'ai', key: 'tenant-b-only/old.json' } },
} as const;

async function seedTenant(owner: Db, t: 'A' | 'B'): Promise<void> {
  const b = t === 'B';
  const tenantId = b ? TENANT_B : TENANT_A;
  const user = b ? BOB : ANA;
  const ids = IDS[t];
  const gc = b ? GC_B : GC_A;
  const tag = (s: string): string => (b ? `tenant-b ${s}` : `a ${s}`);
  await withTenant(owner, tenantId, user, async (tx) => {
    if (b) await tx.insert(line_item_lever).values({ tenant_id: TENANT_B, line_key: 'it_001', lever_code: 'L05', mapping_source: 'user' });
    else await tx.insert(tenant_membership).values({ tenant_id: TENANT_A, user_id: DORA, role: 'editor' });
    await tx.insert(source).values({ tenant_id: tenantId, id: ids.source, code: tag('source code'), kind: b ? 'filing' : 'user', title: tag('source'), url: null, as_of: null });
    await tx.insert(market_snapshot).values({
      tenant_id: tenantId, id: ids.market, as_of: b ? '2026-10-15' : '2026-10-14', payload: { feed: tag('feed') }, source_id: ids.source, applied_changeset_id: null,
    });
    await tx.insert(dimension_member).values({
      tenant_id: tenantId, dim_key: 'bmk_override', member_key: BENCHMARKS[0].id, label: BENCHMARKS[0].name,
      attrs: { value: BENCHMARK_OVERRIDES[t], by: user, at: b ? '2026-12-02T08:00:00.000Z' : '2026-12-01T08:00:00.000Z' }, sort: 0, active: true,
    });
    // SQW-01 / LIX-01: the tenant's own savings-quality share and overlap dial (data-only dimensions); B's numbers are never A's
    await tx.insert(dimension_member).values([
      { tenant_id: tenantId, dim_key: 'lever_quality', member_key: 'L03', label: 'L03', attrs: { hard: b ? 0.4187 : 0.3719 }, sort: 0, active: true },
      { tenant_id: tenantId, dim_key: 'lever_overlap', member_key: 'L03,L06', label: 'L03 × L06', attrs: { factor: b ? 0.6183 : 0.2917 }, sort: 0, active: true },
      // CAP-01: the tenant's own capacity calendar and lever demand (data-only dimensions); B's FTE and demand are never A's
      { tenant_id: tenantId, dim_key: 'capacity_role', member_key: 'architects', label: 'Architects', attrs: { label: 'Architects', fte: new Array<number>(12).fill(b ? 7.4173 : 2.5) }, sort: 0, active: true },
      { tenant_id: tenantId, dim_key: 'lever_demand', member_key: 'L03', label: 'L03', attrs: { profile: { architects: { total: b ? 13.7291 : 4, months: 3, lag: 0 } } }, sort: 0, active: true },
    ]);
    await tx.insert(changeset).values({
      tenant_id: tenantId, id: ids.changeset, origin: 'api', scenario_id: null, base_scenario_version: 0, status: 'applied',
      summary: { client_request_id: CLIENT_REQUEST, by: tag('request') }, created_by: user, created_at: new Date(b ? '2026-11-05T08:00:00Z' : '2026-11-04T08:00:00Z'), reverts_id: null,
    });
    await createExportJob(tx, {
      id: ids.exportJob, template_version: tag('template'), scenario_ids: [gc], snapshot: { cells: tag('snapshot') },
      file_uri: tag('export.xlsx'), checksum: tag('checksum'), created_by: user,
    });
    await createImportJob(tx, { id: ids.importJob, export_job_id: ids.exportJob, file_uri: tag('import.xlsx'), report: { delta: tag('report') } });
    await createSolverRun(tx, { id: ids.solverRun, kind: 'goal_seek', scenario_id: gc, spec: { goal: tag('goal') } });
    await createAiReconfigJob(tx, { id: ids.aiJob, prompt: tag('prompt'), plan: { members: tag('plan') }, status: tag('status') });
    await tx.insert(audit_log).values({
      tenant_id: tenantId, actor: user, action: tag('action'), entity: 'scenario', entity_key: gc, before: { label: tag('before') }, after: { label: tag('after') },
      at: new Date('2026-11-06T09:00:00Z'),
    });
    await tx.insert(scenario_run).values({
      tenant_id: tenantId, id: ids.scenarioRun, scenario_id: gc, scenario_version: 0, input_hash: tag('hash'), kind: 'save', created_by: user,
      created_at: new Date(b ? '2026-11-08T08:00:00Z' : '2026-11-07T08:00:00Z'), note: tag('run note'),
      headline: { 'res.net[]': b ? 7.5 : 1.5 }, changed_summary: { count: 0, top: [] }, inputs: {},
    });
    // ASK-01: the user's own ask; tenant A also holds one of DORA's, so a second user of the same tenant can be checked
    await tx.insert(ask_job).values({
      tenant_id: tenantId, id: ids.ask, scenario_id: gc, scenario_version: 0, created_by: user, question: tag('question'),
      status: 'ready', intent: 'what_if', result: { answer: tag('answer') }, usage: {}, created_at: new Date(b ? '2026-11-09T08:00:00Z' : '2026-11-08T08:00:00Z'),
    });
    if (!b)
      await tx.insert(ask_job).values({
        tenant_id: tenantId, id: IDS.A.askDora, scenario_id: gc, scenario_version: 0, created_by: DORA, question: 'dora asks privately',
        status: 'ready', intent: 'what_if', result: { answer: 'dora only' }, usage: {}, created_at: new Date('2026-11-09T09:00:00Z'),
      });
    // INV-01: the shared inventory (data-only dimension rows) and one saved import; B's sites and files are never A's
    await tx.insert(dimension_member).values({
      tenant_id: tenantId, dim_key: 'inv_site', member_key: 'S1', label: tag('site'),
      attrs: { label: tag('site'), kind: 'hq', region: 'na', users: b ? 9137 : 120 }, sort: 0, active: true,
    });
    await tx.insert(inventory_import).values({
      tenant_id: tenantId, id: ids.inventory, created_by: user, kind: 'site', file_name: tag('sites.csv'), object_key: `inventory/${ids.inventory}/sites.csv`,
      status: 'ready', mapping: {}, preview: { kept: b ? 77 : 7 }, created_at: new Date(b ? '2026-11-10T08:00:00Z' : '2026-11-09T08:00:00Z'),
    });
    await tx.insert(tenant_invite).values({
      tenant_id: tenantId, id: ids.invite, email: INVITE_EMAILS[t], role: b ? 'editor' : 'viewer',
      token_hash: createHash('sha256').update(INVITE_TOKENS[t], 'utf8').digest('hex'), invited_by: user,
      created_at: new Date(b ? '2026-11-07T08:00:00Z' : '2026-11-06T08:00:00Z'), expires_at: new Date('2099-01-01T00:00:00Z'),
    });
    const objects = OBJECTS[t];
    for (const [o, expires] of [[objects.live, null], [objects.expired, new Date('2026-01-01T00:00:00Z')]] as const) {
      const bytes = Buffer.from(tag(`bytes of ${o.key}`));
      await tx.insert(stored_object).values({
        tenant_id: tenantId, bucket: o.bucket, key: o.key, content_type: 'text/plain', bytes, sha256: sha256Hex(bytes), size: bytes.byteLength, expires_at: expires,
      });
    }
  });
}

/** Rows of A and B in the tenant tables the minimal seed leaves empty for either tenant, and DORA. */
export async function seedLeak(owner: Db): Promise<void> {
  await owner.insert(app_user).values({ id: DORA, email: 'dora@example.test', name: 'Dora' });
  await loadMarketBenchmarks(owner, BENCHMARKS);
  await seedTenant(owner, 'A');
  await seedTenant(owner, 'B');
}

export interface LeakDb {
  owned: OwnedDatabase;
  /** The owner role (migrations, seed). */
  owner: DbHandle;
  /** glidepath_app, the runtime role: RLS applies. */
  app: DbHandle;
  /** Superuser on the test database: bypasses RLS, for snapshots of what is really stored. */
  admin: pg.Client;
  adminQuery: Query;
  close(): Promise<void>;
}

export async function openLeakDb(): Promise<LeakDb> {
  const adminUrl = await getTestDatabaseUrl();
  const owned = await createOwnedDatabase(adminUrl);
  const handles: { close(): Promise<void> }[] = [];
  const close = async (): Promise<void> => {
    for (const h of handles.reverse()) await h.close();
    await owned.drop();
  };
  try {
    await migrate(owned.url);
    const owner = createDb(owned.url);
    handles.push(owner);
    await seedMinimal(owner.db);
    await seedLeak(owner.db);
    const app = createAppRoleDb(adminUrl, owned.database);
    handles.push(app);
    const u = new URL(adminUrl);
    u.pathname = `/${owned.database}`;
    const admin = new pg.Client(clientConfig(u.toString()));
    await admin.connect();
    handles.push({ close: () => admin.end() });
    const adminQuery: Query = (text, values) => admin.query(text, values);
    return { owned, owner, app, admin, adminQuery, close };
  } catch (e) {
    await close();
    throw e;
  }
}
