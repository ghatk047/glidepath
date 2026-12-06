import type { Member } from '@glidepath/spec';
import { describe, expect, it } from 'vitest';
import { CAPACITY_ROLE_DIM, LEVER_DEMAND_DIM, dataRowEntries, isDataDimension } from '../validation';
import {
  capacityInputOf,
  capacityRoleChanges,
  defaultRoles,
  demandSeries,
  leverDemandChange,
  leverDemandDefaults,
  loadView,
  resolveCapacity,
  topLevers,
} from './capacity';

const lever = (id: string, category?: string): Member => ({ id, label: `Lever ${id}`, ...(category ? { category } : {}) });
const flat = (x: number) => new Array<number>(12).fill(x);

describe('demandSeries', () => {
  it('spreads the total evenly from start + lag and reports what falls past month 12', () => {
    const { series, spill } = demandSeries({ total: 6, months: 3, lag: 1 }, 11);
    expect(series[11]).toBe(2);
    expect(series.slice(0, 11).every((x) => x === 0)).toBe(true);
    expect(spill).toBe(4);
  });
  it('a profile wholly inside the year has no spill and adds up to its total', () => {
    const { series, spill } = demandSeries({ total: 6, months: 4, lag: 0 }, 2);
    expect(series.slice(1, 5)).toEqual([1.5, 1.5, 1.5, 1.5]);
    expect(spill).toBe(0);
    expect(series.reduce((a, b) => a + b, 0)).toBe(6);
  });
});

describe('defaults', () => {
  it('the default calendar reduces August and December by a quarter', () => {
    const [arch, , pmo] = defaultRoles();
    expect(arch!.available[0]).toBe(6);
    expect(arch!.available[7]).toBe(4.5);
    expect(arch!.available[11]).toBe(4.5);
    expect(pmo!.available[7]).toBe(6.75);
    expect(arch!.source).toBe('default');
  });
  it('a lever takes default, then its family, then its own id, each layer per role', () => {
    // no family: only the default roles
    expect(Object.keys(leverDemandDefaults(lever('Z1')))).toEqual(['architects', 'change_pmo']);
    // a family replaces the roles it names and keeps the others
    const si = leverDemandDefaults(lever('Z2', 'Labour (SI)'));
    expect(si['sourcing']).toEqual({ total: 6, months: 4, lag: 0 });
    expect(si['change_pmo']).toEqual({ total: 2, months: 4, lag: 0 });
    expect(si['architects']).toEqual({ total: 2, months: 3, lag: 0 });
  });
});

describe('resolveCapacity', () => {
  const levers = [lever('A', 'Technology'), lever('B')];
  it('no tenant role: the default roles; demand per lever and role, source default', () => {
    const r = resolveCapacity(levers, [], []);
    expect(r.roles.map((x) => x.id)).toEqual(['architects', 'sourcing', 'change_pmo']);
    expect(r.demand.find((x) => x.lever === 'A' && x.role === 'architects')).toMatchObject({ total: 6, months: 6, source: 'default' });
    expect(r.demand.some((x) => x.lever === 'B' && x.role === 'sourcing')).toBe(false);
  });
  it('any tenant role replaces the whole default calendar; demand on a role it lacks is dropped', () => {
    const r = resolveCapacity(levers, [{ id: 'change_pmo', label: 'PMO', fte: flat(2) }], []);
    expect(r.roles).toEqual([{ id: 'change_pmo', label: 'PMO', available: flat(2), source: 'tenant' }]);
    expect(r.demand.every((x) => x.role === 'change_pmo')).toBe(true);
  });
  it('a tenant lever profile overrides one role; null resets it to the default', () => {
    const rows: Member[] = [{ id: 'A', label: 'A', profile: { architects: { total: 1, months: 2, lag: 3 }, change_pmo: null } as never }];
    const r = resolveCapacity(levers, [], rows);
    expect(r.demand.find((x) => x.lever === 'A' && x.role === 'architects')).toMatchObject({ total: 1, months: 2, lag: 3, source: 'tenant' });
    expect(r.demand.find((x) => x.lever === 'A' && x.role === 'change_pmo')).toMatchObject({ total: 6, source: 'default' });
  });
  it('the solver input leaves out demand of nothing', () => {
    const rows: Member[] = [{ id: 'A', label: 'A', profile: { architects: { total: 0, months: 1, lag: 0 } } as never }];
    const input = capacityInputOf(resolveCapacity(levers, [], rows));
    expect(input.demand.some((x) => x.lever === 'A' && x.role === 'architects')).toBe(false);
  });
});

describe('loadView', () => {
  it('sums the levers that are on and lists the cells over the calendar', () => {
    const r = resolveCapacity([lever('A'), lever('B')], [{ id: 'architects', label: 'Arch', fte: flat(3) }], []);
    // each lever: 2 total over 3 months in architects = 2/3 per month; both from month 1 -> 4/3 < 3
    const ok = loadView(r, { A: 1, B: 1 }, { A: true, B: true });
    expect(ok.over).toEqual([]);
    expect(ok.load[0]!.scale).toBe(3); // the calendar is the larger of the two
    expect(ok.load[0]!.load[0]).toBeCloseTo(4 / 3);
    // a lever that is off adds nothing
    expect(loadView(r, { A: 1, B: 1 }, { A: true, B: false }).load[0]!.byLever.map((x) => x.lever)).toEqual(['A']);
    const tight = resolveCapacity([lever('A'), lever('B')], [{ id: 'architects', label: 'Arch', fte: flat(1) }], []);
    const v = loadView(tight, { A: 1, B: 1 }, { A: true, B: true });
    expect(v.over.map((x) => x.month)).toEqual([1, 2, 3]);
    expect(v.over[0]).toMatchObject({ role: 'architects', available: 1 });
  });
  it('reports spill past month 12 without counting it', () => {
    const r = resolveCapacity([lever('A')], [{ id: 'architects', label: 'Arch', fte: flat(9) }], []);
    const v = loadView(r, { A: 11 }, { A: true });
    expect(v.spill).toEqual([{ lever: 'A', role: 'architects', fteMonths: 2 / 3 }]);
  });
});

describe('topLevers', () => {
  it('names the largest levers and adds the rest into other', () => {
    const role = { role: 'r', load: flat(0), scale: 0, byLever: [{ lever: 'A', load: flat(1) }, { lever: 'B', load: flat(3) }, { lever: 'C', load: flat(2) }, { lever: 'D', load: flat(0.5) }] };
    const t = topLevers(role, 2);
    expect(t.byLever.map((l) => l.lever)).toEqual(['B', 'C']);
    expect(t.other).toEqual(flat(1.5));
    expect(topLevers(role).other).toEqual(flat(0));
  });
});

describe('changes', () => {
  it('the first role write copies the default calendar, with the edit applied', () => {
    const changes = capacityRoleChanges({ role: 'architects', stored: new Map(), usingDefaults: true, fte: flat(5) });
    expect(changes.map((c) => c.member_key)).toEqual(['architects', 'sourcing', 'change_pmo']);
    expect(changes.every((c) => c.op === 'insert')).toBe(true);
    expect((changes[0]!.new_value as { attrs: { fte: number[] } }).attrs.fte).toEqual(flat(5));
    // an edit that changes nothing leaves the tenant on the defaults
    expect(capacityRoleChanges({ role: 'architects', stored: new Map(), usingDefaults: true, fte: defaultRoles()[0]!.available as number[] })).toEqual([]);
  });
  it('later writes set one row, create a new role or delete one', () => {
    const stored = new Map([['architects', { label: 'Arch', attrs: { label: 'Arch', fte: flat(2) }, sort: 0, active: true }]]);
    const set = capacityRoleChanges({ role: 'architects', stored, usingDefaults: false, fte: flat(3) });
    expect(set).toHaveLength(1);
    expect(set[0]).toMatchObject({ op: 'set', member_key: 'architects' });
    expect(capacityRoleChanges({ role: 'architects', stored, usingDefaults: false, fte: flat(2) })).toEqual([]);
    expect(capacityRoleChanges({ role: 'qa', stored, usingDefaults: false, label: 'QA' })[0]).toMatchObject({ op: 'insert', member_key: 'qa' });
    expect(capacityRoleChanges({ role: 'architects', stored, usingDefaults: false, remove: true })[0]).toMatchObject({ op: 'delete', new_value: null });
  });
  it('lever demand: insert, update by role, delete once nothing is overridden; partial patches fill from the effective profile', () => {
    const base = { lever: 'A', label: 'A', role: 'architects', effective: { total: 2, months: 3, lag: 0 } };
    const first = leverDemandChange({ ...base, current: null, patch: { lag: 2 } })!;
    expect(first).toMatchObject({ op: 'insert', key: LEVER_DEMAND_DIM, new_value: { attrs: { profile: { architects: { total: 2, months: 3, lag: 2 } } } } });
    const second = leverDemandChange({ ...base, current: first.new_value!, role: 'sourcing', effective: null, patch: { total: 4 } })!;
    expect(second.op).toBe('set');
    const reset = leverDemandChange({ ...base, current: first.new_value!, patch: 'reset' })!;
    expect(reset).toMatchObject({ op: 'delete', new_value: null });
    expect(leverDemandChange({ ...base, current: null, patch: 'reset' })).toBeNull();
    expect(leverDemandChange({ ...base, current: first.new_value!, patch: { lag: 2 } })).toBeNull();
  });
});

describe('capacity dimensions as data-only dimensions', () => {
  it('are data-only', () => {
    expect(isDataDimension(CAPACITY_ROLE_DIM)).toBe(true);
    expect(isDataDimension(LEVER_DEMAND_DIM)).toBe(true);
  });
  it('capacity_role rejects fte of length 11, a negative value, a bad key and an unknown attribute', () => {
    const ok = { attrs: { label: 'A', fte: flat(1) } };
    expect(dataRowEntries(CAPACITY_ROLE_DIM, 'architects', ok)).toEqual([]);
    expect(dataRowEntries(CAPACITY_ROLE_DIM, 'architects', { attrs: { label: 'A', fte: flat(1).slice(1) } })[0]!.message).toContain('fte must list 12 months');
    expect(dataRowEntries(CAPACITY_ROLE_DIM, 'architects', { attrs: { label: 'A', fte: [...flat(1).slice(1), -1] } })[0]!.message).toContain('at least 0');
    expect(dataRowEntries(CAPACITY_ROLE_DIM, 'Bad Key', ok)[0]!.message).toContain('role id');
    expect(dataRowEntries(CAPACITY_ROLE_DIM, 'architects', { attrs: { ...ok.attrs, x: 1 } })[0]!.message).toContain('x is not a capacity attribute');
  });
  it('lever_demand rejects months 0, a fractional lag, a negative total and a missing profile; null resets', () => {
    const row = (p: unknown) => ({ attrs: { profile: p } }) as never;
    expect(dataRowEntries(LEVER_DEMAND_DIM, 'A', row({ architects: { total: 2, months: 3, lag: 0 }, sourcing: null }))).toEqual([]);
    expect(dataRowEntries(LEVER_DEMAND_DIM, 'A', row({ architects: { total: 2, months: 0, lag: 0 } }))[0]!.message).toContain('months must be a whole number from 1 to 12');
    expect(dataRowEntries(LEVER_DEMAND_DIM, 'A', row({ architects: { total: 2, months: 3, lag: 1.5 } }))[0]!.message).toContain('lag');
    expect(dataRowEntries(LEVER_DEMAND_DIM, 'A', row({ architects: { total: -1, months: 3, lag: 0 } }))[0]!.message).toContain('total');
    expect(dataRowEntries(LEVER_DEMAND_DIM, 'A', { attrs: {} })[0]!.message).toContain('profile');
  });
});
