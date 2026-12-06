import { describe, expect, it } from 'vitest';
import type { JournalPort, NewRunData, RecordableRun } from './journal';
import {
  autoRunAction,
  challengedAssumptions,
  diffHeadline,
  diffInputs,
  headlineMoves,
  headlineOf,
  inputKey,
  inputsSnapshot,
  leverGroups,
  planDrift,
  recordRun,
  restoreChanges,
  restoreOverrideChanges,
  overridesSnapshot,
  restoredLabel,
  summarizeRun,
  unusedLevers,
} from './journal';

describe('headline and snapshot', () => {
  it('keeps the cells of the named nodes in node order', () => {
    const out = { 'res.gap[]': -2, 'res.net[]': 5, 'lev.iy[L01]': 1, 'res.bar[]': 7 };
    expect(headlineOf(out, ['res.net', 'res.gap'])).toEqual({ 'res.net[]': 5, 'res.gap[]': -2 });
    expect(Object.keys(headlineOf(out, ['res.net', 'res.gap']))).toEqual([
      'res.net[]',
      'res.gap[]',
    ]);
  });
  it('a node the model lacks is absent', () => {
    expect(headlineOf({ 'x[]': 1 }, ['res.net'])).toEqual({});
  });
  it('snapshots rows by var and member', () => {
    expect(inputsSnapshot([{ var_key: 'hc.rate', member_key: 'pilots,fy27', value: 3 }])).toEqual({
      'hc.rate|pilots,fy27': 3,
    });
  });
});

describe('diffInputs and diffHeadline', () => {
  it('lists changed, added and removed cells in id order', () => {
    const a = { 'b.x|': 1, 'a.y|m': 2, 'c.z|': 3 };
    const b = { 'b.x|': 1, 'a.y|m': 5, 'd.w|': 9 };
    expect(diffInputs(a, b)).toEqual([
      { var: 'a.y', member: 'm', a: 2, b: 5 },
      { var: 'c.z', member: '', a: 3, b: null },
      { var: 'd.w', member: '', a: null, b: 9 },
    ]);
  });
  it('identical inputs differ nowhere', () =>
    expect(diffInputs({ 'a|': 1 }, { 'a|': 1 })).toEqual([]));
  it('headline deltas are b minus a, null for a missing side', () => {
    expect(
      diffHeadline({ 'res.net[]': 10, 'res.bar[]': 4 }, { 'res.net[]': 12.5, 'res.gap[]': 1 }),
    ).toEqual([
      { cell: 'res.net[]', a: 10, b: 12.5, delta: 2.5 },
      { cell: 'res.bar[]', a: 4, b: null, delta: null },
      { cell: 'res.gap[]', a: null, b: 1, delta: null },
    ]);
  });
  it('headline moves drop unchanged cells and are null for a first run', () => {
    expect(headlineMoves(null, { 'res.net[]': 1 })).toBeNull();
    expect(
      headlineMoves({ 'res.net[]': 1, 'res.bar[]': 2 }, { 'res.net[]': 3, 'res.bar[]': 2 }),
    ).toEqual({
      'res.net[]': 2,
    });
  });
});

describe('summarizeRun', () => {
  const base = {
    prevHeadline: { 'res.net[]': 10 },
    headline: { 'res.net[]': 12 },
    labelOf: (v: string) => `L:${v}`,
    byOf: (v: string) => (v === 'a.y' ? 'Ana' : v === 'b.x' ? 'Bob' : null),
  };
  it('counts changes, people, ranks the biggest relative moves and carries the delta', () => {
    const s = summarizeRun({
      ...base,
      prevInputs: { 'a.y|': 100, 'b.x|': 1, 'c.z|': 5 },
      inputs: { 'a.y|': 101, 'b.x|': 3, 'c.z|': 6 },
      top: 2,
    });
    expect(s.count).toBe(3);
    expect(s.people).toBe(2);
    expect(s.top.map((t) => t.var)).toEqual(['b.x', 'c.z']);
    expect(s.top[0]).toEqual({ var: 'b.x', member: '', label: 'L:b.x', from: 1, to: 3, by: 'Bob' });
    expect(s.delta).toEqual({ 'res.net[]': 2 });
  });
  it('a first run has nothing to compare', () => {
    const s = summarizeRun({
      ...base,
      prevInputs: null,
      prevHeadline: null,
      inputs: { 'a.y|': 1 },
    });
    expect(s).toEqual({ count: 0, people: 0, top: [], delta: null });
  });
});

describe('autoRunAction (edit bursts)', () => {
  const gapMs = 5 * 60_000;
  const t = (min: number): string => new Date(Date.UTC(2026, 11, 4, 10, min)).toISOString();
  it('the first commit ever inserts a run', () => {
    expect(autoRunAction({ priorEditAt: null, now: t(0), gapMs, latest: null })).toEqual({
      action: 'insert',
    });
  });
  it('a commit within the gap moves the burst run to the latest state', () => {
    expect(
      autoRunAction({ priorEditAt: t(0), now: t(4), gapMs, latest: { id: 'r1', kind: 'auto' } }),
    ).toEqual({
      action: 'update',
      id: 'r1',
    });
  });
  it('a commit after the gap starts a new burst', () => {
    expect(
      autoRunAction({ priorEditAt: t(0), now: t(6), gapMs, latest: { id: 'r1', kind: 'auto' } }),
    ).toEqual({
      action: 'insert',
    });
  });
  it('the gap itself still belongs to the burst', () => {
    expect(
      autoRunAction({ priorEditAt: t(0), now: t(5), gapMs, latest: { id: 'r1', kind: 'auto' } })
        .action,
    ).toBe('update');
  });
  it('a save inside the burst is never overwritten: the next commit inserts', () => {
    expect(
      autoRunAction({ priorEditAt: t(0), now: t(2), gapMs, latest: { id: 'r2', kind: 'save' } }),
    ).toEqual({
      action: 'insert',
    });
  });
});

describe('restore', () => {
  it('sets differing and missing cells and unsets cells only the scenario has', () => {
    expect(restoreChanges({ 'a|': 1, 'b|': 2, 'c|': 3 }, { 'a|': 1, 'b|': 9, 'd|m': 4 })).toEqual([
      { target: 'variable', key: 'b', member_key: '', op: 'set', new_value: 9 },
      { target: 'variable', key: 'c', member_key: '', op: 'unset', new_value: null },
      { target: 'variable', key: 'd', member_key: 'm', op: 'set', new_value: 4 },
    ]);
  });
  it('restores node pins as they were at the run: set what differs or is gone, unset what is new', () => {
    const at = overridesSnapshot([
      { node_key: 'n.a', member_key: '', value: 1, reason: 'first' },
      { node_key: 'n.b', member_key: 'm', value: 2, reason: 'same' },
    ]);
    const now = overridesSnapshot([
      { node_key: 'n.b', member_key: 'm', value: 2, reason: 'same' },
      { node_key: 'n.c', member_key: '', value: 7, reason: 'later' },
    ]);
    expect(at).toEqual({ 'n.a|': { value: 1, reason: 'first' }, 'n.b|m': { value: 2, reason: 'same' } });
    expect(restoreOverrideChanges(now, at)).toEqual([
      { target: 'override', key: 'n.a', member_key: '', op: 'set', new_value: 1, note: 'first' },
      { target: 'override', key: 'n.c', member_key: '', op: 'unset', new_value: null },
    ]);
    expect(restoreOverrideChanges(at, at)).toEqual([]);
  });
  it('labels the draft with the run date', () => {
    expect(restoredLabel('Plan C', '2026-12-04T10:00:00.000Z')).toBe(
      'Plan C · restored 2026-12-04',
    );
  });
});

describe('insights', () => {
  const defaults = { [inputKey('g.target_net', '')]: 100, [inputKey('lev.L01.cut', '')]: 0.1 };
  const fact = (v: string, to: number | null, userId: string) => ({
    scenarioId: 's',
    var: v,
    member: '',
    to,
    userId,
  });
  it('ranks cells by changes away from default and counts distinct people; back-to-default does not count', () => {
    const c = challengedAssumptions(
      [
        fact('g.target_net', 120, 'u1'),
        fact('g.target_net', 130, 'u2'),
        fact('g.target_net', 100, 'u2'),
        fact('lev.L01.cut', 0.2, 'u1'),
        fact('hc.us', 3, 'u1'),
        fact('hc.us', 4, 'u1'),
        fact('hc.us', null, 'u1'),
      ],
      defaults,
      2,
    );
    expect(c).toEqual([
      { var: 'g.target_net', member: '', changes: 2, people: 2 },
      { var: 'hc.us', member: '', changes: 2, people: 1 },
    ]);
  });
  it('derives levers from registry ids and lists those never changed away', () => {
    const levers = leverGroups(
      ['g.target_net', 'lev.L01.cut', 'lev.L01.rel', 'lev.L02.cut', 'lev.L03.pct'],
      (c) => (c === 'L02' ? 'Consulting' : undefined),
    );
    expect(levers).toEqual([
      { id: 'lev.L01', label: 'lev.L01' },
      { id: 'lev.L02', label: 'Consulting' },
      { id: 'lev.L03', label: 'lev.L03' },
    ]);
    expect(unusedLevers(levers, ['lev.L01.rel', 'g.target_net']).map((l) => l.id)).toEqual([
      'lev.L02',
      'lev.L03',
    ]);
  });
  it('plots the first headline cell per scenario, oldest first, needing two points', () => {
    const run = (scenarioId: string, at: string, net: number) => ({
      scenarioId,
      scenarioLabel: scenarioId.toUpperCase(),
      at,
      headline: { 'res.net[]': net },
    });
    const d = planDrift([
      run('a', '2026-12-03T00:00:00Z', 5),
      run('b', '2026-12-01T00:00:00Z', 1),
      run('a', '2026-12-01T00:00:00Z', 4),
      run('a', '2026-12-02T00:00:00Z', 6),
    ]);
    expect(d).toHaveLength(1);
    expect(d[0]!.points.map((p) => p.value)).toEqual([4, 6, 5]);
    expect(d[0]!.cell).toBe('res.net[]');
  });
});

/** An in-memory journal port: one scenario, the runs it has kept, and what it resolves to now. */
function memoryPort(state: {
  version: number;
  inputs: Record<string, number>;
  overrides?: Record<string, { value: number; reason: string }>;
  outputs: Record<string, number>;
  lastEdit: string | null;
}) {
  const runs: (RecordableRun & NewRunData)[] = [];
  let n = 0;
  const port: JournalPort = {
    scenarioVersion: (id) => Promise.resolve(id === 's1' ? state.version : null),
    resolvedState: () => Promise.resolve({ inputs: state.inputs, overrides: state.overrides ?? {} }),
    latestCalc: () => Promise.resolve({ inputHash: `h${state.version}`, outputs: state.outputs }),
    latestRun: (_id, f) =>
      Promise.resolve(
        [...runs]
          .reverse()
          .find(
            (r) =>
              (f?.createdBy === undefined || r.created_by === f.createdBy) &&
              (f?.before === undefined || r.created_at < f.before),
          ) ?? null,
      ),
    lastEditAt: () => Promise.resolve(state.lastEdit),
    cellAuthors: () => Promise.resolve(new Map([['a.y|', 'Ana']])),
    insert: (r) => {
      const id = `run${++n}`;
      runs.push({ ...r, id, created_at: `2026-12-04T10:0${n}:00.000Z`, kind: r.kind });
      return Promise.resolve(id);
    },
    update: (id, r) => {
      const i = runs.findIndex((x) => x.id === id);
      runs[i] = { ...runs[i]!, ...r };
      return Promise.resolve();
    },
  };
  return { port, runs };
}

describe('recordRun', () => {
  const base = { scenarioId: 's1', actor: 'u1', labelOf: (v: string) => `L:${v}` };
  const state = () => ({
    version: 1,
    inputs: { 'a.y|': 1 },
    overrides: { 'n.a|': { value: 4, reason: 'pin' } },
    outputs: { 'res.net[]': 10, 'x.other[]': 1 },
    lastEdit: null as string | null,
  });

  it('keeps the headline of the latest calc and a snapshot, with nothing to compare on a first run', async () => {
    const m = memoryPort(state());
    const r = await recordRun(m.port, {
      ...base,
      kind: 'save',
      note: 'hi',
      now: '2026-12-04T10:00:00.000Z',
    });
    expect(r).toEqual({ id: 'run1', action: 'insert', scenarioVersion: 1 });
    expect(m.runs[0]).toMatchObject({
      kind: 'save',
      note: 'hi',
      input_hash: 'h1',
      headline: { 'res.net[]': 10 },
      inputs: { 'a.y|': 1 },
      node_overrides: { 'n.a|': { value: 4, reason: 'pin' } },
    });
    expect(m.runs[0]!.changed_summary).toEqual({ count: 0, people: 0, top: [], delta: null });
  });

  it('takes the inputs and pins of the commit when given, without reading them again', async () => {
    const m = memoryPort(state());
    const port: JournalPort = {
      ...m.port,
      resolvedState: () => Promise.reject(new Error('read again')),
    };
    await recordRun(port, {
      ...base,
      kind: 'auto',
      resolved: {
        values: [{ var_key: 'a.y', member_key: '', value: 5 }],
        overrides: [{ node_key: 'n.a', member_key: '', value: 8, reason: 'why' }],
      },
      now: '2026-12-04T10:00:00.000Z',
    });
    expect(m.runs[0]).toMatchObject({
      inputs: { 'a.y|': 5 },
      node_overrides: { 'n.a|': { value: 8, reason: 'why' } },
    });
  });

  it('uses the outputs of the commit when given, and summarizes against the previous run with who and what', async () => {
    const s = state();
    const m = memoryPort(s);
    await recordRun(m.port, { ...base, kind: 'save', now: '2026-12-04T10:00:00.000Z' });
    s.version = 2;
    s.inputs = { 'a.y|': 3 };
    await recordRun(m.port, {
      ...base,
      kind: 'save',
      outputs: { 'res.net[]': 12.5 },
      inputHash: 'hx',
      now: '2026-12-04T10:30:00.000Z',
    });
    expect(m.runs[1]).toMatchObject({ input_hash: 'hx', headline: { 'res.net[]': 12.5 } });
    expect(m.runs[1]!.changed_summary).toEqual({
      count: 1,
      people: 1,
      top: [{ var: 'a.y', member: '', label: 'L:a.y', from: 1, to: 3, by: 'Ana' }],
      delta: { 'res.net[]': 2.5 },
    });
  });

  it('auto runs: one per burst, moved forward by later commits, a new one after a quiet gap', async () => {
    const s = state();
    const m = memoryPort(s);
    const auto = (now: string) => recordRun(m.port, { ...base, kind: 'auto', now });
    expect((await auto('2026-12-04T10:00:00.000Z')).action).toBe('insert');
    s.lastEdit = '2026-12-04T10:00:00.000Z';
    s.version = 2;
    expect(await auto('2026-12-04T10:03:00.000Z')).toMatchObject({
      id: 'run1',
      action: 'update',
      scenarioVersion: 2,
    });
    expect(m.runs).toHaveLength(1);
    expect(m.runs[0]!.scenario_version).toBe(2);
    s.lastEdit = '2026-12-04T10:03:00.000Z';
    expect((await auto('2026-12-04T10:20:00.000Z')).action).toBe('insert');
    expect(m.runs).toHaveLength(2);
  });

  it("refuses a scenario that is not the tenant's", async () => {
    await expect(
      recordRun(memoryPort(state()).port, {
        ...base,
        scenarioId: 'nope',
        kind: 'save',
        now: '2026-12-04T10:00:00.000Z',
      }),
    ).rejects.toThrow(/no such scenario/);
  });
});
