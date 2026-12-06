import type { Member, TenantMembers } from '@glidepath/spec';
import { describe, expect, it } from 'vitest';
import { dataRowEntries, isDataDimension, LEVER_QUALITY_DIM } from '../validation';
import type { ViewEvaluation } from '../views/types';
import { leverQualityChange, leverQualityDefaults, leverQualityOf, savingsQuality } from './quality';

const ev = (cells: Record<string, number>): ViewEvaluation => {
  const m = new Map(Object.entries(cells));
  return { get: (c) => m.get(c) ?? 0, has: (c) => m.has(c) };
};
const lever = (id: string, order: number, category?: string): Member => ({ id, label: `Lever ${id}`, order, ...(category ? { category } : {}) });

describe('leverQualityDefaults', () => {
  it('is the generic default (hard, recurring, not avoidance) for a lever the data does not know', () => {
    expect(leverQualityDefaults(lever('Z1', 1, 'Cloud'))).toEqual({ hard: 1, recurring: 1, avoid: 0 });
    expect(leverQualityDefaults(lever('Z2', 2))).toEqual({ hard: 1, recurring: 1, avoid: 0 });
  });
  it('layers the family tag, the family and the lever id, each over the last', () => {
    expect(leverQualityDefaults(lever('Z3', 3, 'Labour (productivity)')).hard).toBe(0.5);
    expect(leverQualityDefaults(lever('Z4', 4, 'Cross-cutting (avoidance)')).avoid).toBe(1);
    // a generic tenant's own 'Name (avoidance)' family takes the tag's default
    expect(leverQualityDefaults(lever('Z5', 5, 'Anything (avoidance)')).avoid).toBe(1);
    // the lever's own entry wins over its family's
    expect(leverQualityDefaults(lever('L05', 5, 'Labour (internal)'))).toEqual({ hard: 0.85, recurring: 1, avoid: 0 });
  });
});

describe('savingsQuality', () => {
  const members: TenantMembers = { lever: [lever('A', 1, 'Cloud'), lever('B', 2, 'Cloud'), lever('C', 3, 'Cloud')] };
  const cells = {
    'lev.iy[A]': 20, 'lev.iy[B]': 10, 'lev.iy[C]': 0,
    'lev.cx[A]': 0.25, 'lev.cx[B]': 0, 'lev.cx[C]': 0,
    'res.tot_iy': 30, 'res.tot_ot_it': 2, 'res.net': 28, 'res.bar': 14, 'res.target': 10, 'res.gap': 14,
  };
  const overrides = (rows: Record<string, number>[]): Member[] => rows.map((r, i) => ({ id: ['A', 'B', 'C'][i]!, label: 'x', ...r }));

  it('toy check: hard recurring = gross − soft − avoidance − one-time, with independent fractions applied in sequence', () => {
    // A: hard 0.7, avoid 0.5, recurring 0.8, capex 0.25 (engine default).  B: all defaults (1, 1, 0).
    const v = savingsQuality({ scenarioId: 's', ev: ev(cells), members, overrides: [{ id: 'A', label: 'x', hard: 0.7, avoid: 0.5, recurring: 0.8 }] });
    const a = v.levers[0]!;
    expect(a.soft).toBeCloseTo(20 * 0.3); // 6
    expect(a.avoidance).toBeCloseTo((20 - 6) * 0.5); // 7
    expect(a.oneTime).toBeCloseTo((20 - 6 - 7) * 0.2); // 1.4
    expect(a.hardRecurring).toBeCloseTo((20 - 6 - 7) * 0.8); // 5.6
    expect(a.hardRecurring).toBeCloseTo(a.gross - a.soft - a.avoidance - a.oneTime);
    expect(a.hardRecurringCapex).toBeCloseTo(5.6 * 0.25);
    // B is untouched by the default: all of it is hard recurring
    expect(v.levers[1]).toMatchObject({ gross: 10, soft: 0, avoidance: 0, oneTime: 0, hardRecurring: 10 });
    const [gross, soft, avoid, oneTime, hard] = v.steps;
    expect(gross.value).toBe(30);
    expect(soft.value).toBeCloseTo(-6);
    expect(avoid.value).toBeCloseTo(-7);
    expect(oneTime.value).toBeCloseTo(-1.4);
    expect(hard.value).toBeCloseTo(15.6);
    expect(gross.value + soft.value + avoid.value + oneTime.value).toBeCloseTo(hard.value);
    // the bars chain, and the split sums to the hard recurring bar
    expect([soft.from, avoid.from, oneTime.from].map((x) => Math.round(x * 1e6) / 1e6)).toEqual([30, 24, 17]);
    expect(oneTime.to).toBeCloseTo(hard.to);
    expect(v.split.opex + v.split.capex).toBeCloseTo(15.6);
    expect(v.split.capex).toBeCloseTo(1.4);
    expect(v.headline).toEqual({ identified: 30, hardRecurring: v.steps[4].value, share: v.steps[4].value / 30 });
  });

  it('with nothing overridden and generic defaults every lever is hard recurring and gross matches res.tot_iy', () => {
    const v = savingsQuality({ scenarioId: 's', ev: ev(cells), members, overrides: [] });
    expect(v.steps[0].value).toBe(cells['res.tot_iy']);
    expect(v.headline.hardRecurring).toBe(30);
    expect(v.headline.share).toBe(1);
    expect(v.levers.every((l) => Object.values(l.overridden).every((x) => !x))).toBe(true);
  });

  it('marks overridden axes, keeps the defaults beside them and ignores a value outside 0..1', () => {
    const v = savingsQuality({ scenarioId: 's', ev: ev(cells), members, overrides: overrides([{ hard: 0.5, recurring: 7 }]) });
    const a = v.levers[0]!;
    expect(a.overridden).toEqual({ hard: true, recurring: false, capex: false, avoid: false });
    expect(a.defaults.hard).toBe(1);
    expect(a.effective.hard).toBe(0.5);
    expect(a.effective.recurring).toBe(1);
    expect(a.effective.capex).toBe(0.25);
  });

  it('target block: countable cash = gross − soft − avoidance − cost to achieve, against the same bar as res.gap', () => {
    const v = savingsQuality({ scenarioId: 's', ev: ev(cells), members, overrides: [{ id: 'A', label: 'x', hard: 0.5, avoid: 0.5 }] });
    // soft 10, avoidance 5 -> 30 − 10 − 5 − 2 = 13
    expect(v.target).toEqual({ target: 10, bar: 14, costToAchieve: 2, reported: 28, countable: 13, gap: -1, reportedGap: 14 });
  });

  it('handles a scenario with nothing identified', () => {
    const v = savingsQuality({ scenarioId: 's', ev: ev({}), members, overrides: [] });
    expect(v.headline).toEqual({ identified: 0, hardRecurring: 0, share: 0 });
  });
});

describe('leverQualityChange', () => {
  const base = { lever: 'A', label: 'Lever A' };
  it('inserts the first override, updates after and deletes once no axis is left', () => {
    const first = leverQualityChange({ ...base, current: null, patch: { hard: 0.5 } })!;
    expect(first).toMatchObject({ key: LEVER_QUALITY_DIM, member_key: 'A', op: 'insert', old_value: null, new_value: { attrs: { hard: 0.5 }, active: true } });
    const stored = first.new_value!;
    const second = leverQualityChange({ ...base, current: stored, patch: { avoid: 1 } })!;
    expect(second).toMatchObject({ op: 'set', new_value: { attrs: { hard: 0.5, avoid: 1 } } });
    const reset = leverQualityChange({ ...base, current: second.new_value!, patch: { hard: null, avoid: null } })!;
    expect(reset).toMatchObject({ op: 'delete', new_value: null });
  });
  it('writes nothing when nothing changes', () => {
    expect(leverQualityChange({ ...base, current: null, patch: { hard: null } })).toBeNull();
    const stored = leverQualityChange({ ...base, current: null, patch: { hard: 0.5 } })!.new_value!;
    expect(leverQualityChange({ ...base, current: stored, patch: { hard: 0.5 } })).toBeNull();
  });
  it('reads the shares of a stored row', () => {
    expect(leverQualityOf({ hard: 0.5, bogus: 3, avoid: 2 })).toEqual({ hard: 0.5 });
  });
});

describe('lever_quality as a data-only dimension', () => {
  it('is data-only and validates its rows', () => {
    expect(isDataDimension(LEVER_QUALITY_DIM)).toBe(true);
    expect(dataRowEntries(LEVER_QUALITY_DIM, 'A', { attrs: { hard: 0.5 } })).toEqual([]);
    expect(dataRowEntries(LEVER_QUALITY_DIM, 'A', { attrs: { hard: 1.5, nope: 1 } })[0]!.message).toContain('hard must be a share');
    expect(dataRowEntries(LEVER_QUALITY_DIM, 'A', { attrs: { nope: 1 } })[0]!.message).toContain('nope is not a savings-quality axis');
    expect(dataRowEntries('contract', 'A', { attrs: { hard: 9 } })).toEqual([]);
  });
});
