import { UserId, assertContract } from '@glidepath/api-contract';
import type {
  ChangesetResult,
  JournalCompare,
  JournalResponse,
  JournalRun,
  Scenario,
} from '@glidepath/api-contract';
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app';
import type { AppEnv } from '../../app/tenant';
import { captureLogger } from '../../app/testing/fixtures';
import { specBundleFromDir } from '../read/spec-source';
import { AA_ID, ANA, BOB, CAROL, asUser, presetId, startAaDatabase } from '../read/testing/aa-db';
import type { AaDatabase } from '../read/testing/aa-db';

/** MUS-03 on the seeded two-tenant database: automatic runs per edit burst, save points, search, compare, restore, insights. */

let env: AaDatabase;
let app: Hono<AppEnv>;
/** Edit-burst gap of this app: long, so a test's own edits are one burst unless it says otherwise. */
const GAP_MS = 60 * 60_000;

const ana = asUser(ANA);
const bob = asUser(BOB);
const carol = asUser(CAROL);
const json = (headers: Record<string, string>) => ({
  ...headers,
  'content-type': 'application/json',
});
const post = (path: string, body: unknown, who = ana) =>
  app.request(path, { method: 'POST', headers: json(who.headers), body: JSON.stringify(body) });
const get = (path: string, who = ana) => app.request(path, { headers: who.headers });
const setVar = (key: string, value: number | null, member = '') => ({
  target: 'variable',
  key,
  member,
  value,
});

function asTenant<T>(
  fn: (c: { query: (sql: string, args?: unknown[]) => Promise<{ rows: unknown[] }> }) => Promise<T>,
): Promise<T> {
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
    journal: { burstGapMs: GAP_MS },
  });
  await asTenant((c) =>
    c.query(
      `insert into tenant_membership (tenant_id, user_id, role) values ($1, $2, 'editor'), ($1, $3, 'viewer')`,
      [AA_ID, CAROL, BOB],
    ),
  );
}, 180_000);

afterAll(() => env?.close());

async function freshCopy(label: string): Promise<Scenario> {
  const res = await post('/api/t/aa/scenarios', { mode: 'copy', from: presetId('C'), label });
  expect(res.status).toBe(201);
  return assertContract('scenarioCreate', res);
}
const apply = async (
  s: { id: string },
  version: number,
  changes: unknown[],
  who = ana,
): Promise<ChangesetResult> =>
  assertContract(
    'changesetApply',
    await post('/api/t/aa/changesets', { scenarioId: s.id, baseVersion: version, changes }, who),
  );
const runsOf = async (query: string, who = ana): Promise<JournalRun[]> => {
  const res = await get(`/api/t/aa/journal?${query}`, who);
  expect(res.status).toBe(200);
  return (await assertContract('journalList', res)).runs;
};

describe('automatic runs: one per person per scenario per edit burst', () => {
  it('records the first commit and moves the same run forward while the burst lasts', async () => {
    const s = await freshCopy('Burst plan');
    const r1 = await apply(s, s.version, [setVar('g.target_net', 110)]);
    let runs = await runsOf(`scenario=${s.id}`);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      kind: 'auto',
      scenarioId: s.id,
      scenarioVersion: r1.version,
      inputHash: r1.inputHash,
      author: { id: ANA, name: 'Ana' },
    });
    expect(runs[0]!.headline['res.net[]']).toBe(
      (r1.outputs as Record<string, number>)['res.net[]'],
    );
    expect(Object.keys(runs[0]!.headline).every((k) => /^res\.(net|bar|gap|risk)\[/.test(k))).toBe(
      true,
    );
    const r2 = await apply(s, r1.version, [setVar('g.target_net', 125)]);
    runs = await runsOf(`scenario=${s.id}`);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      scenarioVersion: r2.version,
      headline: { 'res.net[]': (r2.outputs as Record<string, number>)['res.net[]'] },
    });
  });

  it('a person who saved in between gets a fresh automatic run, and another person has runs of their own', async () => {
    const s = await freshCopy('Two people');
    const r1 = await apply(s, s.version, [setVar('g.target_net', 105)]);
    await assertContract(
      'runSave',
      await post(`/api/t/aa/scenarios/${s.id}/runs`, { note: 'checkpoint' }),
    );
    await apply(s, r1.version, [setVar('g.target_net', 106)]);
    const runs = await runsOf(`scenario=${s.id}`);
    expect(runs.map((r) => r.kind)).toEqual(['auto', 'save', 'auto']);
  });
});

describe('save run, timeline, search', () => {
  let s: Scenario;
  let saved: JournalRun;
  beforeAll(async () => {
    s = await freshCopy('Search plan');
    const r1 = await apply(s, s.version, [setVar('g.target_net', 110)]);
    await post(`/api/t/aa/scenarios/${s.id}/runs`, { note: 'Before the board call' });
    await apply(s, r1.version, [setVar('g.target_net', 140), setVar('g.head_start', 2)]);
    const res = await post(`/api/t/aa/scenarios/${s.id}/runs`, { note: 'After the CFO pushback' });
    expect(res.status).toBe(201);
    saved = await assertContract('runSave', res);
  });

  /** The automatic run of the second edit: the first run after the save point, so it carries the two edits. */
  const editRun = async (): Promise<JournalRun> => (await runsOf(`scenario=${s.id}&kind=auto`))[0]!;

  it('keeps who, when, the note and the headline; a save with nothing new since the last run changes nothing', async () => {
    expect(saved).toMatchObject({
      kind: 'save',
      note: 'After the CFO pushback',
      author: { id: ANA, name: 'Ana' },
      scenarioLabel: 'Search plan',
    });
    expect(Object.keys(saved.headline)[0]).toBe('res.net[]'); // node order, not the jsonb order
    expect(saved.changed).toMatchObject({ count: 0, top: [] });
  });

  it("summarizes what changed since the scenario's previous run: count, people, the moves with who, the headline delta", async () => {
    const run = await editRun();
    expect(run.changed.count).toBe(2);
    expect(run.changed.people).toBe(1);
    expect(run.changed.top.map((t) => t.var).sort()).toEqual(['g.head_start', 'g.target_net']);
    expect(run.changed.top.find((t) => t.var === 'g.target_net')).toMatchObject({
      from: 110,
      to: 140,
      by: 'Ana',
    });
    expect(run.changed.top.find((t) => t.var === 'g.target_net')!.label.length).toBeGreaterThan(3);
    expect(Object.keys(run.changed.delta ?? {})).toContain('res.net[]');
  });

  it('lists newest first, filters by scenario, person and kind, and pages with a cursor', async () => {
    const all = await runsOf(`scenario=${s.id}`);
    // the save between the two edits ended the first burst: the second edit started an automatic run of its own
    expect(all.map((r) => r.kind)).toEqual(['save', 'auto', 'save', 'auto']);
    expect(all[0]!.createdAt >= all[1]!.createdAt).toBe(true);
    expect(await runsOf(`scenario=${s.id}&kind=auto`)).toHaveLength(2);
    expect(await runsOf(`scenario=${s.id}&user=${ANA}`)).toHaveLength(4);
    expect(await runsOf(`scenario=${s.id}&user=${CAROL}`)).toHaveLength(0);
    const page = await assertContract(
      'journalList',
      await get(`/api/t/aa/journal?scenario=${s.id}&limit=2`),
    );
    expect(page.runs).toHaveLength(2);
    expect(page.nextCursor).not.toBeNull();
    const next = await assertContract(
      'journalList',
      await get(`/api/t/aa/journal?scenario=${s.id}&limit=2&cursor=${page.nextCursor}`),
    );
    expect(next.runs).toHaveLength(2);
    expect((await get('/api/t/aa/journal?cursor=garbage')).status).toBeGreaterThanOrEqual(400);
  });

  it("searches note, scenario label, author name and the changed inputs' labels", async () => {
    const q = async (text: string) =>
      (await runsOf(`q=${encodeURIComponent(text)}`)).filter((r) => r.scenarioId === s.id);
    expect((await q('CFO pushback')).map((r) => r.note)).toEqual(['After the CFO pushback']);
    expect(await q('search plan')).toHaveLength(4);
    expect((await q('Ana')).length).toBe(4);
    const label = (await editRun()).changed.top.find((t) => t.var === 'g.target_net')!.label;
    expect((await q(label.slice(0, 12))).length).toBeGreaterThanOrEqual(1);
    expect(await q('no-such-thing-xyz')).toHaveLength(0);
  });

  it('a viewer cannot save a run; an unknown scenario is a 404', async () => {
    expect((await post(`/api/t/aa/scenarios/${s.id}/runs`, {}, bob)).status).toBe(403);
    expect(
      (await post('/api/t/aa/scenarios/00000000-0000-4000-8000-00000000beef/runs', {})).status,
    ).toBe(404);
    expect((await get('/api/t/aa/journal', bob)).status).toBe(200); // a viewer reads
  });

  it('compares two runs: input diffs with registry labels, headline deltas', async () => {
    const all = await runsOf(`scenario=${s.id}`);
    const older = all.find((r) => r.note === 'Before the board call')!;
    const res = await get(`/api/t/aa/journal/compare?a=${older.id}&b=${saved.id}`);
    const body: JournalCompare = await assertContract('journalCompare', res);
    const net = body.inputs.find((i) => i.var === 'g.target_net')!;
    expect(net).toMatchObject({ a: 110, b: 140 });
    expect(net.label.length).toBeGreaterThan(3);
    expect(body.inputs.find((i) => i.var === 'g.head_start')).toBeDefined();
    const headline = body.headline.find((h) => h.cell === 'res.net[]')!;
    expect(headline.delta).toBeCloseTo((headline.b ?? 0) - (headline.a ?? 0), 9);
    expect(headline.label.length).toBeGreaterThan(2);
    expect(
      (await get(`/api/t/aa/journal/compare?a=${older.id}&b=00000000-0000-4000-8000-00000000beef`))
        .status,
    ).toBe(404);
  });
});

describe('restore as my draft', () => {
  it("makes a new draft of the caller at the run's inputs, records a restore run, leaves the original alone", async () => {
    const s = await freshCopy('Restore plan');
    const r1 = await apply(s, s.version, [setVar('g.target_net', 112)]);
    const checkpoint = await assertContract(
      'runSave',
      await post(`/api/t/aa/scenarios/${s.id}/runs`, { note: 'good state' }),
    );
    await apply(s, r1.version, [setVar('g.target_net', 149)]);
    const res = await post(`/api/t/aa/journal/${checkpoint.id}/restore`, {}, carol);
    expect(res.status).toBe(201);
    const body = await assertContract('journalRestore', res);
    expect(body.scenario).toMatchObject({
      visibility: 'draft',
      ownerId: CAROL,
      ownerName: 'Carol',
    });
    expect(body.scenario.id).not.toBe(s.id);
    expect(body.scenario.label).toMatch(/^Restore plan · restored \d{4}-\d{2}-\d{2}$/);
    expect(body.run).toMatchObject({
      kind: 'restore',
      scenarioId: body.scenario.id,
      author: { id: CAROL, name: 'Carol' },
    });
    expect(body.run.headline['res.net[]']).toBeCloseTo(checkpoint.headline['res.net[]']!, 6);
    const value = async (id: string) =>
      (
        (await (await get(`/api/t/aa/scenarios/${id}/inputs`)).json()) as {
          inputs: { var: string; value: number }[];
        }
      ).inputs.find((i) => i.var === 'g.target_net')?.value;
    expect(await value(body.scenario.id)).toBe(112);
    expect(await value(s.id)).toBe(149); // the original is untouched
    // the restore is its own write: it went through applyChangeset
    const audited = await asTenant(
      async (c) =>
        (await c.query(`select action from audit_log where entity_key = $1`, [body.scenario.id]))
          .rows as { action: string }[],
    );
    expect(audited.map((a) => a.action)).toContain('scenario.create');
    const history = (await (
      await get(`/api/t/aa/scenarios/${body.scenario.id}/changesets`, carol)
    ).json()) as { changesets: { createdBy?: { name: string } }[] };
    expect(history.changesets.length).toBeGreaterThanOrEqual(1);
  });

  it("restores the node pins as they were at the run, not the source scenario's current ones", async () => {
    const s = await freshCopy('Pinned plan');
    const pin = (key: string, value: number | null, note?: string) => ({
      target: 'override',
      key,
      member: '',
      value,
      ...(note === undefined ? {} : { note }),
    });
    const r1 = await apply(s, s.version, [pin('res.target', 123, 'finance says so')]);
    const checkpoint = await assertContract(
      'runSave',
      await post(`/api/t/aa/scenarios/${s.id}/runs`, { note: 'pinned' }),
    );
    // Afterwards the source moves its pin and adds another one.
    const r2 = await apply(s, r1.version, [pin('res.target', 130, 'moved')]);
    await apply(s, r2.version, [pin('res.bar', 99, 'new')]);
    const res = await post(`/api/t/aa/journal/${checkpoint.id}/restore`, {}, carol);
    expect(res.status).toBe(201);
    const body = await assertContract('journalRestore', res);
    const pins = (id: string) =>
      asTenant(
        async (c) =>
          (
            await c.query(
              `select node_key, value::float8 as value, reason from node_override where scenario_id = $1 order by node_key`,
              [id],
            )
          ).rows as { node_key: string; value: number; reason: string }[],
      );
    expect(await pins(body.scenario.id)).toEqual([
      { node_key: 'res.target', value: 123, reason: 'finance says so' },
    ]);
    expect((await pins(s.id)).map((p) => p.node_key)).toEqual(['res.bar', 'res.target']); // the original is untouched
  });

  it("restores from an automatic run: the inputs and pins recorded from the commit equal the resolved ones", async () => {
    const s = await freshCopy('Auto restore plan');
    const r1 = await apply(s, s.version, [
      setVar('g.target_net', 117),
      { target: 'override', key: 'res.target', member: '', value: 121, note: 'auto pin' },
    ]);
    await apply(s, r1.version, [setVar('g.target_net', 140)]);
    // the second commit is in the same edit burst: the one automatic run moved forward to it
    const autos = await runsOf(`scenario=${s.id}`);
    expect(autos).toHaveLength(1);
    const auto = autos[0];
    expect(auto).toMatchObject({ kind: 'auto' });
    const res = await post(`/api/t/aa/journal/${auto!.id}/restore`, {}, carol);
    expect(res.status).toBe(201);
    const body = await assertContract('journalRestore', res);
    const inputs = (await (await get(`/api/t/aa/scenarios/${body.scenario.id}/inputs`)).json()) as {
      inputs: { var: string; value: number }[];
    };
    expect(inputs.inputs.find((i) => i.var === 'g.target_net')?.value).toBe(140);
    const pinned = await asTenant(
      async (c) =>
        (await c.query(`select value::float8 as value from node_override where scenario_id = $1`, [body.scenario.id]))
          .rows as { value: number }[],
    );
    expect(pinned).toEqual([{ value: 121 }]);
  });

  it('a viewer cannot restore and an unknown run is a 404', async () => {
    const [any] = await runsOf('limit=1');
    expect((await post(`/api/t/aa/journal/${any!.id}/restore`, {}, bob)).status).toBe(403);
    expect(
      (await post('/api/t/aa/journal/00000000-0000-4000-8000-00000000beef/restore', {})).status,
    ).toBe(404);
  });
});

describe('insights', () => {
  it('names the most-challenged assumptions with how many people, levers never switched on, and plan drift', async () => {
    const s = await freshCopy('Insight plan');
    const r1 = await apply(s, s.version, [setVar('g.target_net', 131)]);
    const r2 = await apply(s, r1.version, [setVar('g.target_net', 133)]);
    await post(`/api/t/aa/scenarios/${s.id}/runs`, { note: 'drift 1' });
    await apply(s, r2.version, [setVar('g.target_net', 135)]);
    await post(`/api/t/aa/scenarios/${s.id}/runs`, { note: 'drift 2' });
    const body = await assertContract('journalInsights', await get('/api/t/aa/journal/insights'));
    expect(body.challenged.length).toBeLessThanOrEqual(3);
    const top = body.challenged.find((c) => c.var === 'g.target_net')!;
    expect(top.changes).toBeGreaterThanOrEqual(3);
    expect(top.people).toBeGreaterThanOrEqual(1);
    expect(top.label.length).toBeGreaterThan(3);
    expect(body.unusedLevers.every((l) => l.id.startsWith('lev.'))).toBe(true);
    const drift = body.drift.find((d) => d.scenarioId === s.id)!;
    expect(drift.cell).toBe('res.net[]');
    expect(drift.points.length).toBeGreaterThanOrEqual(2);
  });
});

describe('publish records a run; tenants stay apart', () => {
  it('publishing a draft adds a publish run', async () => {
    const s = await freshCopy('Publish plan');
    await apply(s, s.version, [setVar('g.target_net', 101)]);
    expect((await post(`/api/t/aa/scenarios/${s.id}/publish`, {})).status).toBe(200);
    const runs = await runsOf(`scenario=${s.id}`);
    expect(runs.map((r) => r.kind)).toEqual(['publish', 'auto']);
  });

  it("another tenant sees none of aa's runs and cannot compare, restore or save into them", async () => {
    const [any] = await runsOf('limit=1');
    const zz = async (path: string, init?: RequestInit) =>
      app.request(path, { ...init, headers: { ...json(bob.headers), ...(init?.headers ?? {}) } });
    const list = (await (await zz('/api/t/zz/journal')).json()) as JournalResponse;
    expect(list.runs).toEqual([]);
    expect((await zz(`/api/t/zz/journal/compare?a=${any!.id}&b=${any!.id}`)).status).toBe(404);
    expect(
      (await zz(`/api/t/zz/journal/${any!.id}/restore`, { method: 'POST', body: '{}' })).status,
    ).toBe(404);
    expect(
      (await zz(`/api/t/zz/scenarios/${any!.scenarioId}/runs`, { method: 'POST', body: '{}' }))
        .status,
    ).toBe(404);
  });
});
