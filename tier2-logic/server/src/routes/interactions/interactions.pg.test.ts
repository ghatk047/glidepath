import { LeverInteractions, PROBLEM_CONTENT_TYPE, UserId, interactionRoutes } from '@glidepath/api-contract';
import type { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app';
import type { AppEnv } from '../../app/tenant';
import { captureLogger } from '../../app/testing/fixtures';
import { specBundleFromDir } from '../read/spec-source';
import { AA_ID, ANA, BOB, CAROL, MINE, ZZ_SCENARIO, asUser, presetId, startAaDatabase } from '../read/testing/aa-db';
import type { AaDatabase } from '../read/testing/aa-db';

/** LIX-01 acceptance on the seeded AA tenant (pg-local, app role, RLS on): ANA owner, BOB editor of zz only. */
const VIC = '00000000-0000-4000-8000-0000000000e5';
let env: AaDatabase;
let app: Hono<AppEnv>;

const json = (h: Record<string, string>) => ({ ...h, 'content-type': 'application/json' });
const readPath = (scenario?: string, tenant = 'aa') =>
  `${interactionRoutes.interactionsRead.path.replace(':tenant', tenant)}${scenario === undefined ? '' : `?scenario=${scenario}`}`;
const postPath = (a: string, b: string, tenant = 'aa') => interactionRoutes.interactionsOverride.path.replace(':tenant', tenant).replace(':a', a).replace(':b', b);
const C = () => presetId('C');
const get = (path: string, who = ANA) => app.request(path, { headers: asUser(who).headers });
const post = (a: string, b: string, body: unknown, who = ANA, tenant = 'aa') =>
  app.request(postPath(a, b, tenant), { method: 'POST', headers: json(asUser(who).headers), body: JSON.stringify(body) });

async function parsed(res: Response): Promise<LeverInteractions> {
  expect(res.status, await res.clone().text()).toBe(200);
  return LeverInteractions.parse(await res.json());
}
const pair = (v: LeverInteractions, a: string, b: string) => v.pairs.find((p) => p.a === a && p.b === b)!;

beforeAll(async () => {
  env = await startAaDatabase();
  await env.database.withClient(async (c) => {
    await c.query(`insert into app_user (id, email, name) values ($1, 'vic2@example.test', 'Vic')`, [VIC]);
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

describe('GET interactions', () => {
  it('scenario C: an adjusted net below res.net, the engine\'s own interaction beside the default, five top overlaps', async () => {
    const v = await parsed(await get(readPath(C())));
    expect(v.scenarioId).toBe(C());
    expect(v.adjustment).toBeGreaterThan(0);
    expect(v.adjustedNet).toBeCloseTo(v.net - v.adjustment, 9);
    expect(v.top.length).toBeGreaterThan(0);
    expect(v.top.length).toBeLessThanOrEqual(5);
    const p = pair(v, 'L03', 'L06');
    expect(p.pools).toContain('si_contingent');
    expect(p.engine).toBeGreaterThan(0.1); // already in the model (frontier.ts: L03 × L06 interact up to 1.8 $M)
    expect(p.overridden).toBe(false);
    expect(p.factor).toBe(p.defaultFactor);
    expect(p.adjustment).toBeLessThanOrEqual(p.factor * p.base + 1e-9);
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

describe('POST interactions/:a/:b (last: it changes the tenant)', () => {
  it('a dial moves the adjustment, is marked and tenant-wide, keeps the default beside it, and resets with null', async () => {
    const before = await parsed(await get(readPath(C())));
    const p0 = pair(before, 'L03', 'L06');
    const after = await parsed(await post('L06', 'L03', { scenarioId: C(), factor: 1 }));
    const p1 = pair(after, 'L03', 'L06');
    expect(p1.overridden).toBe(true);
    expect(p1.factor).toBe(1);
    expect(p1.defaultFactor).toBe(p0.defaultFactor);
    expect(p1.adjustment).toBeGreaterThan(p0.adjustment);
    expect(p1.adjustment).toBeLessThanOrEqual(p1.base + 1e-9);
    expect(p1.engine).toBeCloseTo(p0.engine, 9); // the engine's own interaction does not depend on the dial
    expect(after.net).toBeCloseTo(before.net, 9);
    expect(after.adjustedNet).toBeLessThan(before.adjustedNet);
    expect(pair(await parsed(await get(readPath(presetId('D')))), 'L03', 'L06').overridden).toBe(true);
    const reset = await parsed(await post('L03', 'L06', { scenarioId: C(), factor: null }));
    expect(reset).toEqual(before);
  });

  it('the write is a changeset in the audit trail (structural lever_overlap) and a repeat writes nothing', async () => {
    const count = async () =>
      env.database.withClient(async (c) => {
        await c.query('begin');
        try {
          await c.query(`select set_config('app.tenant_id', $1, true)`, [AA_ID]);
          const r = await c.query<{ n: string }>(`select count(*) n from change where target = 'dimension_member' and key = 'lever_overlap'`);
          return Number(r.rows[0]!.n);
        } finally {
          await c.query('rollback');
        }
      });
    const n0 = await count();
    await parsed(await post('L07', 'L08', { scenarioId: C(), factor: 0.5 }));
    expect(await count()).toBe(n0 + 1);
    await parsed(await post('L08', 'L07', { scenarioId: C(), factor: 0.5 }));
    expect(await count()).toBe(n0 + 1);
    await parsed(await post('L07', 'L08', { scenarioId: C(), factor: null }));
  });

  it('refuses a factor outside 0..1 and a missing one (422), unknown or equal levers (404), a viewer (403), a non-member (404)', async () => {
    expect((await post('L03', 'L06', { scenarioId: C(), factor: 1.5 })).status).toBe(422);
    expect((await post('L03', 'L06', { scenarioId: C() })).status).toBe(422);
    expect((await post('L03', 'L99', { scenarioId: C(), factor: 0.5 })).status).toBe(404);
    expect((await post('L03', 'L03', { scenarioId: C(), factor: 0.5 })).status).toBe(404);
    expect((await post('L03', 'L06', { scenarioId: C(), factor: 0.5 }, VIC)).status).toBe(403);
    expect((await post('L03', 'L06', { scenarioId: C(), factor: 0.5 }, BOB)).status).toBe(404);
    expect((await post('L03', 'L06', { scenarioId: C(), factor: 0.5 }, BOB, 'zz')).status).toBeLessThan(500);
  });

  it('the generic changeset route can write the row too (journaled like any change), and refuses an invalid one (VR04)', async () => {
    const scenarios = (await (await get('/api/t/aa/scenarios')).json()) as { scenarios: { id: string; version: number }[] };
    const mine = scenarios.scenarios.find((s) => s.id === MINE)!;
    const write = (member: string, attrs: Record<string, number>) =>
      app.request('/api/t/aa/changesets', {
        method: 'POST',
        headers: json(asUser(ANA).headers),
        body: JSON.stringify({
          scenarioId: MINE,
          baseVersion: mine.version,
          changes: [{ target: 'structural', key: 'lever_overlap', member, value: { label: 'x', attrs, sort: 0, active: true } }],
        }),
      });
    expect((await write('L10,L11', { factor: 2 })).status).toBeGreaterThanOrEqual(400);
    expect((await write('L10', { factor: 0.5 })).status).toBeGreaterThanOrEqual(400);
    const ok = await write('L10,L11', { factor: 0.9 });
    expect(ok.status, await ok.clone().text()).toBe(200);
    expect(pair(await parsed(await get(readPath(C()))), 'L10', 'L11').factor).toBe(0.9);
  });
});
