import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createDb, createInventoryImport, getInventoryImport, sql, updateInventoryImport, withTenant } from '@glidepath/data-access';
import type { DbHandle, InventoryImportRecord, TenantTx } from '@glidepath/data-access';
import { start, stop } from '@glidepath/pg-local';
import type { PgLocalInstance } from '@glidepath/pg-local';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findTier3Data } from '../../seed/files';
import { seedIds } from '../../seed/ids';
import { runMigrate } from '../../seed/run';
import type { InventoryDeps } from './deps';
import { runInventoryImport } from './run';
import { membersKey } from './types';

/**
 * INV-01 on pg-local with the AA seed (roles glidepath_owner / glidepath_app, RLS applies): the job runs from `queued` to
 * `ready` with a preview, on an in-memory object store. Only aggregates are written next to the file, and nothing reaches
 * the tenant's data (the save is the server's).
 */

const tier3Data = findTier3Data();
const tenantId = seedIds.tenant('aa');
const userId = seedIds.seedActor();

let instance: PgLocalInstance;
let stateFile: string;
let app: DbHandle;

const asRole = (url: string, role: string): string => {
  const u = new URL(url);
  u.username = role;
  return u.toString();
};
const inTenant = <T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> => withTenant(app.db, tenantId, userId, fn);

beforeAll(async () => {
  stateFile = join(tmpdir(), `gp-inv01-${process.pid}.json`);
  instance = await start({ stateFile, init: resolve(tier3Data, 'postgres/init') });
  await runMigrate({ databaseUrl: asRole(instance.url, 'glidepath_owner'), seed: 'aa', tier3Data });
  app = createDb(asRole(instance.url, 'glidepath_app'));
}, 300_000);

afterAll(async () => {
  await app?.close();
  if (instance) stop({ instance, stateFile });
});

const files = new Map<string, Uint8Array>();
const deps: InventoryDeps = {
  objects: () =>
    ({
      get: (_b: string, key: string) => Promise.resolve(files.has(key) ? { meta: {}, bytes: files.get(key)! } : null),
      put: (_b: string, key: string, body: Uint8Array) => {
        files.set(key, body);
        return Promise.resolve({});
      },
      delete: (_b: string, key: string) => Promise.resolve(files.delete(key)),
    }) as never,
  now: () => new Date('2026-12-01T00:00:00Z'),
  log: () => undefined,
};

const ctxFor = (importId: string) => ({ tenantId, userId, payload: { tenantId, userId, importId }, withTenant: inTenant });
const drop = async (name: string, text: string): Promise<InventoryImportRecord> => {
  const id = crypto.randomUUID();
  const key = `inventory/${id}/${name}`;
  files.set(key, new TextEncoder().encode(text));
  return inTenant((tx) => createInventoryImport(tx, { id, file_name: name, object_key: key }));
};
const reread = (id: string): Promise<InventoryImportRecord> => inTenant(async (tx) => (await getInventoryImport(tx, id))!);

describe('excel.inventory', () => {
  it('queued to ready: recognises sites, matches the columns and previews what it would keep', async () => {
    const row = await drop('sites.csv', 'Site ID,Site name,Type,Region,Users\nA1,Main,HQ,na,1200\nA2,Depot,warehouse,eu,40\nA3,Odd,spaceport,eu,1\n');
    const out = await runInventoryImport(ctxFor(row.id), deps);
    expect(out).toEqual({ importId: row.id, status: 'ready' });
    const done = await reread(row.id);
    expect(done).toMatchObject({ status: 'ready', kind: 'site' });
    expect(done.preview).toMatchObject({ stage: 'check', score: 1, missing: [], rows: 3, kept: 2, members: 2, rejectedCount: 1, replaces: 0, totals: { sites: 2, users: 1240 } });
    expect((done.preview.rejected as { row: number; reason: string }[])[0]).toEqual({ row: 4, reason: 'Type "spaceport" is not a known site type' });
    // the aggregates wait for the save, and hold no raw row
    const members = JSON.parse(new TextDecoder().decode(files.get(membersKey(row.id))!)) as { kind: string; members: { key: string }[] };
    expect(members.kind).toBe('site');
    expect(members.members.map((m) => m.key)).toEqual(['A1', 'A2']);
  });

  it('usage: the file is aggregated to counts and no user id is stored anywhere', async () => {
    const row = await drop('usage.csv', 'Publisher,Product,Assigned edition,User,Last active\nP,Suite,S3,alice@example.test,2026-11-20\nP,Suite,S3,bob@example.test,2026-02-01\n');
    await runInventoryImport(ctxFor(row.id), deps);
    const done = await reread(row.id);
    expect(done.kind).toBe('usage');
    expect(done.preview).toMatchObject({ members: 1, totals: { people: 2, active: 1, inactive: 1 } });
    const everything = JSON.stringify(done) + new TextDecoder().decode(files.get(membersKey(row.id))!);
    expect(everything).not.toContain('alice');
    expect(everything).not.toContain('bob');
  });

  it('a missing required field is reported, and choosing a column re-checks the file', async () => {
    const row = await drop('s.csv', 'Site ID,Site name,Type,Zone,Users\nA1,Main,hq,na,5\n');
    await runInventoryImport(ctxFor(row.id), deps);
    let r = await reread(row.id);
    expect(r.status).toBe('ready');
    expect(r.preview).toMatchObject({ missing: ['region'] });
    expect(r.preview.members).toBeUndefined();
    await inTenant((tx) => updateInventoryImport(tx, row.id, { mapping: { region: 'Zone' } }));
    await runInventoryImport(ctxFor(row.id), deps);
    r = await reread(row.id);
    expect(r.preview).toMatchObject({ missing: [], members: 1, kept: 1 });
  });

  it('a file that looks like nothing has no kind and nothing is aggregated', async () => {
    const row = await drop('x.csv', 'foo,bar\n1,2\n');
    await runInventoryImport(ctxFor(row.id), deps);
    const r = await reread(row.id);
    expect(r).toMatchObject({ status: 'ready', kind: null });
    expect(files.has(membersKey(row.id))).toBe(false);
  });

  it('an unreadable file fails with a title and detail', async () => {
    const row = await drop('bad.xlsx', 'not a workbook');
    expect(await runInventoryImport(ctxFor(row.id), deps)).toMatchObject({ status: 'failed' });
    const r = await reread(row.id);
    expect(r.status).toBe('failed');
    expect(r.error).toMatchObject({ title: expect.any(String), detail: expect.any(String) });
  });

  it('a preset kind skips detection', async () => {
    const row = await drop('assets.csv', 'Class,Year,Cost\nlaptop,2024,1000\nlaptop,2024,1000\n');
    await inTenant((tx) => updateInventoryImport(tx, row.id, { kind: 'asset' }));
    await runInventoryImport(ctxFor(row.id), deps);
    expect((await reread(row.id)).preview).toMatchObject({ members: 1, totals: { devices: 2 } });
  });

  it('writes nothing to the tenant: no inventory member exists after a check', async () => {
    const n = (await inTenant((tx) => tx.execute<{ n: number }>(sql`select count(*)::int as n from dimension_member where dim_key like 'inv_%'`))).rows[0]!.n;
    expect(Number(n)).toBe(0);
  });
});
