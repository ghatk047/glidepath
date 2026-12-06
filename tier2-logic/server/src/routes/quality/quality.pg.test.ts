import { PROBLEM_CONTENT_TYPE, SavingsQuality, UserId, qualityRoutes } from '@glidepath/api-contract';
import type { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app';
import type { AppEnv } from '../../app/tenant';
import { captureLogger } from '../../app/testing/fixtures';
import { specBundleFromDir } from '../read/spec-source';
import { AA_ID, ANA, BOB, CAROL, MINE, ZZ_SCENARIO, asUser, presetId, startAaDatabase } from '../read/testing/aa-db';
import type { AaDatabase } from '../read/testing/aa-db';

/** SQW-01 acceptance on the seeded AA tenant (pg-local, app role, RLS on): ANA owner, BOB editor of zz only. */
const VIC = '00000000-0000-4000-8000-0000000000e4';
let env: AaDatabase;
let app: Hono<AppEnv>;

const json = (h: Record<string, string>) => ({ ...h, 'content-type': 'application/json' });
const readPath = (scenario?: string, tenant = 'aa') =>
  `${qualityRoutes.qualityRead.path.replace(':tenant', tenant)}${scenario === undefined ? '' : `?scenario=${scenario}`}`;
const postPath = (lever: string, tenant = 'aa') => qualityRoutes.qualityOverride.path.replace(':tenant', tenant).replace(':lever', lever);
const C = () => presetId('C');
const get = (path: string, who = ANA) => app.request(path, { headers: asUser(who).headers });
const post = (lever: string, body: unknown, who = ANA, tenant = 'aa') =>
  app.request(postPath(lever, tenant), { method: 'POST', headers: json(asUser(who).headers), body: JSON.stringify(body) });

async function parsed(res: Response): Promise<SavingsQuality> {
  expect(res.status, await res.clone().text()).toBe(200);
  return SavingsQuality.parse(await res.json());
}
const lever = (q: SavingsQuality, id: string) => q.levers.find((l) => l.lever === id)!;

beforeAll(async () => {
  env = await startAaDatabase();
  await env.database.withClient(async (c) => {
    await c.query(`insert into app_user (id, email, name) values ($1, 'vic@example.test', 'Vic')`, [VIC]);
    await c.query('begin');
    await c.query(`select set_config('app.tenant_id', $1, true)`, [AA_ID]);
    await c.query(`insert into tenant_membership (tenant_id, user_id, role) values ($1, $2, 'viewer')`, [AA_ID, VIC]);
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

describe('GET quality', () => {
  it('classifies scenario C by the defaults: gross is res.tot_iy and the bars add back to hard recurring', async () => {
    const q = await parsed(await get(readPath(C())));
    expect(q.scenarioId).toBe(C());
    expect(q.levers).toHaveLength(17);
    const [gross, soft, avoid, oneTime, hard] = q.steps;
    expect(gross.value + soft.value + avoid.value + oneTime.value).toBeCloseTo(hard.value, 9);
    expect(q.split.opex + q.split.capex).toBeCloseTo(hard.value, 9);
    expect(q.headline.hardRecurring).toBeLessThan(q.headline.identified);
    expect(q.target.reported).toBeCloseTo(q.headline.identified - q.target.costToAchieve, 9);
    expect(q.target.countable).toBeLessThanOrEqual(q.target.reported);
    // data, not code: AI productivity is partly soft, cost-increase containment is avoidance
    expect(lever(q, 'L06').defaults.hard).toBeLessThan(1);
    expect(lever(q, 'L17').defaults.avoid).toBe(1);
    expect(q.levers.every((l) => Object.values(l.overridden).every((x) => !x))).toBe(true);
  });

  it('an unknown scenario and another tenant\'s are the same 404; a missing one 422; no member 404; no session 401', async () => {
    for (const id of ['00000000-0000-4000-8000-00000000dead', ZZ_SCENARIO]) {
      const res = await get(readPath(id));
      expect(res.status).toBe(404);
      expect(res.headers.get('content-type')).toContain(PROBLEM_CONTENT_TYPE);
    }
    expect((await get(readPath())).status).toBe(422);
    expect((await get(readPath(C()), BOB)).status).toBe(404);
    expect((await get(readPath(C()), CAROL)).status).toBe(404);
    expect((await app.request(readPath(C()))).status).toBe(401);
  });
});

describe('POST quality/levers/:lever (last: it changes the tenant)', () => {
  it('an override changes the waterfall, is marked, shows its default beside it and resets with null', async () => {
    const before = await parsed(await get(readPath(C())));
    const l3 = lever(before, 'L03');
    expect(l3.gross).toBeGreaterThan(0);
    const after = await parsed(await post('L03', { scenarioId: C(), hard: 0.25, avoid: 0.5 }));
    const a = lever(after, 'L03');
    expect(a.overridden).toEqual({ hard: true, recurring: false, capex: false, avoid: true });
    expect(a.defaults.hard).toBe(l3.defaults.hard);
    expect(a.effective).toMatchObject({ hard: 0.25, avoid: 0.5 });
    expect(a.soft).toBeCloseTo(l3.gross * 0.75, 9);
    expect(a.avoidance).toBeCloseTo(l3.gross * 0.25 * 0.5, 9);
    expect(after.headline.identified).toBeCloseTo(before.headline.identified, 9);
    expect(after.headline.hardRecurring).toBeLessThan(before.headline.hardRecurring);
    expect((await parsed(await get(readPath(C())))).levers.find((l) => l.lever === 'L03')!.overridden.hard).toBe(true);
    // the override is the tenant's: every scenario sees it
    expect(lever(await parsed(await get(readPath(presetId('D')))), 'L03').overridden.hard).toBe(true);
    // a reset of one axis keeps the other; resetting the rest returns to the defaults
    const part = await parsed(await post('L03', { scenarioId: C(), hard: null }));
    expect(lever(part, 'L03').overridden).toEqual({ hard: false, recurring: false, capex: false, avoid: true });
    const reset = await parsed(await post('L03', { scenarioId: C(), avoid: null }));
    expect(lever(reset, 'L03')).toEqual(l3);
    expect(reset.headline).toEqual(before.headline);
  });

  it('the write is a changeset in the audit trail (origin ui, structural lever_quality) and a repeat writes nothing', async () => {
    const count = async () =>
      env.database.withClient(async (c) => {
        await c.query('begin');
        try {
          await c.query(`select set_config('app.tenant_id', $1, true)`, [AA_ID]);
          const r = await c.query<{ n: string }>(`select count(*) n from change where target = 'dimension_member' and key = 'lever_quality'`);
          return Number(r.rows[0]!.n);
        } finally {
          await c.query('rollback');
        }
      });
    const n0 = await count();
    await parsed(await post('L06', { scenarioId: C(), recurring: 0.5 }));
    expect(await count()).toBe(n0 + 1);
    await parsed(await post('L06', { scenarioId: C(), recurring: 0.5 }));
    expect(await count()).toBe(n0 + 1);
    await parsed(await post('L06', { scenarioId: C(), recurring: null }));
  });

  it('refuses a share outside 0..1 and an empty body (422), an unknown lever (404), a viewer (403), a non-member (404)', async () => {
    expect((await post('L03', { scenarioId: C(), hard: 1.5 })).status).toBe(422);
    expect((await post('L03', { scenarioId: C() })).status).toBe(422);
    expect((await post('L99', { scenarioId: C(), hard: 0.5 })).status).toBe(404);
    expect((await post('L03', { scenarioId: C(), hard: 0.5 }, VIC)).status).toBe(403);
    expect((await post('L03', { scenarioId: C(), hard: 0.5 }, BOB)).status).toBe(404);
    expect((await post('L03', { scenarioId: C(), hard: 0.5 }, BOB, 'zz')).status).toBeLessThan(500);
  });

  it('the generic changeset route can write the row too, and refuses an invalid one (VR04)', async () => {
    const scenarios = (await (await get('/api/t/aa/scenarios')).json()) as { scenarios: { id: string; version: number }[] };
    const mine = scenarios.scenarios.find((s) => s.id === MINE)!;
    const write = (attrs: Record<string, number>) =>
      app.request('/api/t/aa/changesets', {
        method: 'POST',
        headers: json(asUser(ANA).headers),
        body: JSON.stringify({
          scenarioId: MINE,
          baseVersion: mine.version,
          changes: [{ target: 'structural', key: 'lever_quality', member: 'L10', value: { label: 'x', attrs, sort: 0, active: true } }],
        }),
      });
    expect((await write({ hard: 2 })).status).toBeGreaterThanOrEqual(400);
    const ok = await write({ hard: 0.9 });
    expect(ok.status, await ok.clone().text()).toBe(200);
    expect(lever(await parsed(await get(readPath(C()))), 'L10').effective.hard).toBe(0.9);
  });
});
