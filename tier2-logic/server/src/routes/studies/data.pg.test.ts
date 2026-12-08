import {
  StudiesView,
  StudyDataLines,
  StudyDataView,
  StudyImport,
  StudyImportApplyResponse,
  StudyWorkbook,
  UserId,
  studiesRoutes,
} from '@glidepath/api-contract';
import type { StudyDataSource, StudyId } from '@glidepath/api-contract';
import { loadInventoryMembers, replaceInventory, sql, withTenant } from '@glidepath/data-access';
import type { InventoryKind, UserId as DomainUserId } from '@glidepath/domain';
import type { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runInventoryImport } from '../../../../worker/src/jobs/inventory/run';
import { loadBook } from '../../../test/leak/book';
import type { Book } from '../../../test/leak/book';
import { createApp } from '../../app/app';
import type { AppEnv } from '../../app/tenant';
import { captureLogger } from '../../app/testing/fixtures';
import { specBundleFromDir } from '../read/spec-source';
import { AA_ID, ANA, BOB, asUser, presetId, startAaDatabase } from '../read/testing/aa-db';
import type { AaDatabase } from '../read/testing/aa-db';

/**
 * UAT-09 data routes on the seeded AA tenant (app role, RLS on). The upload goes through the worker's real `excel.inventory`
 * job (`runInventoryImport`), on the same in-memory object store as the routes: download, edit, upload, delta, apply.
 */

let env: AaDatabase;
let app: Hono<AppEnv>;
const files = new Map<string, Uint8Array>();
const C = presetId('C');
const objects = () =>
  ({
    put: (_b: string, key: string, body: Uint8Array) => {
      files.set(key, body);
      return Promise.resolve({});
    },
    get: (_b: string, key: string) => Promise.resolve(files.has(key) ? { meta: {}, bytes: files.get(key)! } : null),
    delete: (_b: string, key: string) => Promise.resolve(files.delete(key)),
  }) as never;

const inAa = <T>(fn: Parameters<typeof withTenant<T>>[3]) => withTenant(env.app.db, AA_ID, ANA, fn);
const json = (h: Record<string, string>) => ({ ...h, 'content-type': 'application/json' });
const get = (path: string, who = ANA) => app.request(path, { headers: asUser(who).headers });
const post = (path: string, body: unknown, who = ANA) => app.request(path, { method: 'POST', headers: json(asUser(who).headers), body: JSON.stringify(body) });
const P = (route: keyof typeof studiesRoutes, study: StudyId, id = ':id') => studiesRoutes[route].path.replace(':tenant', 'aa').replace(':study', study).replace(':id', id);

beforeAll(async () => {
  env = await startAaDatabase();
  const { logger } = captureLogger();
  app = createApp({
    logger,
    db: env.app,
    authenticate: (c: { req: { header(n: string): string | undefined } }) => {
      const u = c.req.header('x-test-user');
      return u ? UserId.parse(u) : null;
    },
    membership: env.membership,
    specBundle: specBundleFromDir(),
    inventory: { objects, enqueue: () => Promise.resolve('job-1') },
  });
}, 180_000);

afterAll(() => env?.close());

async function ok<T>(res: Response, status = 200): Promise<T> {
  expect(res.status, await res.clone().text()).toBe(status);
  return (await res.json()) as T;
}
const view = async (study: StudyId, scenarioId = C): Promise<StudyDataView> => StudyDataView.parse(await ok(await get(`${P('studyDataView', study)}?scenarioId=${scenarioId}`)));
async function download(study: StudyId, scenarioId = C): Promise<{ file: StudyWorkbook; book: Book; bytes: Uint8Array }> {
  const file = StudyWorkbook.parse(await ok(await get(`${P('studyWorkbook', study)}?scenarioId=${scenarioId}`)));
  const bytes = new Uint8Array(Buffer.from(file.contentBase64, 'base64'));
  return { file, bytes, book: await loadBook(bytes) };
}

/** The row of the Data sheet under the header `label`, changed by `edit`; the edited file's bytes. */
async function edited(book: Book, sheet: string, label: string, row: number, edit: (v: unknown) => unknown): Promise<Uint8Array> {
  const ws = book.getWorksheet(sheet)!;
  const col = Array.from({ length: ws.columnCount }, (_, i) => i + 1).find((i) => ws.getCell(1, i).value === label)!;
  ws.getCell(row, col).value = edit(ws.getCell(row, col).value);
  return new Uint8Array(await book.xlsx.writeBuffer());
}

async function upload(study: StudyId, name: string, bytes: Uint8Array, scenarioId = C): Promise<StudyImport> {
  return StudyImport.parse(await ok(await post(P('studyImportCreate', study), { scenarioId, name, contentBase64: Buffer.from(bytes).toString('base64') }), 202));
}
/** What the worker does with the queued import. */
const work = (importId: string) =>
  runInventoryImport(
    { tenantId: AA_ID, userId: ANA, payload: { tenantId: AA_ID, userId: ANA, importId }, withTenant: (fn) => inAa(fn) },
    { objects, now: () => new Date(), log: () => undefined },
  );
const importOf = async (study: StudyId, id: string, scenarioId = C): Promise<StudyImport> => StudyImport.parse(await ok(await get(`${P('studyImportGet', study, id)}?scenarioId=${scenarioId}`)));
const clear = (kind: InventoryKind) =>
  inAa(async (tx) => {
    const { specBundle, semver } = { specBundle: specBundleFromDir(), semver: (await tx.execute<{ s: string }>(sql`select mv.semver s from tenant t join model_version mv on mv.id = t.model_version_id where t.id = ${AA_ID}::uuid`)).rows[0]!.s };
    await replaceInventory(tx, { kind, members: [], fileName: 'clear', actor: ANA as string as DomainUserId, bundle: (await specBundle(semver))! });
  });
const unitsOf = (v: { tiles: { id: string; before: number; after: number }[] }, id: string) => v.tiles.find((t) => t.id === id)!;

describe('GET studies/:study/data/view', () => {
  it('shows each study on the labelled sample (Footprint: the model), tied to the model, for this tenant only', async () => {
    const want: Record<StudyId, StudyDataSource> = { tel: 'sample', dev: 'sample', lic: 'sample', slb: 'sample', loc: 'model' };
    for (const study of ['tel', 'dev', 'lic', 'slb', 'loc'] as const) {
      const v = await view(study);
      expect(v.source, study).toBe(want[study]);
      expect(v.groups.length, study).toBeGreaterThan(0);
      expect(v.reconcile.internal.ok, study).toBe(true);
      if (study === 'dev' || study === 'tel') expect(Math.abs(v.reconcile.remainder!), study).toBeLessThan(1e-6);
    }
    expect((await get(`${P('studyDataView', 'dev')}?scenarioId=${C}`, BOB)).status).toBe(404);
    expect((await get(`${P('studyDataView', 'dev')}?scenarioId=00000000-0000-4000-8000-000000000001`)).status).toBe(404);
    const home = StudiesView.parse(await ok(await get(`/api/t/aa/studies?scenarioId=${C}`)));
    expect(home.tiles.map((t) => [t.study, t.source, t.participation?.state])).toEqual([
      ['tel', 'sample', 'off'],
      ['dev', 'sample', 'off'],
      ['lic', 'sample', 'off'],
      ['slb', 'sample', 'off'],
      ['loc', 'model', 'off'],
    ]);
  });
});

describe('adopting a downloaded sample through the real import job', () => {
  const cases = [
    { study: 'tel', kind: 'site', column: 'Users', add: 25, tile: 'users' },
    { study: 'dev', kind: 'asset', column: 'Count', add: 100, tile: 'units' },
    { study: 'lic', kind: 'licence', column: 'Owned', add: 100, tile: 'owned' },
    { study: 'slb', kind: 'asset', column: 'Count', add: 100, tile: 'units' },
  ] as const;

  it.each(cases)('$study: unedited reads unchanged; one edited count is one change; apply makes it the tenant\'s data', async ({ study, kind, column, add, tile }) => {
    const sample = await view(study);
    const { file, bytes, book } = await download(study);
    expect(file.fileName).toMatch(new RegExp(`^aa-${study}-\\d{4}-\\d{2}-\\d{2}\\.xlsx$`));

    const same = await upload(study, file.fileName, bytes);
    expect(same.status).toBe('checking');
    expect((await importOf(study, same.id)).status).toBe('checking');
    await work(same.id);
    const unedited = await importOf(study, same.id);
    expect(unedited.status, JSON.stringify(unedited.error)).toBe('ready');
    const rounding = unedited.delta!;
    expect({ added: rounding.added, changed: rounding.changed, removed: rounding.removed }).toEqual({ added: 0, changed: 0, removed: 0 });
    expect(rounding.unchanged).toBeGreaterThan(0);
    expect(rounding.rejected.count).toBe(0);
    expect(StudyImport.parse(await ok(await post(P('studyImportDiscard', study, same.id), {}))).status).toBe('discarded');

    const next = await upload(study, file.fileName, await edited(book, 'Data', column, 2, (v) => Number(v) + add));
    await work(next.id);
    const checkedImport = await importOf(study, next.id);
    const delta = checkedImport.delta!;
    expect({ added: delta.added, changed: delta.changed, removed: delta.removed }).toEqual({ added: 0, changed: 1, removed: 0 });
    expect(delta.from).toBe('sample');
    expect(delta.lines.length).toBeGreaterThanOrEqual(1);
    expect(delta.alsoChanges).toEqual(study === 'dev' ? ['slb'] : study === 'slb' ? ['dev'] : []);
    // The tile moves by the edit, give or take the whole-unit rounding the unedited file already showed.
    const moved = unitsOf(delta, tile);
    const noise = unitsOf(rounding, tile);
    expect(moved.after - noise.after).toBeCloseTo(add, 6);
    if (study === 'tel') {
      // The network sample stands each site for a fractional number of sites; the file writes it a whole number of times.
      // That rounding is the only difference, the same share on sites and users.
      const sites = unitsOf(rounding, 'sites');
      const copies = rounding.unchanged / sample.members;
      expect(noise.after / noise.before).toBeCloseTo(sites.after / sites.before, 6);
      expect(Math.abs(sites.after / sites.before - 1)).toBeLessThanOrEqual(0.5 / (copies - 0.5));
    } else {
      expect(Math.abs(noise.after - noise.before) / noise.before).toBeLessThan(0.001);
    }

    const applied = StudyImportApplyResponse.parse(await ok(await post(P('studyImportApply', study, next.id), { scenarioId: C, clientRequestId: `adopt-${study}` })));
    expect(applied.scenarioId).toBe(C);
    expect((await inAa((tx) => loadInventoryMembers(tx, kind))).length).toBeGreaterThan(0);
    const now = await view(study);
    expect(now.source).toBe('tenant');
    expect(now.kinds.find((k) => k.kind === kind)!.at).not.toBeNull();
    expect(now.tiles.find((t) => t.id === tile)!.value).toBeCloseTo(moved.after, 6);
    expect(sample.source).toBe('sample');
    expect((await importOf(study, next.id)).status).toBe('applied');
    expect((await post(P('studyImportApply', study, next.id), { scenarioId: C, clientRequestId: `again-${study}` })).status).toBe(422);
    if (kind === 'asset') {
      // Worked-out book values stay blank in the next download too, so another edit still moves them.
      const again = (await download(study)).book.getWorksheet('Data')!;
      const col = Array.from({ length: again.columnCount }, (_, i) => i + 1).find((i) => again.getCell(1, i).value === 'Net book value')!;
      expect(col).toBeGreaterThan(0);
      expect(again.getCell(2, col).value ?? null).toBeNull();

      // A second round trip: the unedited file changes nothing; one edited count is one change and moves the book value.
      const second = await download(study);
      const idle = await upload(study, second.file.fileName, second.bytes);
      await work(idle.id);
      const none = (await importOf(study, idle.id)).delta!;
      expect({ added: none.added, changed: none.changed, removed: none.removed }).toEqual({ added: 0, changed: 0, removed: 0 });
      const more = await upload(study, second.file.fileName, await edited(second.book, 'Data', column, 2, (v) => Number(v) + add));
      await work(more.id);
      const one = (await importOf(study, more.id)).delta!;
      expect({ added: one.added, changed: one.changed, removed: one.removed }).toEqual({ added: 0, changed: 1, removed: 0 });
      const book = one.tiles.find((t) => t.id === 'nbv' || t.id === 'book')!;
      expect(book.after).toBeGreaterThan(book.before);
    }
    await clear(kind);
  });

  it('refuses another study\'s import, a file without the columns and a file with no readable row', async () => {
    const made = await upload('tel', 'short.csv', new TextEncoder().encode('Site ID,Site name\nS1,Main\n'));
    await work(made.id);
    const short = await importOf('tel', made.id);
    expect(short.status).toBe('failed');
    expect(short.missing.length).toBeGreaterThan(0);
    expect((await get(`${P('studyImportGet', 'dev', made.id)}?scenarioId=${C}`)).status).toBe(404);
    expect((await get(`${P('studyImportGet', 'loc', made.id)}?scenarioId=${C}`)).status).toBe(404);
    const bad = await upload('tel', 'bad.csv', new TextEncoder().encode('Site ID,Site name,Type,Region,Users\nA1,Main,spaceport,na,5\n'));
    await work(bad.id);
    expect((await importOf('tel', bad.id)).status).toBe('failed');
    expect((await post(P('studyImportApply', 'tel', bad.id), { scenarioId: C, clientRequestId: 'bad' })).status).toBe(422);
  });
});

describe('Footprint upload', () => {
  const hcUs = async (scenarioId: string) =>
    (await view('loc', scenarioId)).reconcile.model!.value;

  it('reads the two inputs, applies them into the caller\'s draft, and refuses out-of-range or unreadable heads', async () => {
    const { file, book } = await download('loc');
    const channels = book.getWorksheet('Channels')!;
    const rowOfCell = (id: string) => Array.from({ length: channels.rowCount }, (_, i) => i + 1).find((r) => channels.getCell(r, 3).value === id)!;
    const row = rowOfCell('hc.us');
    const before = Number(channels.getCell(row, 4).value);
    const total = await hcUs(C);

    const made = await upload('loc', file.fileName, await edited(book, 'Channels', 'Heads', row, () => before - 100));
    expect(made.status).toBe('ready');
    const checkedImport = await importOf('loc', made.id);
    expect(checkedImport.delta).toMatchObject({ from: 'model', changed: 1, unchanged: 1 });
    const res = StudyImportApplyResponse.parse(await ok(await post(P('studyImportApply', 'loc', made.id), { scenarioId: C, clientRequestId: 'heads-1' })));
    expect(res.forkedFrom).toBe(C);
    expect(res.scenarioId).not.toBe(C);
    expect(await hcUs(res.scenarioId)).toBeCloseTo(total - 100, 6);
    expect(await hcUs(C)).toBeCloseTo(total, 6);
    const note = (await inAa((tx) => tx.execute<{ note: string }>(sql`select messages->>'note' note from change where changeset_id = ${res.changesetIds[0]}::uuid and seq = 0`))).rows[0]!.note;
    expect(note).toBe(`study-data:loc ${file.fileName}`);
    expect((await importOf('loc', made.id)).status).toBe('applied');

    const high = await upload('loc', file.fileName, await edited(book, 'Channels', 'Heads', row, () => 99999));
    const refused = await post(P('studyImportApply', 'loc', high.id), { scenarioId: C, clientRequestId: 'heads-2' });
    expect(refused.status, await refused.clone().text()).toBe(422);

    const text = await upload('loc', file.fileName, await edited(book, 'Channels', 'Heads', row, () => 'many'));
    expect(text.status).toBe('failed');
    expect(text.error!.detail).toContain('hc.us');
    expect((await post(P('studyImportApply', 'loc', text.id), { scenarioId: C, clientRequestId: 'heads-3' })).status).toBe(422);

    expect(StudyImport.parse(await ok(await post(P('studyImportDiscard', 'loc', high.id), {}))).status).toBe('discarded');
    expect((await get(`${P('studyImportGet', 'loc', high.id)}?scenarioId=${C}`)).status).toBe(404);
  });
});

describe('UAT-11 typing over a figure', () => {
  const edit = (study: StudyId, body: Record<string, unknown>, who = ANA) => post(P('studyDataEdit', study), { scenarioId: C, clientRequestId: `edit-${study}-${JSON.stringify(body)}`.slice(0, 120), ...body }, who);
  const lines = async (study: StudyId, query = ''): Promise<StudyDataLines> => StudyDataLines.parse(await ok(await get(`${P('studyDataLines', study)}?scenarioId=${C}${query}`)));

  it('devices: units, unit cost, age and book value of a class are saved and the totals follow', async () => {
    await clear('asset');
    const before = await view('dev');
    expect(before.source).toBe('sample');
    const g = before.groups[0]!;
    expect(g.edit).toEqual(['units', 'unit', 'age', 'book']);
    await ok(await edit('dev', { group: g.id, column: 'units', value: 1234 }));
    let after = await view('dev');
    expect(after.source).toBe('tenant');
    expect(after.groups.find((x) => x.id === g.id)!.values.units).toBe(1234);
    await ok(await edit('dev', { group: g.id, column: 'unit', value: 2000 }));
    after = await view('dev');
    expect(after.groups.find((x) => x.id === g.id)!.values.unit).toBeCloseTo(2000, 6);
    await ok(await edit('dev', { group: g.id, line: g.lines[0]!.id, column: 'age', value: 4 }));
    after = await view('dev');
    expect(after.groups.find((x) => x.id === g.id)!.lines.find((l) => l.id === g.lines[0]!.id)!.values.age).toBeCloseTo(4, 6);
    await ok(await edit('dev', { group: g.id, column: 'book', value: 0.5 }));
    after = await view('dev');
    expect(after.groups.find((x) => x.id === g.id)!.values.book).toBeCloseTo(0.5, 6);
    expect(after.reconcile.internal.ok).toBe(true);
    expect((await edit('dev', { group: g.id, column: 'book', value: 0.5 })).status).toBe(422);
    expect((await edit('dev', { group: g.id, column: 'annual', value: 1 })).status).toBe(422);
    expect((await edit('dev', { group: g.id, column: 'units', value: 5 }, BOB)).status).toBe(404);
  });

  it('licences: hundreds of lines, searched and paged; owned, price and a publisher\'s cost are saved', async () => {
    await clear('licence');
    const sample = await view('lic');
    expect(Math.abs(sample.reconcile.remainder!) / sample.reconcile.model!.value).toBeLessThan(0.0005);
    const all = await lines('lic');
    expect(all.total).toBeGreaterThan(400);
    expect(all.pages).toBeGreaterThan(10);
    const found = await lines('lic', '&q=microsoft%20365');
    expect(found.matched).toBeGreaterThan(0);
    expect(found.matched).toBeLessThan(all.total);
    const line = found.lines[0]!;
    await ok(await edit('lic', { group: line.group, line: line.id, column: 'owned', value: 100 }));
    await ok(await edit('lic', { group: line.group, line: line.id, column: 'price', value: 500 }));
    const next = (await lines('lic', '&q=microsoft%20365')).lines.find((l) => l.id === line.id && l.group === line.group)!;
    expect([next.values.owned, next.values.price]).toEqual([100, 500]);
    expect(next.values.active).not.toBeNull();
    await ok(await edit('lic', { group: 'Oracle', column: 'annual', value: 3 }));
    expect((await view('lic')).groups.find((x) => x.id === 'Oracle')!.values.annual).toBeCloseTo(3, 6);
  });

  it('network and leaseback: a kind\'s bill and a family\'s units are saved', async () => {
    await clear('site');
    const tel = await view('tel');
    const kind = tel.groups[0]!;
    await ok(await edit('tel', { group: kind.id, column: 'bill', value: 2 }));
    const after = await view('tel');
    expect(after.groups.find((x) => x.id === kind.id)!.values.bill).toBeCloseTo(2, 6);
    expect(after.reconcile.itemised).toBeCloseTo(tel.reconcile.itemised - (kind.values.bill as number) + 2, 6);
    await ok(await edit('tel', { group: kind.id, column: 'sites', value: 7 }));
    expect((await view('tel')).groups.find((x) => x.id === kind.id)!.values.sites).toBeCloseTo(7, 6);

    await clear('asset');
    const slb = await view('slb');
    const family = slb.groups[0]!;
    await ok(await edit('slb', { group: family.id, column: 'units', value: 500 }));
    expect((await view('slb')).groups.find((x) => x.id === family.id)!.values.units).toBe(500);
  });

  it('footprint: today\'s heads write the model input into the caller\'s draft', async () => {
    const loc = await view('loc');
    const g = loc.groups.find((x) => x.edit?.includes('heads'))!;
    const to = Math.round(g.values.heads as number) - 50;
    const res = StudyImportApplyResponse.parse(await ok(await edit('loc', { group: g.id, column: 'heads', value: to })));
    expect(res.forkedFrom).toBe(C);
    expect((await view('loc', res.scenarioId)).groups.find((x) => x.id === g.id)!.values.heads).toBeCloseTo(to, 6);
  });
});
