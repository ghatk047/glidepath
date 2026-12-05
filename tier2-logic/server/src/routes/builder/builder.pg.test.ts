import { PROBLEM_CONTENT_TYPE, Problem, UserId, assertContract, builderRoutes, problemTypes } from '@glidepath/api-contract';
import type { BuilderPreview, Scenario } from '@glidepath/api-contract';
import type { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app';
import type { AppEnv } from '../../app/tenant';
import { captureLogger } from '../../app/testing/fixtures';
import { specBundleFromDir } from '../read/spec-source';
import { AA_ID, ANA, BOB, CAROL, ZZ_ID, ZZ_SCENARIO, asUser, presetId, startAaDatabase } from '../read/testing/aa-db';
import type { AaDatabase } from '../read/testing/aa-db';
import type { ScenarioNotice, SessionHub } from '../write/hub';

/** SCN-02 acceptance on the seeded tenant aa (pg-local, app role, RLS on); zz is the other tenant (BOB). */
let env: AaDatabase;
let app: Hono<AppEnv>;
const created: ScenarioNotice[] = [];
const hub: SessionHub = { changeApplied: () => undefined, scenarioChanged: (n) => void created.push(n) };

/** A viewer of aa, added for the role guard. */
const VIC = '00000000-0000-4000-8000-0000000000e4';

const ana = asUser(ANA);
const json = (headers: Record<string, string>) => ({ ...headers, 'content-type': 'application/json' });
const post = (path: string, body: unknown, who = ana) =>
  app.request(path, { method: 'POST', headers: json(who.headers), body: JSON.stringify(body) });
const get = (path: string, who = ana) => app.request(path, { headers: who.headers });
const at = (path: string, tenant = 'aa') => path.replace(':tenant', tenant);
const preview = (recipe: object, who = ana, tenant = 'aa') => post(at(builderRoutes.builderPreview.path, tenant), { recipe }, who);
const save = (recipe: object, extra: object = {}, who = ana, tenant = 'aa') =>
  post(at(builderRoutes.builderSave.path, tenant), { recipe, ...extra }, who);
const compare = (ids: string[], who = ana, tenant = 'aa') => get(`${at(builderRoutes.builderCompare.path, tenant)}?ids=${ids.join(',')}`, who);

const C = () => presetId('C');
const D = () => presetId('D');
const recipe = (over: object = {}) => ({ baseScenarioId: C(), leverIntensities: {}, inputOverrides: [], phasingShiftMonths: 0, ...over });
const LEAN = { leverIntensities: { L01: 0.6, L08: 1.1 }, inputOverrides: [{ var: 'g.head_start', value: 2 }], phasingShiftMonths: 1 };

/** A value of a node- or cell-keyed record (branded keys in the contract types). */
const at$ = (r: object, k: string): number => (r as Record<string, number>)[k]!;

/** Relative closeness for engine values reached on two model caches (1e-9 relative, 1e-12 absolute floor). */
const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(Math.max(1e-9 * Math.abs(b), 1e-12));

/** A superuser connection with aa's RLS context set (the tables are FORCE RLS). */
function asTenant<T>(tenant: string, fn: (c: { query: <R extends object>(sql: string, args?: unknown[]) => Promise<{ rows: R[] }> }) => Promise<T>): Promise<T> {
  return env.database.withClient(async (c) => {
    await c.query('begin');
    try {
      await c.query(`select set_config('app.tenant_id', $1, true)`, [tenant]);
      const out = await fn(c as never);
      await c.query('commit');
      return out;
    } catch (err) {
      await c.query('rollback');
      throw err;
    }
  });
}

/** Row counts of the tables a save writes: a refused or read-only call must leave them as they were. */
const counts = (tenant = AA_ID) =>
  asTenant(tenant, async (c) => {
    const out: Record<string, number> = {};
    for (const t of ['scenario', 'changeset', 'change', 'scenario_value', 'node_override', 'calc_run', 'audit_log']) {
      out[t] = Number((await c.query<{ n: string }>(`select count(*)::text as n from ${t} where tenant_id = $1`, [tenant])).rows[0]!.n);
    }
    return out;
  });

beforeAll(async () => {
  env = await startAaDatabase();
  await env.database.withClient(async (c) => {
    await c.query(`insert into app_user (id, email, name) values ($1, 'vic@example.test', 'Vic')`, [VIC]);
  });
  await asTenant(AA_ID, (c) => c.query(`insert into tenant_membership (tenant_id, user_id, role) values ($1, $2, 'viewer')`, [AA_ID, VIC]));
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
    hub,
  });
}, 180_000);

afterAll(() => env?.close());

describe('POST builder/preview evaluates the recipe without writing', () => {
  it('answers the contract shape: key results, base, delta, per VP and violations; the empty recipe has a zero delta', async () => {
    const before = await counts();
    const empty = await assertContract('builderPreview', await preview(recipe()));
    expect(empty.baseScenarioId).toBe(C());
    expect(Object.keys(empty.results)).toEqual(['res.net', 'res.tot_iy', 'res.tot_ot_it', 'res.risk', 'res.gap', 'res.tot_rr']);
    expect(empty.results).toEqual(empty.base);
    expect(Object.values(empty.delta).every((d) => d === 0)).toBe(true);
    expect(empty.perVp.length).toBeGreaterThan(0);
    expect(empty.perVp[0]).toMatchObject({ vp: expect.any(String), label: expect.any(String), values: { 'vp.net': expect.any(Number) } });
    expect(empty.violations.every((v) => v.severity === 'warning')).toBe(true);

    const lean = await assertContract('builderPreview', await preview(recipe(LEAN)));
    expect(at$(lean.delta, 'res.net')).not.toBe(0);
    close(at$(lean.delta, 'res.net'), at$(lean.results, 'res.net') - at$(lean.base, 'res.net'));
    const vpSum = lean.perVp.reduce((s, v) => s + at$(v.delta, 'vp.net'), 0);
    close(vpSum, at$(lean.delta, 'res.net'));
    expect(lean.ms).toBeGreaterThanOrEqual(0);
    expect(await counts()).toEqual(before);
  });

  it('a recipe past a registry bound previews with an error violation that points at the recipe field; nothing is written', async () => {
    const before = await counts();
    const p = await assertContract('builderPreview', await preview(recipe({ leverIntensities: { L01: 2 } })));
    const error = p.violations.find((v) => v.severity === 'error');
    expect(error).toMatchObject({ rule: 'VR04', cells: ['recipe.leverIntensities[L01]', 'lev.L01.cut[]', 'lev.L01.rel[]'] });
    expect(await counts()).toEqual(before);
  });

  it('a recipe naming a lever or input the tenant does not have is a 422 problem', async () => {
    for (const r of [recipe({ leverIntensities: { L99: 1.1 } }), recipe({ inputOverrides: [{ var: 'no.such_input', value: 1 }] })]) {
      const res = await preview(r);
      expect(res.status).toBe(422);
      expect(res.headers.get('content-type')).toContain(PROBLEM_CONTENT_TYPE);
      expect(Problem.parse(await res.json()).type).toBe(problemTypes.validation);
    }
    // the contract's own schema too: a fractional phasing shift never reaches the domain
    expect((await preview(recipe({ phasingShiftMonths: 0.5 }))).status).toBe(422);
  });
});

describe('POST builder/save applies through applyChangeset and the scenario appears in GET scenarios', () => {
  let saved: Scenario;
  let previewed: BuilderPreview;

  it('saves one user scenario, child of the base, which matches the preview\'s engine result', async () => {
    previewed = await assertContract('builderPreview', await preview(recipe(LEAN)));
    const res = await save(recipe({ ...LEAN, name: 'Lean and late' }), { clientRequestId: 'rq-builder-1' });
    const body = await assertContract('builderSave', res);
    saved = body.scenario;
    expect(saved).toMatchObject({ label: 'Lean and late', kind: 'user', parentId: C(), locked: false, archived: false, version: 1, editsCount: 0 });
    expect(saved.key).toMatch(/^custom-C/);
    expect(created.map((n) => [n.change, n.scenario.id])).toEqual([['created', saved.id]]);

    // listed by GET scenarios (the scenario bar's Custom group is kind `user`)
    const list = (await (await get('/api/t/aa/scenarios')).json()) as { scenarios: Scenario[] };
    expect(list.scenarios.find((s) => s.id === saved.id)).toMatchObject({ kind: 'user', label: 'Lean and late', parentId: C() });

    // its stored calculation is the previewed one
    const calc = await assertContract('scenarioCalc', await get(`/api/t/aa/scenarios/${saved.id}/calc`));
    expect(calc.stale).toBe(false);
    for (const [node, v] of Object.entries(previewed.results)) close(at$(calc.outputs, `${node}[]`), v);

    // the changeset history shows one changeset of origin ui
    const history = (await (await get(`/api/t/aa/scenarios/${saved.id}/changesets`)).json()) as { changesets: { id: string; origin: string }[] };
    expect(history.changesets.map((x) => [x.id, x.origin])).toEqual([[body.changesetId, 'ui']]);
  });

  it('a retry with the same clientRequestId answers the first save and writes nothing', async () => {
    const before = await counts();
    const again = await assertContract('builderSave', await save(recipe({ ...LEAN, name: 'Lean and late' }), { clientRequestId: 'rq-builder-1' }));
    expect(again.scenario.id).toBe(saved.id);
    expect(await counts()).toEqual(before);
    expect(created).toHaveLength(1);
  });

  it('a recipe error, a blank name or a recipe that changes nothing is a 422 and writes nothing', async () => {
    const before = await counts();
    const bad = await save(recipe({ name: 'Too far', leverIntensities: { L01: 2 } }));
    const problem = await assertContract('builderSave', bad, 422);
    expect(problem.violations).toEqual([expect.objectContaining({ rule: 'VR04', severity: 'error', cells: expect.arrayContaining(['recipe.leverIntensities[L01]']) })]);
    expect((await save(recipe({ name: '  ', leverIntensities: { L01: 0.8 } }))).status).toBe(422);
    expect((await save(recipe({ name: 'Same as C' }))).status).toBe(422);
    const vr06 = await save(recipe({ name: 'Split', inputOverrides: [{ var: 'lev.L09.split_sw', value: 0.8 }, { var: 'lev.L09.split_cloud', value: 0.5 }] }));
    const p = await assertContract('builderSave', vr06, 422);
    expect(p.violations?.[0]).toMatchObject({ rule: 'VR06', cells: ['recipe.inputOverrides[0]', 'lev.L09.split_sw[]', 'lev.L09.split_cloud[]'] });
    expect(await counts()).toEqual(before);
  });

  it('GET builder/compare: 2–4 scenarios side by side with deltas against the first', async () => {
    const res = await compare([C(), D(), saved.id]);
    const body = await assertContract('builderCompare', res);
    expect(body.scenarios.map((s) => s.id)).toEqual([C(), D(), saved.id]);
    expect(body.scenarios[2]).toMatchObject({ label: 'Lean and late', shortLabel: expect.any(String) });
    const net = body.rows.find((r) => r.node === 'res.net' && r.member === '')!;
    expect(net.group).toBe('headline');
    expect(net.deltas[0]).toBe(0);
    for (const i of [1, 2]) close(net.deltas[i]!, net.values[i]! - net.values[0]!);
    // the saved scenario's column is its stored calculation; the first column is preset C's
    close(net.values[2]!, at$(previewed.results, 'res.net'));
    close(net.values[0]!, at$(previewed.base, 'res.net'));
    const vpRows = body.rows.filter((r) => r.group === 'vp' && r.node === 'vp.net');
    expect(vpRows.length).toBe(previewed.perVp.length);
    close(vpRows.reduce((s, r) => s + r.values[2]!, 0), net.values[2]!);
  });

  it('compare takes 2 to 4 distinct ids: one, five or a repeated id is a 422', async () => {
    expect((await compare([C()])).status).toBe(422);
    expect((await compare([C(), D(), saved.id, presetId('A'), presetId('B')])).status).toBe(422);
    expect((await compare([C(), C()])).status).toBe(422);
  });
});

describe('guards: role and tenant', () => {
  it('a viewer cannot save (nor preview, which is a POST); a viewer can compare', async () => {
    const vic = asUser(VIC);
    const before = await counts();
    for (const res of [await save(recipe({ name: 'Viewer', leverIntensities: { L01: 0.8 } }), {}, vic), await preview(recipe(), vic)]) {
      expect(res.status).toBe(403);
      expect(Problem.parse(await res.json()).type).toBe(problemTypes.forbidden);
    }
    expect(await counts()).toEqual(before);
    expect((await compare([C(), D()], vic)).status).toBe(200);
  });

  it("a tenant B user cannot preview, save or compare tenant A's scenarios: the 404 of an unknown id", async () => {
    const bob = asUser(BOB);
    const before = await counts();
    const zzBefore = await counts(ZZ_ID);
    const unknown = '00000000-0000-4000-8000-00000000dead';
    const answers = async (id: string) => [
      await preview(recipe({ baseScenarioId: id }), bob, 'zz'),
      await save(recipe({ baseScenarioId: id, name: 'Taken', leverIntensities: { L01: 0.8 } }), {}, bob, 'zz'),
      await compare([ZZ_SCENARIO, id], bob, 'zz'),
    ];
    const theirs = await answers(C());
    const none = await answers(unknown);
    for (const [i, res] of theirs.entries()) {
      expect(res.status).toBe(404);
      const a = Problem.parse(await res.json());
      const b = Problem.parse(await none[i]!.json());
      expect(none[i]!.status).toBe(404);
      expect({ ...a, instance: undefined }).toEqual({ ...b, instance: undefined });
    }
    // and under tenant A's own path, as a non-member: 404, nothing written
    expect((await preview(recipe(), bob)).status).toBe(404);
    expect((await compare([C(), D()], bob)).status).toBe(404);
    expect((await compare([C(), D()], asUser(CAROL))).status).toBe(404);
    expect((await app.request(`${at(builderRoutes.builderCompare.path)}?ids=${C()},${D()}`)).status).toBe(401);
    expect(await counts()).toEqual(before);
    expect(await counts(ZZ_ID)).toEqual(zzBefore);
  });
});
