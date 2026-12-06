import { CapacityView, PROBLEM_CONTENT_TYPE, UserId, capacityRoutes } from '@glidepath/api-contract';
import type { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app';
import type { AppEnv } from '../../app/tenant';
import { captureLogger } from '../../app/testing/fixtures';
import { specBundleFromDir } from '../read/spec-source';
import { AA_ID, ANA, BOB, CAROL, MINE, ZZ_SCENARIO, asUser, presetId, startAaDatabase } from '../read/testing/aa-db';
import type { AaDatabase } from '../read/testing/aa-db';

/** CAP-01 acceptance on the seeded AA tenant (pg-local, app role, RLS on): ANA owner, BOB editor of zz only. */
const VIC = '00000000-0000-4000-8000-0000000000e5';
let env: AaDatabase;
let app: Hono<AppEnv>;

const json = (h: Record<string, string>) => ({ ...h, 'content-type': 'application/json' });
const q = (scenario?: string | null) => (scenario === undefined || scenario === null ? '' : `?scenarioId=${scenario}`);
const readPath = (scenario?: string, tenant = 'aa') => `${capacityRoutes.capacityRead.path.replace(':tenant', tenant)}${q(scenario)}`;
const rolePath = (role: string, scenario?: string | null, tenant = 'aa') =>
  `${capacityRoutes.capacityRoleSet.path.replace(':tenant', tenant).replace(':role', role)}${q(scenario)}`;
const leverPath = (lever: string, scenario?: string, tenant = 'aa') =>
  `${capacityRoutes.capacityDemandSet.path.replace(':tenant', tenant).replace(':lever', lever)}${q(scenario)}`;
const C = () => presetId('C');
const get = (path: string, who = ANA) => app.request(path, { headers: asUser(who).headers });
const putRole = (role: string, body: unknown, who = ANA, scenario: string | null = C(), tenant = 'aa') =>
  app.request(rolePath(role, scenario, tenant), { method: 'PUT', headers: json(asUser(who).headers), body: JSON.stringify(body) });
const delRole = (role: string, who = ANA) => app.request(rolePath(role, C()), { method: 'DELETE', headers: asUser(who).headers });
const putLever = (lever: string, body: unknown, who = ANA, scenario: string | undefined = C()) =>
  app.request(leverPath(lever, scenario), { method: 'PUT', headers: json(asUser(who).headers), body: JSON.stringify(body) });

async function parsed(res: Response): Promise<CapacityView> {
  expect(res.status, await res.clone().text()).toBe(200);
  return CapacityView.parse(await res.json());
}
const flat = (x: number) => new Array<number>(12).fill(x);
const role = (v: CapacityView, id: string) => v.roles.find((r) => r.id === id)!;
const loadOf = (v: CapacityView, id: string) => v.load.find((r) => r.role === id)!;
const countChanges = async (): Promise<number> =>
  env.database.withClient(async (c) => {
    await c.query('begin');
    try {
      await c.query(`select set_config('app.tenant_id', $1, true)`, [AA_ID]);
      const r = await c.query<{ n: string }>(`select count(*) n from change where target = 'dimension_member' and key in ('capacity_role', 'lever_demand')`);
      return Number(r.rows[0]!.n);
    } finally {
      await c.query('rollback');
    }
  });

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

describe('GET capacity', () => {
  it('scenario C on the illustrative defaults: three roles, a profile and a start per lever, the load by role and month', async () => {
    const v = await parsed(await get(readPath(C())));
    expect(v.scenarioId).toBe(C());
    expect(v.months).toHaveLength(12);
    expect(v.months[0]).toBe('Jan');
    expect(v.roles.map((r) => r.id)).toEqual(['architects', 'sourcing', 'change_pmo']);
    expect(v.roles.every((r) => r.source === 'default')).toBe(true);
    expect(role(v, 'architects').available[0]).toBe(6);
    expect(role(v, 'architects').available[7]).toBe(4.5);
    expect(v.levers).toHaveLength(17);
    const l = v.levers.find((x) => x.lever === 'L01')!;
    expect(l.on).toBe(true);
    expect(l.start).toBeGreaterThanOrEqual(1);
    expect(l.profile.find((p) => p.role === 'sourcing')).toMatchObject({ total: 6, months: 4, lag: 0, source: 'default' });
    // the by-lever load adds up to the role's load
    const arch = loadOf(v, 'architects');
    expect(arch.byLever.length).toBeLessThanOrEqual(6);
    arch.load.forEach((x, i) => expect(x).toBeCloseTo(arch.byLever.reduce((s, b) => s + b.load[i]!, 0) + arch.other[i]!, 9));
    for (const o of v.over) expect(o.load).toBeGreaterThan(o.available);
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

describe('writes (last: they change the tenant)', () => {
  it('the first role write copies the default calendar into tenant rows in one changeset; the edit shows, the others stay', async () => {
    const n0 = await countChanges();
    const v = await parsed(await putRole('architects', { fte: flat(1) }));
    expect(await countChanges()).toBe(n0 + 3); // one changeset, three rows (architects, sourcing, change_pmo)
    expect(v.roles.map((r) => r.source)).toEqual(['tenant', 'tenant', 'tenant']);
    expect(role(v, 'architects').available).toEqual(flat(1));
    expect(role(v, 'sourcing').available[0]).toBe(5);
    expect(v.over.some((o) => o.role === 'architects')).toBe(true);
    // the calendar is tenant-wide: another scenario sees it
    expect(role(await parsed(await get(readPath(presetId('D')))), 'architects').available).toEqual(flat(1));
    // the same write again writes nothing
    await parsed(await putRole('architects', { fte: flat(1) }));
    expect(await countChanges()).toBe(n0 + 3);
  });

  it('a lever demand is set, partially patched from what it had, and reset to the default', async () => {
    const n0 = await countChanges();
    const v = await parsed(await putLever('L01', { role: 'sourcing', total: 12 }));
    expect(await countChanges()).toBe(n0 + 1);
    expect(v.levers.find((x) => x.lever === 'L01')!.profile.find((p) => p.role === 'sourcing')).toMatchObject({ total: 12, months: 4, lag: 0, source: 'tenant' });
    const lag = await parsed(await putLever('L01', { role: 'sourcing', lag: 2 }));
    expect(lag.levers.find((x) => x.lever === 'L01')!.profile.find((p) => p.role === 'sourcing')).toMatchObject({ total: 12, months: 4, lag: 2 });
    const reset = await parsed(await putLever('L01', { role: 'sourcing', reset: true }));
    expect(reset.levers.find((x) => x.lever === 'L01')!.profile.find((p) => p.role === 'sourcing')).toMatchObject({ total: 6, source: 'default' });
    await parsed(await putLever('L01', { role: 'sourcing', reset: true }));
    expect(await countChanges()).toBe(n0 + 3);
  });

  it('a new role is created, a role is deleted, and the load follows', async () => {
    const created = await parsed(await putRole('qa', { label: 'QA leads', fte: flat(2) }));
    expect(role(created, 'qa')).toMatchObject({ label: 'QA leads', source: 'tenant' });
    expect(created.levers.some((l) => l.profile.some((p) => p.role === 'qa'))).toBe(false);
    const gone = await parsed(await delRole('qa'));
    expect(gone.roles.map((r) => r.id)).toEqual(['architects', 'sourcing', 'change_pmo']);
    expect((await delRole('nope')).status).toBe(404);
  });

  it('refuses an fte of 11 months or a negative one, a bad role id, demand with months 0 (422); unknown lever or role (404); a viewer (403); a non-member (404)', async () => {
    expect((await putRole('architects', { fte: flat(1).slice(1) })).status).toBe(422);
    expect((await putRole('architects', { fte: [...flat(1).slice(1), -1] })).status).toBe(422);
    expect((await putRole('Bad Role', { fte: flat(1) })).status).toBe(422);
    expect((await putRole('architects', { fte: flat(1) }, ANA, null)).status).toBe(422);
    expect((await putLever('L01', { role: 'sourcing', months: 0 })).status).toBe(422);
    expect((await putLever('L99', { role: 'sourcing', total: 1 })).status).toBe(404);
    expect((await putLever('L01', { role: 'nope', total: 1 })).status).toBe(404);
    expect((await putRole('architects', { fte: flat(1) }, VIC)).status).toBe(403);
    expect((await putRole('architects', { fte: flat(1) }, BOB)).status).toBe(404);
    expect((await putRole('architects', { fte: flat(1) }, BOB, C(), 'zz')).status).toBeLessThan(500);
  });

  it('the generic changeset route refuses an invalid capacity row (VR04)', async () => {
    const scenarios = (await (await get('/api/t/aa/scenarios')).json()) as { scenarios: { id: string; version: number }[] };
    const mine = scenarios.scenarios.find((s) => s.id === MINE)!;
    const write = (key: string, member: string, attrs: Record<string, unknown>) =>
      app.request('/api/t/aa/changesets', {
        method: 'POST',
        headers: json(asUser(ANA).headers),
        body: JSON.stringify({ scenarioId: MINE, baseVersion: mine.version, changes: [{ target: 'structural', key, member, value: { label: 'x', attrs, sort: 0, active: true } }] }),
      });
    expect((await write('capacity_role', 'ops', { label: 'Ops', fte: flat(1).slice(1) })).status).toBeGreaterThanOrEqual(400);
    expect((await write('lever_demand', 'L02', { profile: { architects: { total: 1, months: 0, lag: 0 } } })).status).toBeGreaterThanOrEqual(400);
  });
});
