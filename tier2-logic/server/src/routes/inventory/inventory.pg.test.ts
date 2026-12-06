import { InventoryApplyResponse, InventoryImport, InventoryTemplate, InventoryView, UserId, inventoryRoutes } from '@glidepath/api-contract';
import { createInventoryImport, getInventoryImport, sql, updateInventoryImport, withTenant } from '@glidepath/data-access';
import type { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app';
import type { AppEnv } from '../../app/tenant';
import { captureLogger } from '../../app/testing/fixtures';
import { specBundleFromDir } from '../read/spec-source';
import { AA_ID, ANA, BOB, asUser, startAaDatabase } from '../read/testing/aa-db';
import type { AaDatabase } from '../read/testing/aa-db';

/**
 * INV-01 routes on the seeded AA tenant (pg-local, app role, RLS on). The worker is not started: a test plays its part by
 * writing the preview and the checked members a finished `excel.inventory` job leaves (the worker's own pg test covers
 * that side). ANA owns aa; EDI is a second editor, VIC a viewer; BOB belongs to zz only.
 */
const EDI = '00000000-0000-4000-8000-0000000000e7';
const VIC = '00000000-0000-4000-8000-0000000000e8';

let env: AaDatabase;
let app: Hono<AppEnv>;
const enqueued: { queue: string; payload: Record<string, unknown> }[] = [];
const files = new Map<string, Uint8Array>();

const json = (h: Record<string, string>) => ({ ...h, 'content-type': 'application/json' });
const P = (route: keyof typeof inventoryRoutes, tenant = 'aa', id = ':id', kind = 'site') =>
  inventoryRoutes[route].path.replace(':tenant', tenant).replace(':id', id).replace(':kind', kind);
const get = (path: string, who = ANA) => app.request(path, { headers: asUser(who).headers });
const post = (path: string, body: unknown, who = ANA) => app.request(path, { method: 'POST', headers: json(asUser(who).headers), body: JSON.stringify(body) });
const inAa = <T>(fn: Parameters<typeof withTenant<T>>[3], who: string = ANA) => withTenant(env.app.db, AA_ID, who, fn);
const b64 = (s: string): string => Buffer.from(s).toString('base64');
const SITES = 'Site ID,Site name,Type,Region,Users\nA1,Main,hq,na,1200\n';

beforeAll(async () => {
  env = await startAaDatabase();
  await env.database.withClient(async (c) => {
    await c.query(`insert into app_user (id, email, name) values ($1, 'edi@example.test', 'Edi'), ($2, 'vic@example.test', 'Vic')`, [EDI, VIC]);
    await c.query('begin');
    await c.query(`select set_config('app.tenant_id', $1, true)`, [AA_ID]);
    await c.query(`insert into tenant_membership (tenant_id, user_id, role) values ($1, $2, 'editor'), ($1, $3, 'viewer')`, [AA_ID, EDI, VIC]);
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
    inventory: {
      objects: () =>
        ({
          put: (_b: string, key: string, body: Uint8Array) => {
            files.set(key, body);
            return Promise.resolve({});
          },
          get: (_b: string, key: string) => Promise.resolve(files.has(key) ? { meta: {}, bytes: files.get(key)! } : null),
          delete: (_b: string, key: string) => Promise.resolve(files.delete(key)),
        }) as never,
      enqueue: (queue, payload) => {
        enqueued.push({ queue, payload });
        return Promise.resolve('job-1');
      },
      maxUploadBytes: 4096,
    },
  });
}, 180_000);

afterAll(() => env?.close());

/** What the worker leaves: the preview, and the checked members next to the file. */
async function checked(id: string, members: { key: string; label: string; attrs: Record<string, unknown> }[], over: Record<string, unknown> = {}): Promise<void> {
  files.set(`inventory/${id}/members.json`, new TextEncoder().encode(JSON.stringify({ kind: 'site', members })));
  await inAa((tx) =>
    updateInventoryImport(tx, id, {
      status: 'ready',
      kind: 'site',
      preview: { stage: 'check', score: 1, headers: ['Site ID'], matched: [], missing: [], fields: [], rows: members.length, kept: members.length, members: members.length, rejected: [], rejectedCount: 0, totals: { sites: members.length }, replaces: 0, ...over } as never,
    }),
  );
}
const site = (key: string, users: number) => ({ key, label: key, attrs: { label: key, kind: 'hq', region: 'na', users } });

describe('GET inventory and the template', () => {
  it('lists the five kinds with their counts, and offers a csv template per kind', async () => {
    const v = InventoryView.parse(await (await get(P('inventoryView'))).json());
    expect(v.kinds.map((k) => k.kind)).toEqual(['site', 'asset', 'licence', 'usage', 'offer']);
    expect(v.kinds.every((k) => k.rows === 0 && k.at === null)).toBe(true);
    const t = InventoryTemplate.parse(await (await get(P('inventoryTemplate', 'aa', ':id', 'licence'))).json());
    expect(t.fileName).toBe('licence-template.csv');
    expect(t.csv.split('\n')[0]).toContain('Publisher');
    expect((await get(P('inventoryTemplate', 'aa', ':id', 'person'))).status).toBe(422);
  });
});

describe('POST inventory/imports', () => {
  it('stores the file, commits a queued row, then queues excel.inventory for it', async () => {
    enqueued.length = 0;
    const res = await post(P('inventoryImportCreate'), { name: 'sites.csv', contentBase64: b64(SITES) });
    expect(res.status).toBe(202);
    const out = InventoryImport.parse(await res.json());
    expect(out).toMatchObject({ status: 'queued', fileName: 'sites.csv', kind: null, preview: null });
    expect(enqueued).toEqual([{ queue: 'excel.inventory', payload: { tenantId: AA_ID, userId: ANA, importId: out.id } }]);
    expect(files.has(`inventory/${out.id}/sites.csv`)).toBe(true);
    expect((await inAa((tx) => getInventoryImport(tx, out.id)))?.object_key).toBe(`inventory/${out.id}/sites.csv`);
  });
  it('refuses a wrong type (415), a text file that is not csv (422), a file over the cap (413) and a viewer (403)', async () => {
    expect((await post(P('inventoryImportCreate'), { name: 'a.pdf', contentBase64: b64('x') })).status).toBe(415);
    expect((await post(P('inventoryImportCreate'), { name: 'a.xlsx', contentBase64: b64('not a zip') })).status).toBe(422);
    expect((await post(P('inventoryImportCreate'), { name: 'a.csv', contentBase64: b64('x'.repeat(5000)) })).status).toBe(413);
    expect((await post(P('inventoryImportCreate'), { name: 'a.csv', contentBase64: b64(SITES) }, VIC)).status).toBe(403);
  });
});

describe('an import through check, mapping, save and discard', () => {
  it('a second editor reads it; another tenant\'s user does not', async () => {
    const made = InventoryImport.parse(await (await post(P('inventoryImportCreate'), { name: 'sites.csv', contentBase64: b64(SITES) })).json());
    expect((await get(P('inventoryImportGet', 'aa', made.id), EDI)).status).toBe(200);
    expect((await get(P('inventoryImportGet', 'aa', made.id), BOB)).status).toBe(404);
    expect((await get(P('inventoryImportGet', 'aa', 'no-such-id'))).status).toBe(404);
  });
  it('mapping stores the person\'s choice, queues the check again, and a file with a missing field cannot be saved', async () => {
    const made = InventoryImport.parse(await (await post(P('inventoryImportCreate'), { name: 'm.csv', contentBase64: b64(SITES) })).json());
    await checked(made.id, [], { members: undefined, missing: ['region'] });
    await inAa((tx) => updateInventoryImport(tx, made.id, { preview: { stage: 'check', missing: ['region'], rows: 1 } }));
    expect((await post(P('inventoryImportApply', 'aa', made.id), { clientRequestId: 'inv-miss' })).status).toBe(422);
    enqueued.length = 0;
    const res = await post(P('inventoryImportMapping', 'aa', made.id), { kind: 'site', mapping: { region: 'Zone' } });
    expect(res.status).toBe(200);
    expect(InventoryImport.parse(await res.json())).toMatchObject({ status: 'queued', kind: 'site' });
    expect((await inAa((tx) => getInventoryImport(tx, made.id)))?.mapping).toEqual({ region: 'Zone' });
    expect(enqueued).toHaveLength(1);
  });
  it('save writes one changeset on tenant data, replaces the kind, and deletes the raw file and the members', async () => {
    const made = InventoryImport.parse(await (await post(P('inventoryImportCreate'), { name: 'save.csv', contentBase64: b64(SITES) })).json());
    await checked(made.id, [site('A1', 1200), site('A2', 40)]);
    const before = Number((await inAa((tx) => tx.execute<{ n: string }>(sql`select count(*)::text n from changeset`))).rows[0]!.n);
    const res = await post(P('inventoryImportApply', 'aa', made.id), { clientRequestId: 'inv-save-1' });
    expect(res.status, await res.clone().text()).toBe(200);
    const out = InventoryApplyResponse.parse(await res.json());
    expect(out).toMatchObject({ kind: 'site', rows: 2 });
    expect(Number((await inAa((tx) => tx.execute<{ n: string }>(sql`select count(*)::text n from changeset`))).rows[0]!.n)).toBe(before + 1);
    const cs = (await inAa((tx) => tx.execute<{ origin: string; scenario_id: string | null }>(sql`select origin, scenario_id::text from changeset where id = ${out.changesetId}::uuid`))).rows[0]!;
    expect(cs).toEqual({ origin: 'api', scenario_id: null });
    const members = (await inAa((tx) => tx.execute<{ member_key: string }>(sql`select member_key from dimension_member where dim_key = 'inv_site' and active order by 1`))).rows.map((r) => r.member_key);
    expect(members).toEqual(['A1', 'A2']);
    expect(files.has(`inventory/${made.id}/save.csv`)).toBe(false);
    expect(files.has(`inventory/${made.id}/members.json`)).toBe(false);
    const row = await inAa((tx) => getInventoryImport(tx, made.id));
    expect(row).toMatchObject({ status: 'applied', object_key: null, changeset_id: out.changesetId });
    // the view now counts them, and a second save of the same import is 422
    expect(InventoryView.parse(await (await get(P('inventoryView'))).json()).kinds[0]).toMatchObject({ kind: 'site', rows: 2, file: 'save.csv' });
    expect((await post(P('inventoryImportApply', 'aa', made.id), { clientRequestId: 'inv-save-1' })).status).toBe(422);
    // a later import replaces: A1 changes, A2 goes, A3 is new
    const next = InventoryImport.parse(await (await post(P('inventoryImportCreate'), { name: 'again.csv', contentBase64: b64(SITES) })).json());
    await checked(next.id, [site('A1', 5), site('A3', 7)], { replaces: 2 });
    expect((await post(P('inventoryImportApply', 'aa', next.id), { clientRequestId: 'inv-save-2' })).status).toBe(200);
    const after = (await inAa((tx) => tx.execute<{ member_key: string }>(sql`select member_key from dimension_member where dim_key = 'inv_site' and active order by 1`))).rows.map((r) => r.member_key);
    expect(after).toEqual(['A1', 'A3']);
  });
  it('discard deletes the file and the members and leaves the data alone; a discarded import cannot be saved', async () => {
    const made = InventoryImport.parse(await (await post(P('inventoryImportCreate'), { name: 'drop.csv', contentBase64: b64(SITES) })).json());
    await checked(made.id, [site('Z9', 1)]);
    const res = await post(P('inventoryImportDiscard', 'aa', made.id), {});
    expect(res.status).toBe(200);
    expect(InventoryImport.parse(await res.json()).status).toBe('discarded');
    expect(files.has(`inventory/${made.id}/drop.csv`)).toBe(false);
    expect(files.has(`inventory/${made.id}/members.json`)).toBe(false);
    expect((await post(P('inventoryImportApply', 'aa', made.id), { clientRequestId: 'inv-d' })).status).toBe(422);
    const keys = (await inAa((tx) => tx.execute<{ member_key: string }>(sql`select member_key from dimension_member where dim_key = 'inv_site' and active`))).rows.map((r) => r.member_key);
    expect(keys).not.toContain('Z9');
  });
  it('another tenant cannot save, discard or re-map an import of aa (404, nothing changes)', async () => {
    const made = await inAa((tx) => createInventoryImport(tx, { file_name: 'x.csv', object_key: 'inventory/x/x.csv' }));
    for (const path of [P('inventoryImportApply', 'aa', made.id), P('inventoryImportDiscard', 'aa', made.id), P('inventoryImportMapping', 'aa', made.id)]) {
      expect((await post(path, { clientRequestId: 'x', mapping: {} }, BOB)).status, path).toBe(404);
    }
    expect((await inAa((tx) => getInventoryImport(tx, made.id)))?.status).toBe('queued');
  });
});
