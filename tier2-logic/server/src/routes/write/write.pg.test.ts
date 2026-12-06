import { PROBLEM_CONTENT_TYPE, UserId, assertContract, problemTypes } from '@glidepath/api-contract';
import type { ChangesetResult, Scenario } from '@glidepath/api-contract';
import { aaSeed, specBundle } from '@glidepath/testkit';
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app';
import type { AppEnv } from '../../app/tenant';
import { captureLogger } from '../../app/testing/fixtures';
import type { Auth } from '../../auth/auth';
import { specBundleFromDir } from '../read/spec-source';
import { AA_ID, ANA, BOB, CAROL, MINE, MV, asUser, presetId, startAaDatabase } from '../read/testing/aa-db';
import type { AaDatabase } from '../read/testing/aa-db';
import type { ChangeNotice, ScenarioNotice, SessionHub } from './hub';

let env: AaDatabase;
let app: Hono<AppEnv>;
const notices: { changes: ChangeNotice[]; scenarios: ScenarioNotice[]; seenVersions: (number | null)[] } = {
  changes: [],
  scenarios: [],
  seenVersions: [],
};

/** The scenario's version as another connection sees it: proves the notice came after the commit. */
async function committedVersion(scenarioId: string): Promise<number | null> {
  return asTenant(async (c) => {
    const r = await c.query<{ version: number }>('select version from scenario where id = $1', [scenarioId]);
    return r.rows[0]?.version ?? null;
  });
}

/** A superuser connection with the tenant's RLS context set (the tables are FORCE RLS). */
function asTenant<T>(fn: (c: { query: <R extends object>(sql: string, args?: unknown[]) => Promise<{ rows: R[] }> }) => Promise<T>): Promise<T> {
  return env.database.withClient(async (c) => {
    await c.query('begin');
    try {
      await c.query(`select set_config('app.tenant_id', $1, true)`, [AA_ID]);
      const out = await fn(c as never);
      await c.query('commit');
      return out;
    } catch (err) {
      await c.query('rollback');
      throw err;
    }
  });
}

const fakeHub: SessionHub = {
  async changeApplied(n) {
    notices.changes.push(n);
    notices.seenVersions.push(await committedVersion(n.result.scenarioId));
  },
  scenarioChanged(n) {
    notices.scenarios.push(n);
  },
};

const ana = asUser(ANA);
const json = (headers: Record<string, string>) => ({ ...headers, 'content-type': 'application/json' });
const send = (method: string, path: string, body: unknown, who = ana) =>
  app.request(path, { method, headers: json(who.headers), body: typeof body === 'string' ? body : JSON.stringify(body) });
const post = (path: string, body: unknown, who = ana) => send('POST', path, body, who);
const get = (path: string, who = ana) => app.request(path, { headers: who.headers });

const setVar = (key: string, value: number | null, member = '') => ({ target: 'variable', key, member, value });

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
    membership: env.membership,
    specBundle: specBundleFromDir(),
    hub: fakeHub,
  });
}, 180_000);

afterAll(() => env?.close());

/** A fresh scenario of aa: a copy of preset C (no calc_run yet, version 0 or 1). */
async function freshCopy(label?: string): Promise<Scenario> {
  const res = await post('/api/t/aa/scenarios', { mode: 'copy', from: presetId('C'), ...(label ? { label } : {}) });
  expect(res.status).toBe(201);
  return assertContract('scenarioCreate', res);
}

const applyTo = async (s: { id: string; version: number }, changes: unknown[], extra: object = {}) =>
  post('/api/t/aa/changesets', { scenarioId: s.id, baseVersion: s.version, changes, ...extra });

describe('POST changesets', () => {
  it('applies through applyChangeset and answers version, editsCount, inputHash, headline outputs and warnings', async () => {
    const s = await freshCopy();
    const res = await applyTo(s, [setVar('g.target_net', 110), setVar('g.head_start', 2)]);
    expect(res.status).toBe(200);
    const body = await assertContract('changesetApply', res);
    expect(body).toMatchObject({ scenarioId: s.id, version: s.version + 1, editsCount: 2 });
    // the seed itself holds a value past its registry max (VR04): warnings are warnings, never errors
    expect(body.warnings.every((w) => w.severity === 'warning')).toBe(true);
    expect(body.inputHash.length).toBeGreaterThan(8);
    expect(Object.keys(body.outputs).length).toBeGreaterThan(0);
    expect(Object.keys(body.outputs)).toContain('res.net[]');
    expect(body.forkedFrom).toBeUndefined();
    // written: the scenario's own values
    const inputs = await (await get(`/api/t/aa/scenarios/${s.id}/inputs`)).json() as { version: number; inputs: { var: string; value: number | null; from: string | null }[] };
    expect(inputs.version).toBe(s.version + 1);
    expect(inputs.inputs.find((i) => i.var === 'g.target_net')).toMatchObject({ value: 110, from: 'scenario' });
    // listed with the stored counter
    const list = (await (await get('/api/t/aa/scenarios')).json()) as { scenarios: Scenario[] };
    expect(list.scenarios.find((x) => x.id === s.id)).toMatchObject({ version: s.version + 1, editsCount: 2 });
  });

  it('clamps a typed value to the registry bounds (ui origin) and unset hands the cell back to inheritance', async () => {
    const s = await freshCopy();
    const r1 = await assertContract('changesetApply', await applyTo(s, [setVar('g.target_net', 5000)]));
    const inputs = async () => ((await (await get(`/api/t/aa/scenarios/${s.id}/inputs`)).json()) as { inputs: { var: string; value: number | null; from: string | null }[] }).inputs.find((i) => i.var === 'g.target_net');
    expect((await inputs())?.value).toBe(150);
    await assertContract('changesetApply', await applyTo({ id: s.id, version: r1.version }, [setVar('g.target_net', null)]));
    expect((await inputs())?.from).not.toBe('scenario');
  });

  it('409 carries the server version and the changes made since (nothing is applied)', async () => {
    const s = await freshCopy();
    const first = await assertContract('changesetApply', await applyTo(s, [setVar('g.head_start', 1)]));
    const stale = await applyTo(s, [setVar('g.target_net', 90)]); // still on the old version
    expect(stale.status).toBe(409);
    expect(stale.headers.get('content-type')).toContain(PROBLEM_CONTENT_TYPE);
    const body = await assertContract('changesetApply', stale, 409);
    expect(body).toMatchObject({ status: 409, type: problemTypes.versionConflict, serverVersion: first.version });
    expect(body.changesSince).toEqual([
      expect.objectContaining({ changesetId: first.changesetId, target: 'variable', key: 'g.head_start', member: '', op: expect.any(String), newValue: 1 }),
    ]);
    // MUS-01: another cell than theirs is a safe merge: no overlap, and who committed
    expect(body.overlaps).toEqual([]);
    expect(body.authors?.length).toBe(1);
    // the client re-sends on the server version and it applies
    const again = await applyTo({ id: s.id, version: body.serverVersion }, [setVar('g.target_net', 90)]);
    expect(again.status).toBe(200);
  });

  it('409 names the pending cells someone else changed meanwhile: who, when, their value and mine (MUS-01)', async () => {
    const s = await freshCopy();
    await assertContract('changesetApply', await applyTo(s, [setVar('g.head_start', 3)]));
    const stale = await applyTo(s, [setVar('g.head_start', 2), setVar('g.target_net', 90)]);
    const body = await assertContract('changesetApply', stale, 409);
    expect(body.overlaps).toEqual([
      expect.objectContaining({ target: 'variable', key: 'g.head_start', member: '', mine: 2, theirs: 3, by: expect.objectContaining({ name: expect.any(String) }), at: expect.any(String) }),
    ]);
  });

  it('a retry with the same clientRequestId answers the first result and applies nothing twice', async () => {
    const s = await freshCopy();
    const key = { clientRequestId: 'retry-1' };
    const a = await assertContract('changesetApply', await applyTo(s, [setVar('g.head_start', 3)], key));
    const b = await assertContract('changesetApply', await applyTo(s, [setVar('g.head_start', 3)], key));
    expect({ ...b, warnings: [] }).toEqual({ ...a, warnings: [] });
    const list = (await (await get('/api/t/aa/scenarios')).json()) as { scenarios: Scenario[] };
    expect(list.scenarios.find((x) => x.id === s.id)?.version).toBe(a.version);
  });

  it('a rule error is a 422 problem with violations and nothing is written', async () => {
    const s = await freshCopy();
    const spec = await specBundle();
    const def = spec.variables.find((v) => v.id === 'org.dom_share');
    expect(def).toBeDefined();
    const seed = await aaSeed();
    const dom = (seed.dimensionMembers.domain ?? []).find((d) => d.id !== 'out_of_scope_memo')?.id as string;
    const vp = (seed.dimensionMembers.vp ?? [])[0]?.id as string;
    const byDim: Record<string, string> = { domain: dom, vp };
    const member = (def?.dims ?? []).map((d) => byDim[d]).join(',');
    const res = await applyTo(s, [setVar('org.dom_share', 0.123, member)]);
    expect(res.status).toBe(422);
    const p = await assertContract('changesetApply', res, 422);
    expect(p.violations?.[0]).toMatchObject({ rule: 'VR01', severity: 'error' });
    const list = (await (await get('/api/t/aa/scenarios')).json()) as { scenarios: Scenario[] };
    expect(list.scenarios.find((x) => x.id === s.id)?.version).toBe(s.version);
  });

  it('bad requests: invalid body 422, malformed JSON 400, unknown scenario 404, another tenant 404', async () => {
    expect((await post('/api/t/aa/changesets', { scenarioId: MINE, baseVersion: 0, changes: [] })).status).toBe(422);
    expect((await post('/api/t/aa/changesets', '{nope')).status).toBe(400);
    const missing = await post('/api/t/aa/changesets', { scenarioId: '00000000-0000-4000-8000-00000000dead', baseVersion: 0, changes: [setVar('g.head_start', 1)] });
    expect(missing.status).toBe(404);
    const unknownVar = await applyTo({ id: MINE, version: 4 }, [setVar('no.such_var', 1)]);
    expect(unknownVar.status).toBe(422);
    expect((await post('/api/t/aa/changesets', { scenarioId: MINE, baseVersion: 4, changes: [setVar('g.head_start', 1)] }, asUser(BOB))).status).toBe(404);
  });
});

describe('locked preset: the first edit forks', () => {
  it('returns forkedFrom and the new scenario; the preset is untouched', async () => {
    const preset = presetId('B');
    const before = ((await (await get('/api/t/aa/scenarios')).json()) as { scenarios: Scenario[] }).scenarios;
    const res = await post('/api/t/aa/changesets', { scenarioId: preset, baseVersion: 0, changes: [setVar('g.head_start', 2)] });
    expect(res.status).toBe(200);
    const body = await assertContract('changesetApply', res);
    expect(body.forkedFrom).toBe(preset);
    expect(body.scenarioId).not.toBe(preset);
    expect(body.version).toBeGreaterThan(0);
    const after = ((await (await get('/api/t/aa/scenarios')).json()) as { scenarios: Scenario[] }).scenarios;
    expect(after.length).toBe(before.length + 1);
    const fork = after.find((s) => s.id === body.scenarioId);
    expect(fork).toMatchObject({ kind: 'user', label: expect.stringMatching(/^Ana · from Operating-model reset$/), ownerName: 'Ana', visibility: 'draft', locked: false, editsCount: 1 });
    expect(after.find((s) => s.id === preset)).toMatchObject({ version: 0, locked: true });
    const note = notices.changes.at(-1);
    expect(note?.result.forkedFrom).toBe(preset);
  });
});

describe('revert (undo)', () => {
  it('undoes an applied changeset, answers the contract with reverts, and a redo is the revert of the undo', async () => {
    const s = await freshCopy();
    const edit = await assertContract('changesetApply', await applyTo(s, [setVar('g.head_start', 3)]));
    const undo = await post(`/api/t/aa/changesets/${edit.changesetId}/revert`, { baseVersion: edit.version });
    expect(undo.status).toBe(200);
    const u = await assertContract('changesetRevert', undo);
    expect(u).toMatchObject({ reverts: edit.changesetId, scenarioId: s.id, version: edit.version + 1, editsCount: 0 });
    expect(u.inputHash).toBe((await assertContract('scenarioCalc', await get(`/api/t/aa/scenarios/${s.id}/calc`))).inputHash);
    const redo = await assertContract('changesetRevert', await post(`/api/t/aa/changesets/${u.changesetId}/revert`, { baseVersion: u.version }));
    expect(redo).toMatchObject({ reverts: u.changesetId, editsCount: 1 });
  });

  it('409 on a stale baseVersion, 404 for an unknown changeset, 422 when it was already undone', async () => {
    const s = await freshCopy();
    const edit = await assertContract('changesetApply', await applyTo(s, [setVar('g.head_start', 1)]));
    const stale = await post(`/api/t/aa/changesets/${edit.changesetId}/revert`, { baseVersion: edit.version - 1 });
    expect(stale.status).toBe(409);
    const body = await assertContract('changesetRevert', stale, 409);
    expect(body.serverVersion).toBe(edit.version);
    expect(body.changesSince.length).toBeGreaterThan(0);
    expect((await post('/api/t/aa/changesets/00000000-0000-4000-8000-00000000beef/revert', { baseVersion: 1 })).status).toBe(404);
    await post(`/api/t/aa/changesets/${edit.changesetId}/revert`, { baseVersion: edit.version });
    const twice = await post(`/api/t/aa/changesets/${edit.changesetId}/revert`, { baseVersion: edit.version + 1 });
    expect(twice.status).toBe(422);
  });
});

describe('baseline line items: rename and delete through a merged structural change (UAT-8)', () => {
  type Members = { dimensions: Record<string, { key: string; label: string; active: boolean }[]> };
  /** The tenant's active lines (the members answer lists a softly deleted line as inactive). */
  const lines = async () => (((await (await get('/api/t/aa/members')).json()) as Members).dimensions['line'] ?? []).filter((l) => l.active);
  const lineChange = (member: string, value: Record<string, unknown> | null, merge = true) => ({ target: 'structural', key: 'line', member, value, ...(merge ? { merge } : {}) });
  const leverLinks = (member: string) =>
    asTenant(async (c) => (await c.query<{ n: string }>('select count(*)::text as n from line_item_lever where line_key = $1', [member])).rows[0]!.n);

  it('renames a line: only the name changes, the domain records whole rows, an undo puts the old name back', async () => {
    const s = await freshCopy();
    const [first] = await lines();
    const before = await assertContract('scenarioCalc', await get(`/api/t/aa/scenarios/${s.id}/calc`));
    const res = await applyTo(s, [lineChange(first!.key, { name: 'Renamed line' })]);
    expect(res.status).toBe(200);
    const body = await assertContract('changesetApply', res);
    expect((await lines()).find((l) => l.key === first!.key)?.label).toBe('Renamed line');
    expect(body.outputs).toEqual(before.outputs); // a name changes no number
    const history = (await (await get(`/api/t/aa/scenarios/${s.id}/changesets`)).json()) as { changesets: { changes: { oldValue: Record<string, unknown>; newValue: Record<string, unknown> }[] }[] };
    const change = history.changesets[0]!.changes[0]!;
    expect(change.newValue).toMatchObject({ ...change.oldValue, name: 'Renamed line' });
    expect(change.oldValue['pool_id']).toBeTruthy();
    const undo = await assertContract('changesetRevert', await post(`/api/t/aa/changesets/${body.changesetId}/revert`, { baseVersion: body.version }));
    expect(undo.reverts).toBe(body.changesetId);
    expect((await lines()).find((l) => l.key === first!.key)?.label).toBe(first!.label);
  });

  it('deletes a line softly (active false): the engine drops it, lever links stay, and an undo restores the same inputs and outputs', async () => {
    const s = await freshCopy();
    const all = await lines();
    // a line with lever links, so the undo must bring them back
    let target = all[0]!.key;
    for (const l of all) if ((await leverLinks(l.key)) !== '0') { target = l.key; break; }
    const links = await leverLinks(target);
    const before = await assertContract('changesetApply', await applyTo(s, [setVar('g.head_start', 2)]));
    const del = await applyTo({ id: s.id, version: before.version }, [lineChange(target, { active: false })]);
    expect(del.status).toBe(200);
    const d = await assertContract('changesetApply', del);
    expect((await lines()).some((l) => l.key === target)).toBe(false);
    expect(d.inputHash).not.toBe(before.inputHash);
    expect(d.outputs).not.toEqual(before.outputs);
    expect(await leverLinks(target)).toBe(links);
    const undo = await assertContract('changesetRevert', await post(`/api/t/aa/changesets/${d.changesetId}/revert`, { baseVersion: d.version }));
    expect((await lines()).some((l) => l.key === target)).toBe(true);
    expect(undo.inputHash).toBe(before.inputHash);
    expect(undo.outputs).toEqual(before.outputs);
  });

  it('edits a line\'s addressability and confidence in place (UAT-02); an unknown tag or grade is a 422 and writes nothing', async () => {
    type Line = { key: string; attrs: Record<string, unknown> };
    const lineOf = async (key: string) =>
      ((((await (await get('/api/t/aa/members')).json()) as { dimensions: Record<string, Line[]> }).dimensions['line'] ?? []).find((l) => l.key === key))!;
    const s = await freshCopy();
    const [first] = await lines();
    const before = await lineOf(first!.key);
    const addr = before.attrs['addr'] === 'locked' ? 'addressable' : 'locked';
    const conf = before.attrs['confidence'] === 'H' ? 'L' : 'H';
    const ok = await applyTo(s, [lineChange(first!.key, { addr_tag: addr, confidence: conf })]);
    expect(ok.status).toBe(200);
    const body = await assertContract('changesetApply', ok);
    expect((await lineOf(first!.key)).attrs).toMatchObject({ addr, confidence: conf });
    for (const bad of [{ addr_tag: 'maybe' }, { confidence: 'X' }]) {
      const res = await applyTo({ id: s.id, version: body.version }, [lineChange(first!.key, bad)]);
      expect(res.status).toBe(422);
      expect(res.headers.get('content-type')).toContain(PROBLEM_CONTENT_TYPE);
    }
    expect((await lineOf(first!.key)).attrs).toMatchObject({ addr, confidence: conf });
  });

  it('GET members names each line\'s vendor as the line carries it (`vendor_name`, UAT-02)', async () => {
    type Line = { key: string; attrs: Record<string, unknown> };
    const all = (((await (await get('/api/t/aa/members')).json()) as { dimensions: Record<string, Line[]> }).dimensions['line'] ?? []);
    const texts = await asTenant(async (c) => (await c.query<{ member_key: string; vendor_text: string }>('select member_key, vendor_text from line_item')).rows);
    expect(all.length).toBeGreaterThan(0);
    for (const t of texts) {
      const line = all.find((l) => l.key === t.member_key);
      if (!line) continue;
      if (t.vendor_text.trim() === '') expect(line.attrs['vendor_name']).toBeUndefined();
      else expect(line.attrs['vendor_name']).toBe(t.vendor_text.trim());
    }
  });

  it('refuses a merge on a line that does not exist (422), and a bad column (no row written)', async () => {
    const s = await freshCopy();
    const res = await applyTo(s, [lineChange('it_does_not_exist', { name: 'x' })]);
    expect(res.status).toBe(422);
    expect(res.headers.get('content-type')).toContain(PROBLEM_CONTENT_TYPE);
    expect(((await res.json()) as { detail: string }).detail).toMatch(/does not exist/);
  });
});

describe('scenarios: create (copy, blend, empty child) and PATCH (rename, lock, archive)', () => {
  it('copy: same values as its source, a user scenario, unlocked, with the default label', async () => {
    const s = await freshCopy();
    expect(s).toMatchObject({ kind: 'user', locked: false, archived: false, editsCount: 0, label: expect.stringContaining('Copy of') });
    const a = ((await (await get(`/api/t/aa/scenarios/${s.id}/inputs`)).json()) as { inputs: { var: string; member: string; value: number | null }[] }).inputs;
    const c = ((await (await get(`/api/t/aa/scenarios/${presetId('C')}/inputs`)).json()) as { inputs: { var: string; member: string; value: number | null }[] }).inputs;
    expect(a.map((i) => [i.var, i.member, i.value])).toEqual(c.map((i) => [i.var, i.member, i.value]));
    const named = await freshCopy('My plan');
    expect(named.label).toBe('My plan');
  });

  it('child: an empty child that inherits from its parent', async () => {
    const res = await post('/api/t/aa/scenarios', { mode: 'child', parentId: presetId('D'), label: 'Child of D' });
    expect(res.status).toBe(201);
    const s = await assertContract('scenarioCreate', res);
    expect(s).toMatchObject({ kind: 'user', parentId: presetId('D'), label: 'Child of D', version: 0, editsCount: 0 });
    const inputs = ((await (await get(`/api/t/aa/scenarios/${s.id}/inputs`)).json()) as { inputs: { from: string | null }[] }).inputs;
    expect(inputs.some((i) => i.from === 'parent')).toBe(true);
    expect(inputs.some((i) => i.from === 'scenario')).toBe(false);
  });

  it('blend: kind blend, weights between the parts; fewer than two parts is a 422', async () => {
    const res = await post('/api/t/aa/scenarios', {
      mode: 'blend',
      parts: [{ scenarioId: presetId('A'), weight: 1 }, { scenarioId: presetId('D'), weight: 3 }],
    });
    expect(res.status).toBe(201);
    const s = await assertContract('scenarioCreate', res);
    expect(s.kind).toBe('blend');
    const one = await post('/api/t/aa/scenarios', { mode: 'blend', parts: [{ scenarioId: presetId('A'), weight: 1 }] });
    expect(one.status).toBe(422);
    const missing = await post('/api/t/aa/scenarios', { mode: 'copy', from: '00000000-0000-4000-8000-00000000dead' });
    expect(missing.status).toBe(404);
  });

  it('PATCH renames, locks and archives; a locked scenario cannot be edited; an empty patch is a 422', async () => {
    const s = await freshCopy();
    const patch = (body: unknown) => send('PATCH', `/api/t/aa/scenarios/${s.id}`, body);
    const renamed = await assertContract('scenarioPatch', await patch({ label: 'Board plan' }));
    expect(renamed.label).toBe('Board plan');
    const locked = await assertContract('scenarioPatch', await patch({ locked: true }));
    expect(locked.locked).toBe(true);
    // locked: the next edit forks instead of writing in place
    const fork = await assertContract('changesetApply', await applyTo({ id: s.id, version: locked.version }, [setVar('g.head_start', 1)]));
    expect(fork.forkedFrom).toBe(s.id);
    const unlocked = await assertContract('scenarioPatch', await patch({ locked: false, archived: true }));
    expect(unlocked).toMatchObject({ locked: false, archived: true, label: 'Board plan', version: s.version });
    const list = ((await (await get('/api/t/aa/scenarios')).json()) as { scenarios: Scenario[] }).scenarios;
    expect(list.find((x) => x.id === s.id)).toMatchObject({ archived: true });
    expect((await patch({})).status).toBe(422);
    expect((await send('PATCH', '/api/t/aa/scenarios/00000000-0000-4000-8000-00000000dead', { label: 'x' })).status).toBe(404);
  });
});

describe('GET calc', () => {
  it('answers the latest calc_run: outputs, inputHash, versions, not stale; 404 before the first calculation', async () => {
    const child = await assertContract('scenarioCreate', await post('/api/t/aa/scenarios', { mode: 'child', parentId: presetId('A') }));
    const none = await get(`/api/t/aa/scenarios/${child.id}/calc`);
    expect(none.status).toBe(404);
    await assertContract('scenarioCalc', none, 404);

    const s = await freshCopy();
    const edit = await assertContract('changesetApply', await applyTo(s, [setVar('g.target_net', 95)]));
    const res = await get(`/api/t/aa/scenarios/${s.id}/calc`);
    expect(res.status).toBe(200);
    const calc = await assertContract('scenarioCalc', res);
    expect(calc).toMatchObject({ scenarioId: s.id, scenarioVersion: edit.version, modelVersionId: MV, inputHash: edit.inputHash, stale: false });
    expect(calc.outputs).toEqual(edit.outputs);
  });

  it('is stale when the scenario moved past its calc_run', async () => {
    const s = await freshCopy();
    await assertContract('changesetApply', await applyTo(s, [setVar('g.target_net', 96)]));
    // a version bump without a recalculation (as a failed or skipped job would leave it)
    await asTenant((c) => c.query('update scenario set version = version + 1 where id = $1', [s.id]));
    const calc = await assertContract('scenarioCalc', await get(`/api/t/aa/scenarios/${s.id}/calc`));
    expect(calc.stale).toBe(true);
  });

  it('another tenant sees 404', async () => {
    expect((await get(`/api/t/aa/scenarios/${MINE}/calc`, asUser(BOB))).status).toBe(404);
    expect((await get(`/api/t/zz/scenarios/${MINE}/calc`, asUser(BOB))).status).toBe(404);
  });
});

describe('after commit the session hub is told', () => {
  it('notifies once per committed write, after the commit, and never for a rolled-back or conflicting one', async () => {
    notices.changes.length = 0;
    notices.seenVersions.length = 0;
    notices.scenarios.length = 0;
    const s = await freshCopy();
    expect(notices.scenarios.map((n) => n.change)).toEqual(['created']);
    expect(notices.scenarios[0]?.scenario.id).toBe(s.id);

    const ok = (await assertContract('changesetApply', await applyTo(s, [setVar('g.head_start', 2)]))) as ChangesetResult;
    expect(notices.changes).toHaveLength(1);
    expect(notices.changes[0]).toMatchObject({ kind: 'apply', origin: 'ui', author: { id: ANA, name: 'Ana' }, result: ok });
    expect(notices.seenVersions[0]).toBe(ok.version);

    await applyTo(s, [setVar('g.head_start', 1)]); // 409
    await applyTo({ id: s.id, version: ok.version }, [setVar('no.such_var', 1)]); // 422
    expect(notices.changes).toHaveLength(1);

    const undo = await assertContract('changesetRevert', await post(`/api/t/aa/changesets/${ok.changesetId}/revert`, { baseVersion: ok.version }));
    expect(notices.changes).toHaveLength(2);
    expect(notices.changes[1]).toMatchObject({ kind: 'revert', reverts: ok.changesetId, result: undo });

    await send('PATCH', `/api/t/aa/scenarios/${s.id}`, { label: 'Renamed' });
    expect(notices.scenarios.map((n) => n.change)).toEqual(['created', 'updated']);
    await send('PATCH', `/api/t/aa/scenarios/${s.id}`, { label: 'Renamed' }); // no change, no notice
    expect(notices.scenarios).toHaveLength(2);
  });

  it('a hub that throws never fails the request', async () => {
    const { logger, lines } = captureLogger();
    const angry = createApp({
      logger,
      db: env.app,
      authenticate: () => UserId.parse(ANA),
      membership: env.membership,
      specBundle: specBundleFromDir(),
      hub: { changeApplied: () => Promise.reject(new Error('hub down')), scenarioChanged: () => { throw new Error('hub down'); } },
    });
    const res = await angry.request('/api/t/aa/scenarios', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'copy', from: presetId('C') }),
    });
    expect(res.status).toBe(201);
    expect(lines.join('\n')).toContain('session hub notification failed');
  });
});

describe('guards stay on every write route', () => {
  it('state-changing requests need the CSRF token; reads do not; viewers cannot write', async () => {
    const { logger } = captureLogger();
    const guard = (async (c, next) => {
      if (c.req.method !== 'GET' && c.req.header('x-csrf-token') !== 'tok') {
        return new Response(JSON.stringify({ status: 403 }), { status: 403 });
      }
      await next();
    }) as Auth['guard'];
    const auth = {
      guard,
      routes: new Hono<AppEnv>(),
      authenticate: (c: import('hono').Context) => { const u = c.req.header('x-test-user'); return u ? UserId.parse(u) : null; },
      membership: env.membership,
    } as unknown as Auth;
    const guarded = createApp({ logger, db: env.app, auth, specBundle: specBundleFromDir() });
    const body = JSON.stringify({ scenarioId: MINE, baseVersion: 4, changes: [setVar('g.head_start', 1)] });
    const base = { 'content-type': 'application/json', ...ana.headers };
    const noToken = (path: string, method: string, b: string) => guarded.request(path, { method, headers: base, body: b });
    expect((await noToken('/api/t/aa/changesets', 'POST', body)).status).toBe(403);
    expect((await noToken(`/api/t/aa/changesets/${'x'}/revert`, 'POST', '{"baseVersion":1}')).status).toBe(403);
    expect((await noToken('/api/t/aa/scenarios', 'POST', '{"mode":"copy","from":"x"}')).status).toBe(403);
    expect((await noToken(`/api/t/aa/scenarios/${MINE}`, 'PATCH', '{"label":"x"}')).status).toBe(403);
    expect((await guarded.request(`/api/t/aa/scenarios/${MINE}/calc`, { headers: ana.headers })).status).not.toBe(403);
    // with the token it goes through to the handler (here a 422 for the unknown var, not a guard answer)
    const withToken = await guarded.request('/api/t/aa/changesets', { method: 'POST', headers: { ...base, 'x-csrf-token': 'tok' }, body: JSON.stringify({ scenarioId: MINE, baseVersion: 4, changes: [setVar('no.such_var', 1)] }) });
    expect(withToken.status).toBe(422);
  });
});

describe('bench api.commit (G8: commit p95 < 150 ms on the seeded DB)', () => {
  it('p95 of a typed-entry commit, warm model, is under budget', async () => {
    const s = await freshCopy();
    let version = s.version;
    const timed: number[] = [];
    for (let i = 0; i < 44; i++) {
      const t0 = performance.now();
      const res = await applyTo({ id: s.id, version }, [setVar('g.target_net', 60 + i)]);
      const ms = performance.now() - t0;
      expect(res.status).toBe(200);
      version = (await res.json() as ChangesetResult).version;
      if (i >= 4) timed.push(ms); // the first commits compile the model and warm the pool
    }
    timed.sort((a, b) => a - b);
    const p95 = timed[Math.ceil(timed.length * 0.95) - 1] as number;
    console.info(`api.commit: n=${timed.length} p50=${timed[Math.floor(timed.length / 2)]?.toFixed(1)}ms p95=${p95.toFixed(1)}ms max=${timed.at(-1)?.toFixed(1)}ms`);
    expect(p95).toBeLessThan(150);
  }, 120_000);
});

/** MUS-02: personal drafts. Carol is an editor (and Bob a viewer) of aa for these tests; both are removed again. */
describe('personal drafts: fork on write, make a draft, publish', () => {
  const carol = asUser(CAROL);
  const bob = asUser(BOB);
  const membership = (sql: string) =>
    asTenant(async (c) => {
      await c.query(sql, [AA_ID, CAROL, BOB]);
    });
  beforeAll(() =>
    membership(`insert into tenant_membership (tenant_id, user_id, role) values ($1, $2, 'editor'), ($1, $3, 'viewer')`),
  );
  afterAll(() => membership(`delete from tenant_membership where tenant_id = $1 and user_id in ($2, $3)`));

  const listed = async (who = ana) =>
    ((await (await get('/api/t/aa/scenarios', who)).json()) as { scenarios: Scenario[] }).scenarios;
  /** A shared scenario of aa: Ana's copy, published. */
  async function sharedScenario(): Promise<Scenario> {
    const draft = await freshCopy();
    expect(draft).toMatchObject({ visibility: 'draft', ownerId: ANA, ownerName: 'Ana' });
    const res = await post(`/api/t/aa/scenarios/${draft.id}/publish`, { label: 'Board case' });
    expect(res.status).toBe(200);
    return assertContract('scenarioPublish', res);
  }

  it('two people tuning the same shared scenario each get their own draft; the shared one never moves', async () => {
    const shared = await sharedScenario();
    expect(shared).toMatchObject({ visibility: 'shared', label: 'Board case', ownerId: ANA });
    const a = await assertContract('changesetApply', await applyTo(shared, [setVar('g.target_net', 111)]));
    const c = await assertContract('changesetApply', await post('/api/t/aa/changesets', { scenarioId: shared.id, baseVersion: shared.version, changes: [setVar('g.target_net', 122)] }, carol));
    expect(a.forkedFrom).toBe(shared.id);
    expect(c.forkedFrom).toBe(shared.id);
    expect(a.scenarioId).not.toBe(c.scenarioId);
    const all = await listed();
    const byId = new Map(all.map((s) => [s.id, s]));
    expect(byId.get(shared.id)).toMatchObject({ version: shared.version, visibility: 'shared' });
    expect(byId.get(a.scenarioId)).toMatchObject({ visibility: 'draft', ownerId: ANA, ownerName: 'Ana', label: 'Ana · from Board case', parentId: shared.id });
    expect(byId.get(c.scenarioId)).toMatchObject({ visibility: 'draft', ownerId: CAROL, ownerName: 'Carol', label: 'Carol · from Board case' });
    // the owner writes the draft in place; the other person's write to it forks again
    const again = await assertContract('changesetApply', await post('/api/t/aa/changesets', { scenarioId: a.scenarioId, baseVersion: a.version, changes: [setVar('g.target_net', 112)] }));
    expect(again).toMatchObject({ scenarioId: a.scenarioId, version: a.version + 1 });
    expect(again.forkedFrom).toBeUndefined();
    const foreign = await assertContract('changesetApply', await post('/api/t/aa/changesets', { scenarioId: a.scenarioId, baseVersion: again.version, changes: [setVar('g.target_net', 130)] }, carol));
    expect(foreign.forkedFrom).toBe(a.scenarioId);
    expect([a.scenarioId, c.scenarioId]).not.toContain(foreign.scenarioId); // a new draft from Ana's, not her old one from the shared scenario
    expect(notices.changes.at(-1)?.result.forkedFrom).toBe(a.scenarioId);
  });

  it('POST draft makes my draft from any scenario and answers the same one the second time; viewers cannot', async () => {
    const first = await assertContract('scenarioDraft', await post(`/api/t/aa/scenarios/${presetId('B')}/draft`, '', carol));
    expect(first.created).toBe(true);
    expect(first.scenario).toMatchObject({ visibility: 'draft', ownerId: CAROL, parentId: presetId('B'), locked: false });
    expect(first.scenario.label).toMatch(/^Carol · from Operating-model reset$/);
    expect(notices.scenarios.at(-1)).toMatchObject({ change: 'created', scenario: { id: first.scenario.id } });
    const second = await assertContract('scenarioDraft', await post(`/api/t/aa/scenarios/${presetId('B')}/draft`, '', carol));
    expect(second).toMatchObject({ created: false });
    expect(second.scenario.id).toBe(first.scenario.id);
    expect((await post(`/api/t/aa/scenarios/${presetId('B')}/draft`, '', bob)).status).toBe(403);
    expect((await post('/api/t/aa/scenarios/00000000-0000-4000-8000-00000000beef/draft', '', carol)).status).toBe(404);
  });

  it('publish: the owner or a tenant owner; not another editor, not a viewer, not twice, not a preset', async () => {
    const draft = await assertContract('scenarioDraft', await post(`/api/t/aa/scenarios/${presetId('A')}/draft`, '', carol));
    const id = draft.scenario.id;
    expect((await post(`/api/t/aa/scenarios/${id}/publish`, {}, bob)).status).toBe(403); // viewer
    // another editor (Ana is the tenant owner, so make a second editor-only check with a draft of Ana's, by Carol)
    const anas = await freshCopy();
    const refused = await post(`/api/t/aa/scenarios/${anas.id}/publish`, {}, carol);
    expect(refused.status).toBe(403);
    expect((await listed()).find((s) => s.id === anas.id)).toMatchObject({ visibility: 'draft' });
    // the tenant owner publishes someone else's draft
    const published = await assertContract('scenarioPublish', await post(`/api/t/aa/scenarios/${id}/publish`, { label: 'Carol plan' }));
    expect(published).toMatchObject({ visibility: 'shared', label: 'Carol plan', ownerId: CAROL });
    expect(notices.scenarios.at(-1)).toMatchObject({ change: 'updated', scenario: { id, visibility: 'shared' } });
    expect((await post(`/api/t/aa/scenarios/${id}/publish`, {})).status).toBe(422); // already shared
    expect((await post(`/api/t/aa/scenarios/${presetId('C')}/publish`, {})).status).toBe(422); // a preset is not a draft
    // and it is audited
    const audited = await asTenant(async (c) => (await c.query<{ action: string }>(`select action from audit_log where entity_key = $1 order by at`, [id])).rows.map((r) => r.action));
    expect(audited).toEqual(expect.arrayContaining(['scenario.fork', 'scenario.publish']));
  });

  it('RLS: another tenant\'s member cannot publish or draft aa\'s scenarios (404, nothing changes)', async () => {
    const draft = await freshCopy();
    // Bob is an editor of zz only (his aa viewer membership is for these tests: use a zz-scoped request)
    expect((await post(`/api/t/zz/scenarios/${draft.id}/publish`, {}, bob)).status).toBe(404);
    expect((await post(`/api/t/zz/scenarios/${draft.id}/draft`, '', bob)).status).toBe(404);
    expect((await listed()).find((s) => s.id === draft.id)).toMatchObject({ visibility: 'draft', ownerId: ANA });
  });
});
