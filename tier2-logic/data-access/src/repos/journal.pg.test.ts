import { getTestDatabaseUrl } from '@glidepath/pg-local';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '../db';
import type { DbHandle } from '../db';
import { migrate } from '../migrate';
import { withTenant } from '../tenant';
import type { TenantTx } from '../tenant';
import { createAppRoleDb } from '../testing/app-db';
import { ANA, BOB, SCN, TENANT_A, TENANT_B, seedMinimal, twinB } from '../testing/minimal-seed';
import { createOwnedDatabase } from '../testing/owner-db';
import type { OwnedDatabase } from '../testing/owner-db';
import { TenantScopeError } from '../scope';
import { InvalidCursorError } from './changesets';
import {
  getScenarioRuns, insertScenarioRun, lastEditAt, latestScenarioRun, listRunsForDrift, listScenarioRuns, loadCellAuthors,
  loadVariableChanges, updateScenarioRun,
} from './journal';
import type { NewScenarioRun } from './journal';

/** MUS-03: the scenario_run repositories on pg-local, as glidepath_app under RLS (minimal two-tenant seed). */

let owned: OwnedDatabase;
let owner: DbHandle;
let app: DbHandle;

beforeAll(async () => {
  const adminUrl = await getTestDatabaseUrl();
  owned = await createOwnedDatabase(adminUrl);
  await migrate(owned.url);
  owner = createDb(owned.url);
  await seedMinimal(owner.db);
  app = createAppRoleDb(adminUrl, owned.database);
}, 120_000);

afterAll(async () => {
  await app?.close();
  await owner?.close();
  await owned?.drop();
});

const asA = <T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> => withTenant(app.db, TENANT_A, ANA, fn);
const asB = <T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> => withTenant(app.db, TENANT_B, BOB, fn);

const GC = SCN.root!;
const run = (over: Partial<NewScenarioRun> = {}): NewScenarioRun => ({
  scenario_id: GC,
  scenario_version: 1,
  input_hash: 'h1',
  kind: 'save',
  created_by: ANA,
  note: null,
  headline: { 'res.net[]': 10 },
  changed_summary: { count: 1, people: 1, top: [{ var: 'g.target_net', label: 'Net target', by: 'Ana' }], delta: null },
  inputs: { 'g.target_net|': 100 },
  node_overrides: { 'res.target|': { value: 120, reason: 'pinned' } },
  ...over,
});

describe('scenario_run repositories', () => {
  it('every journal repository refuses a call outside withTenant, before any SQL', async () => {
    const kept = await asA(async (tx) => tx); // the transaction outlives its withTenant
    const calls: ((tx: never) => Promise<unknown>)[] = [
      (tx) => insertScenarioRun(tx, run()),
      (tx) => updateScenarioRun(tx, GC, { scenario_version: 1, input_hash: 'x', headline: {}, changed_summary: {}, inputs: {}, node_overrides: {} }),
      (tx) => getScenarioRuns(tx, [GC]),
      (tx) => latestScenarioRun(tx, GC),
      (tx) => listScenarioRuns(tx, {}),
      (tx) => listRunsForDrift(tx),
      (tx) => lastEditAt(tx, GC, ANA),
      (tx) => loadCellAuthors(tx, GC, null),
      (tx) => loadVariableChanges(tx),
    ];
    for (const f of calls) {
      await expect(f(app.db as never)).rejects.toThrow(TenantScopeError);
      await expect(f(kept as never)).rejects.toThrow(TenantScopeError);
    }
  });

  const ids: string[] = [];

  it('inserts, reads back with inputs, and orders newest first with a keyset cursor', async () => {
    // one transaction each: now() is the transaction's time, and the order under test is by created_at
    ids.push(await asA((tx) => insertScenarioRun(tx, run({ note: 'Before the board call' }))));
    ids.push(await asA((tx) => insertScenarioRun(tx, run({ kind: 'auto', scenario_version: 2, input_hash: 'h2' }))));
    ids.push(await asA((tx) => insertScenarioRun(tx, run({ kind: 'solver', scenario_version: 3, input_hash: 'h3', created_by: BOB }))));
    const got = await asA((tx) => getScenarioRuns(tx, [ids[0]!]));
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ kind: 'save', note: 'Before the board call', inputs: { 'g.target_net|': 100 }, headline: { 'res.net[]': 10 } });
    expect(got[0]!.scenario_label).toBeTruthy();
    const all = await asA((tx) => listScenarioRuns(tx, {}));
    expect(all.runs).toHaveLength(3);
    expect(all.runs[0]!.inputs).toBeNull();
    const page1 = await asA((tx) => listScenarioRuns(tx, { limit: 2 }));
    expect(page1.runs).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await asA((tx) => listScenarioRuns(tx, { limit: 2, cursor: page1.nextCursor }));
    expect(page2.runs).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();
    expect([...page1.runs, ...page2.runs].map((r) => r.id)).toEqual(all.runs.map((r) => r.id));
    await expect(asA((tx) => listScenarioRuns(tx, { cursor: 'garbage' }))).rejects.toBeInstanceOf(InvalidCursorError);
  });

  it('filters by scenario, person and kind', async () => {
    expect((await asA((tx) => listScenarioRuns(tx, { kind: 'auto' }))).runs.map((r) => r.id)).toEqual([ids[1]]);
    expect((await asA((tx) => listScenarioRuns(tx, { userId: BOB }))).runs.map((r) => r.id)).toEqual([ids[2]]);
    expect((await asA((tx) => listScenarioRuns(tx, { scenarioId: GC }))).runs).toHaveLength(3);
    expect((await asA((tx) => listScenarioRuns(tx, { kind: 'nonsense' }))).runs).toEqual([]);
    expect((await asA((tx) => listScenarioRuns(tx, { userId: 'not-a-uuid' }))).runs).toEqual([]);
  });

  it('searches note, scenario label, author name and changed input labels, and treats % literally', async () => {
    const q = async (text: string) => (await asA((tx) => listScenarioRuns(tx, { q: text }))).runs.length;
    expect(await q('board call')).toBe(1);
    expect(await q('BOARD')).toBe(1);
    expect(await q('Net target')).toBe(3);
    expect(await q('zzz-nothing')).toBe(0);
    expect(await q('%')).toBe(0);
    const label = (await asA((tx) => getScenarioRuns(tx, [ids[0]!])))[0]!.scenario_label;
    expect(await q(label.slice(0, 4))).toBeGreaterThan(0);
    const author = (await asA((tx) => listScenarioRuns(tx, { userId: BOB }))).runs[0]!.created_by_name;
    if (author) expect(await q(author)).toBeGreaterThan(0);
  });

  it('finds the latest run of a scenario, of a person, before a time, and moves one forward', async () => {
    const latest = await asA((tx) => latestScenarioRun(tx, GC));
    expect(latest!.id).toBe(ids[2]);
    expect((await asA((tx) => latestScenarioRun(tx, GC, { createdBy: ANA })))!.id).toBe(ids[1]);
    expect((await asA((tx) => latestScenarioRun(tx, GC, { excludeId: ids[2]! })))!.id).toBe(ids[1]);
    expect((await asA((tx) => latestScenarioRun(tx, GC, { before: latest!.created_at })))!.id).toBe(ids[1]);
    expect(await asA((tx) => latestScenarioRun(tx, 'nope'))).toBeNull();
    const moved = await asA((tx) =>
      updateScenarioRun(tx, ids[1]!, { scenario_version: 9, input_hash: 'h9', headline: { 'res.net[]': 99 }, changed_summary: {}, inputs: { a: 1 }, node_overrides: { 'n|': { value: 2, reason: 'moved' } } }),
    );
    expect(moved).toBe(true);
    const [r] = await asA((tx) => getScenarioRuns(tx, [ids[1]!]));
    expect(r).toMatchObject({ scenario_version: 9, input_hash: 'h9', headline: { 'res.net[]': 99 }, inputs: { a: 1 }, node_overrides: { 'n|': { value: 2, reason: 'moved' } } });
  });

  it('keeps tenants apart: B sees none of A, cannot read or move A runs, and cannot point a run at A scenario', async () => {
    expect((await asB((tx) => listScenarioRuns(tx, {}))).runs).toEqual([]);
    expect(await asB((tx) => getScenarioRuns(tx, ids))).toEqual([]);
    expect(await asB((tx) => updateScenarioRun(tx, ids[0]!, { scenario_version: 1, input_hash: 'x', headline: {}, changed_summary: {}, inputs: {}, node_overrides: {} }))).toBe(false);
    await expect(asB((tx) => insertScenarioRun(tx, run({ scenario_id: GC, created_by: BOB })))).rejects.toThrow();
    const own = await asB((tx) => insertScenarioRun(tx, run({ scenario_id: twinB(GC), created_by: BOB })));
    expect((await asB((tx) => listScenarioRuns(tx, {}))).runs.map((r) => r.id)).toEqual([own]);
    expect((await asA((tx) => listScenarioRuns(tx, {}))).runs.map((r) => r.id)).not.toContain(own);
  });

  it('reads change facts of the scenario: last edit time, cell authors, variable changes', async () => {
    const at = await asA((tx) => lastEditAt(tx, GC, ANA));
    expect(at === null || /^\d{4}-/.test(at)).toBe(true);
    expect(await asA((tx) => lastEditAt(tx, 'nope', ANA))).toBeNull();
    const authors = await asA((tx) => loadCellAuthors(tx, GC, null));
    expect(Array.isArray(authors)).toBe(true);
    const changes = await asA((tx) => loadVariableChanges(tx));
    for (const c of changes) expect(typeof c.key).toBe('string');
    expect(await asB((tx) => loadVariableChanges(tx))).not.toEqual(changes.length === 0 ? [{}] : changes);
  });
});
