import { getTestDatabaseUrl } from '@glidepath/pg-local';
import type { ApplyOptions, InvMember, UserId } from '@glidepath/domain';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from './db';
import type { DbHandle } from './db';
import { countInventoryMembers, loadInventoryHashes, loadInventoryMembers, loadInventorySummary, replaceInventory } from './inventory';
import { createInventoryImport, getInventoryImport, listInventoryImports, updateInventoryImport } from './inventory-imports';
import { migrate } from './migrate';
import { withTenant } from './tenant';
import type { TenantTx } from './tenant';
import { createAppRoleDb } from './testing/app-db';
import { ANA, BOB, TENANT_A, TENANT_B, seedMinimal } from './testing/minimal-seed';
import { createOwnedDatabase } from './testing/owner-db';
import type { OwnedDatabase } from './testing/owner-db';
import { app_user, tenant_membership } from './schema';
import { listStudyChangeRows, listStudyChangesets } from './studies';

/** INV-01: the inventory importer's repositories on pg-local, as glidepath_app under RLS (minimal two-tenant seed). */

let owned: OwnedDatabase;
let owner: DbHandle;
let app: DbHandle;
const CARL = '00000000-0000-4000-8000-0000000000c1';
const bundle = { variables: [], nodes: [], dimensions: [] } as unknown as ApplyOptions['bundle'];

beforeAll(async () => {
  const adminUrl = await getTestDatabaseUrl();
  owned = await createOwnedDatabase(adminUrl);
  await migrate(owned.url);
  owner = createDb(owned.url);
  await seedMinimal(owner.db);
  await owner.db.insert(app_user).values({ id: CARL, email: 'carl@example.test', name: 'Carl' });
  await withTenant(owner.db, TENANT_A, ANA, (tx) => tx.insert(tenant_membership).values({ tenant_id: TENANT_A, user_id: CARL, role: 'editor' }));
  app = createAppRoleDb(adminUrl, owned.database);
}, 120_000);

afterAll(async () => {
  await app?.close();
  await owner?.close();
  await owned?.drop();
});

const asA = <T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> => withTenant(app.db, TENANT_A, ANA, fn);
const asCarl = <T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> => withTenant(app.db, TENANT_A, CARL, fn);
const asB = <T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> => withTenant(app.db, TENANT_B, BOB, fn);

const site = (key: string, users: number): InvMember => ({ key, label: key, attrs: { label: key, kind: 'office', region: 'eu', users } });
/** The minimal seed's thin baseline lines fail the input rules a structural write runs; switched off inside the test's own transaction. */
const quiet = (tx: TenantTx): Promise<unknown> => tx.execute(sql`update line_item set active = false`);

describe('inventory_import repository', () => {
  it('imports are tenant-wide: a second editor reads and changes the first one\'s, another tenant cannot', async () => {
    const made = await asA((tx) => createInventoryImport(tx, { file_name: 'sites.csv', object_key: 'inventory/x/sites.csv' }));
    expect(made).toMatchObject({ status: 'queued', kind: null, created_by: ANA, mapping: {}, preview: {}, error: null });
    const seen = await asCarl((tx) => getInventoryImport(tx, made.id));
    expect(seen?.id).toBe(made.id);
    const done = await asCarl((tx) => updateInventoryImport(tx, made.id, { status: 'ready', kind: 'site', preview: { kept: 3 }, mapping: { id: 'Site ID' } }));
    expect(done).toMatchObject({ status: 'ready', kind: 'site', preview: { kept: 3 }, mapping: { id: 'Site ID' } });
    expect(await asB((tx) => getInventoryImport(tx, made.id))).toBeNull();
    expect(await asB((tx) => updateInventoryImport(tx, made.id, { status: 'discarded' }))).toBeNull();
    expect((await asA((tx) => listInventoryImports(tx))).map((r) => r.id)).toContain(made.id);
    expect(await asB((tx) => listInventoryImports(tx))).toEqual([]);
  });
});

describe('replaceInventory', () => {
  it('writes one changeset, replaces on a second import, and the hash and summary follow', async () => {
    const first = await asA(async (tx) => {
      await quiet(tx);
      return replaceInventory(tx, { kind: 'site', members: [site('S1', 10), site('S2', 20)], fileName: 'sites.csv', actor: ANA as UserId, bundle });
    });
    expect(first.changesetId).not.toBeNull();
    expect(first.changes).toBe(2);
    const h1 = await asA((tx) => loadInventoryHashes(tx));
    const second = await asA(async (tx) => {
      await quiet(tx);
      return replaceInventory(tx, { kind: 'site', members: [site('S2', 25), site('S3', 5)], fileName: 'sites2.csv', actor: ANA as UserId, bundle });
    });
    expect(second.changes).toBe(3); // delete S1, set S2, insert S3
    const rows = await asA((tx) => loadInventoryMembers(tx, 'site'));
    expect(rows.map((r) => `${r.key}:${String(r.attrs.users)}`)).toEqual(['S2:25', 'S3:5']);
    expect(await asA((tx) => countInventoryMembers(tx, 'site'))).toBe(2);
    const h2 = await asA((tx) => loadInventoryHashes(tx));
    expect(h2.inv_site).not.toBe(h1.inv_site);
    expect(h2.inv_asset).toBe(h1.inv_asset);
    // tenant B sees nothing of it
    expect(await asB((tx) => loadInventoryMembers(tx, 'site'))).toEqual([]);
    const sum = await asA((tx) => loadInventorySummary(tx));
    expect(sum.find((s) => s.kind === 'site')?.rows).toBe(2);
    expect(sum.find((s) => s.kind === 'asset')).toMatchObject({ rows: 0, at: null, file: null });
    // an identical import writes nothing
    const same = await asA(async (tx) => {
      await quiet(tx);
      return replaceInventory(tx, { kind: 'site', members: [site('S2', 25), site('S3', 5)], fileName: 'sites2.csv', actor: ANA as UserId, bundle });
    });
    expect(same).toEqual({ changesetId: null, changes: 0 });
  });

  it('a row that fails its validator refuses the whole import (VR04)', async () => {
    await expect(
      asA(async (tx) => {
        await quiet(tx);
        return replaceInventory(tx, { kind: 'site', members: [{ key: 'BAD', label: 'x', attrs: { label: 'x', kind: 'office', region: 'eu' } }], fileName: 'x.csv', actor: ANA as UserId, bundle });
      }),
    ).rejects.toThrow();
  });

  it('applies 5,000 members in under 5 seconds', async () => {
    const members = Array.from({ length: 5000 }, (_, i) => ({ key: `B${i}`, label: `B${i}`, attrs: { label: `B${i}`, kind: 'office', region: 'eu', users: i } }));
    const t0 = performance.now();
    const r = await asA(async (tx) => {
      await quiet(tx);
      return replaceInventory(tx, { kind: 'site', members, fileName: 'big.csv', actor: ANA as UserId, bundle });
    });
    const ms = performance.now() - t0;
    expect(r.changes).toBe(5002); // 5,000 inserts and the two earlier sites deleted
    expect(ms).toBeLessThan(5000);
  }, 60_000);
});

describe('studies reads', () => {
  it('lists no study changeset on a scenario that has none', async () => {
    expect(await asA((tx) => listStudyChangesets(tx, '00000000-0000-4000-8000-000000000001'))).toEqual([]);
    expect(await asA((tx) => listStudyChangeRows(tx, '00000000-0000-4000-8000-000000000001', 'dev'))).toEqual([]);
    expect(await asA((tx) => listStudyChangeRows(tx, 'not-a-uuid', 'dev'))).toEqual([]);
  });
});
