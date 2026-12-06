import type { Member, TenantMembers } from '@glidepath/spec';
import { describe, expect, it } from 'vitest';
import { dataRowEntries, isDataDimension, LEVER_OVERLAP_DIM } from '../validation';
import type { ViewEvaluation } from '../views/types';
import { engineInteractions, engineNets, leverInteractions, leverOverlapChange, leverOverlapDefault, leverOverlapOf, pairKey } from './interactions';
import type { NetsFn } from './interactions';

const ev = (cells: Record<string, number>): ViewEvaluation => {
  const m = new Map(Object.entries(cells));
  return { get: (c) => m.get(c) ?? 0, has: (c) => m.has(c) };
};
const lever = (id: string, order: number, category?: string): Member => ({ id, label: `Lever ${id}`, order, ...(category ? { category } : {}) });
const pool = (id: string, order: number): Member => ({ id, label: id, order });
/** An engine with no interaction: net falls by 3 for every lever switched off, from 11. */
const noNets: NetsFn = (off) => off.map((s) => 11 - 3 * s.length);

describe('pairKey and defaults', () => {
  it('sorts the two ids', () => {
    expect(pairKey('L06', 'L03')).toBe('L03,L06');
    expect(pairKey('L03', 'L06')).toBe('L03,L06');
  });
  it('is the generic shared-pool default for an unknown pair, the family pair when listed, 0 for avoidance', () => {
    expect(leverOverlapDefault(lever('Z1', 1, 'Cloud'), lever('Z2', 2))).toBe(0.1);
    expect(leverOverlapDefault(lever('A', 1, 'Labour (price)'), lever('B', 2, 'Labour (commercial)'))).toBe(0.3);
    expect(leverOverlapDefault(lever('B', 2, 'Labour (commercial)'), lever('A', 1, 'Labour (price)'))).toBe(0.3);
    expect(leverOverlapDefault(lever('A', 1, 'Labour (price)'), lever('C', 3, 'Cross-cutting (avoidance)'))).toBe(0);
  });
});

describe('leverInteractions (toy: two levers on one pool)', () => {
  // A saves 6 and B saves 4 on pool P (run-rate), in-year the same (iy = rr). Pool Q: only A saves.
  const members: TenantMembers = { lever: [lever('A', 1, 'Cloud'), lever('B', 2, 'Cloud'), lever('C', 3, 'Cloud')], pool: [pool('P', 1), pool('Q', 2)] };
  const cells = {
    'lev.iy[A]': 8, 'lev.rr[A]': 8, 'lev.eff[A,P]': 6, 'lev.eff[A,Q]': 2,
    'lev.iy[B]': 4, 'lev.rr[B]': 4, 'lev.eff[B,P]': 4, 'lev.eff[B,Q]': 0,
    'lev.iy[C]': 0, 'lev.rr[C]': 0,
    'res.net': 11,
  };
  const args = { scenarioId: 's', ev: ev(cells), members, overrides: [] as Member[], nets: noNets };

  it('overlap 0.5 → adjustment = 0.5 × min(saving A on P, saving B on P)', () => {
    const v = leverInteractions({ ...args, overrides: [{ id: 'A,B', label: 'x', factor: 0.5 }] });
    expect(v.pairs).toHaveLength(1);
    const p = v.pairs[0]!;
    expect([p.a, p.b, p.pools]).toEqual(['A', 'B', ['P']]);
    expect(p.base).toBeCloseTo(4); // min(6, 4); pool Q is not shared
    expect(p.adjustment).toBeCloseTo(0.5 * 4);
    expect(p.overridden).toBe(true);
    expect(p.factor).toBe(0.5);
    expect(p.defaultFactor).toBe(0.1);
    expect(v.adjustment).toBeCloseTo(2);
    expect(v.adjustedNet).toBeCloseTo(9);
    expect(v.net).toBe(11);
    expect(v.top).toEqual([{ a: 'A', b: 'B', adjustment: p.adjustment }]);
    expect(v.levers.map((l) => l.lever)).toEqual(['A', 'B']); // C saves nothing
  });

  it('uses the default factor without a dial, and a factor of 0 adjusts nothing', () => {
    const d = leverInteractions(args);
    expect(d.pairs[0]!.factor).toBe(0.1);
    expect(d.pairs[0]!.overridden).toBe(false);
    expect(d.adjustment).toBeCloseTo(0.4);
    const z = leverInteractions({ ...args, overrides: [{ id: 'A,B', label: 'x', factor: 0 }] });
    expect(z.adjustment).toBe(0);
    expect(z.top).toEqual([]);
  });

  it('a full overlap never takes more than the smaller saving', () => {
    const v = leverInteractions({ ...args, overrides: [{ id: 'A,B', label: 'x', factor: 1 }] });
    expect(v.adjustment).toBeCloseTo(4);
    expect(v.adjustment).toBeLessThanOrEqual(Math.min(8, 4));
  });

  it('scales a run-rate pool saving to the year (iy/rr) and ignores a pool a lever only costs', () => {
    const c = { ...cells, 'lev.iy[A]': 4, 'lev.iy[B]': 2, 'lev.eff[B,Q]': -3, 'lev.eff[A,Q]': 2 };
    const v = leverInteractions({ ...args, ev: ev(c), overrides: [{ id: 'A,B', label: 'x', factor: 1 }] });
    // A on P: 6 × 0.5 = 3; B on P: 4 × 0.5 = 2; B's −3 on Q is a cost, not a saving
    expect(v.pairs[0]!.base).toBeCloseTo(2);
    expect(v.adjustment).toBeCloseTo(2);
  });

  it('three levers on one pool: the deductions charged to a lever never exceed what it has on the pool', () => {
    const m3: TenantMembers = { lever: [lever('A', 1), lever('B', 2), lever('D', 3)], pool: [pool('P', 1)] };
    const c = {
      'lev.iy[A]': 10, 'lev.rr[A]': 10, 'lev.eff[A,P]': 10,
      'lev.iy[B]': 10, 'lev.rr[B]': 10, 'lev.eff[B,P]': 10,
      'lev.iy[D]': 10, 'lev.rr[D]': 10, 'lev.eff[D,P]': 10,
      'res.net': 30,
    };
    const dials = ['A,B', 'A,D', 'B,D'].map((id) => ({ id, label: 'x', factor: 1 }));
    const v = leverInteractions({ scenarioId: 's', ev: ev(c), members: m3, overrides: dials, nets: noNets });
    // each pair alone would take 10 → 30 in total; the pool holds 3 × 10 and each lever 10, the smaller side
    // of every tie is the first lever: A is charged 10 once (A,B), then B is charged for (B,D); A,D finds A empty
    expect(v.adjustment).toBeLessThanOrEqual(20 + 1e-9);
    expect(v.pairs.map((p) => p.adjustment).every((x) => x <= 10 + 1e-9)).toBe(true);
    expect(v.adjustedNet).toBeGreaterThanOrEqual(10 - 1e-9);
  });

  it('a pair is listed for an engine interaction or a dial even with no shared pool', () => {
    const additive: NetsFn = (off) => off.map((s) => 20 - 6 * s.length);
    const sub: NetsFn = (off) => off.map((s) => 20 - 6 * s.length + (s.length === 2 ? 2 : 0)); // the engine takes 2 out for the pair
    const m2: TenantMembers = { lever: [lever('A', 1), lever('B', 2)], pool: [pool('P', 1), pool('Q', 2)] };
    const c = { 'lev.iy[A]': 5, 'lev.rr[A]': 5, 'lev.eff[A,P]': 5, 'lev.iy[B]': 5, 'lev.rr[B]': 5, 'lev.eff[B,Q]': 5, 'res.net': 20 };
    expect(leverInteractions({ scenarioId: 's', ev: ev(c), members: m2, overrides: [], nets: additive }).pairs).toEqual([]);
    const viaEngine = leverInteractions({ scenarioId: 's', ev: ev(c), members: m2, overrides: [], nets: sub });
    expect(viaEngine.pairs).toHaveLength(1);
    expect(viaEngine.pairs[0]!.engine).toBeCloseTo(-2);
    const withDial = leverInteractions({ scenarioId: 's', ev: ev(c), members: m2, overrides: [{ id: 'A,B', label: 'x', factor: 0.4 }], nets: additive });
    expect(withDial.pairs).toHaveLength(1);
    expect(withDial.pairs[0]!.adjustment).toBe(0); // nothing shared, nothing to take out
    expect(withDial.pairs[0]!.defaultFactor).toBe(0);
  });
});

describe('the engine\'s own interaction (toy)', () => {
  // net = 10·A + 8·B − 3·A·B (both on) + 5·C
  const net = (on: Set<string>) => 10 * +on.has('A') + 8 * +on.has('B') - 3 * +(on.has('A') && on.has('B')) + 5 * +on.has('C');
  const nets: NetsFn = (off) => off.map((s) => net(new Set(['A', 'B', 'C'].filter((l) => !s.includes(l)))));

  it('is −(net(both) − net(A only) − net(B only) + net(neither)): the 3 the model already takes out', () => {
    const m = engineInteractions(net(new Set(['A', 'B', 'C'])), nets, ['A', 'B', 'C']);
    expect(m.get('A,B')).toBeCloseTo(3);
    expect(m.get('A,C')).toBe(0);
    expect(m.get('B,C')).toBe(0);
  });

  it('engineNets lanes the engine batch: lev.on of the set at 0, the rest as in the scenario; NaN for a failed lane', () => {
    const base = ev({ 'lev.on[A]': 1, 'lev.on[B]': 1, 'res.net': 15 }) as unknown as Parameters<typeof engineNets>[1];
    const seen: Record<string, number[]>[] = [];
    const model = {
      evaluateBatch: (_b: unknown, v: { size: number; values: ReadonlyMap<string, Float64Array> }) => {
        seen.push(Object.fromEntries([...v.values].map(([k, x]) => [k, [...x]])));
        const a = v.values.get('lev.on[A]')!;
        const b = v.values.get('lev.on[B]')!;
        return {
          size: v.size,
          values: new Map([['res.net', Float64Array.from({ length: v.size }, (_, i) => 10 * a[i]! + 8 * b[i]!)]]),
          failed: Uint8Array.from({ length: v.size }, (_, i) => (i === 2 ? 1 : 0)),
          errors: new Map(),
        };
      },
    } as unknown as Parameters<typeof engineNets>[0];
    const out = engineNets(model, base, ['A', 'B'])([['A'], ['B'], ['A', 'B']]);
    expect(seen[0]).toEqual({ 'lev.on[A]': [0, 1, 0], 'lev.on[B]': [1, 0, 0] });
    expect(out.slice(0, 2)).toEqual([8, 10]);
    expect(Number.isNaN(out[2])).toBe(true);
  });
});

describe('leverOverlapChange and the lever_overlap dimension', () => {
  const row = { label: 'A × B', attrs: { factor: 0.4 }, sort: 0, active: true };
  it('inserts the first dial, sets after, deletes on a reset, and writes nothing when nothing changes', () => {
    expect(leverOverlapChange({ a: 'B', b: 'A', current: null, factor: 0.4 })).toMatchObject({ key: LEVER_OVERLAP_DIM, member_key: 'A,B', op: 'insert', old_value: null });
    expect(leverOverlapChange({ a: 'A', b: 'B', current: row, factor: 0.6 })).toMatchObject({ op: 'set', old_value: row, new_value: { attrs: { factor: 0.6 } } });
    expect(leverOverlapChange({ a: 'A', b: 'B', current: row, factor: null })).toMatchObject({ op: 'delete', new_value: null });
    expect(leverOverlapChange({ a: 'A', b: 'B', current: row, factor: 0.4 })).toBeNull();
    expect(leverOverlapChange({ a: 'A', b: 'B', current: null, factor: null })).toBeNull();
  });
  it('is a data-only dimension; a row must hold a factor 0..1 under a two-lever key', () => {
    expect(isDataDimension(LEVER_OVERLAP_DIM)).toBe(true);
    expect(dataRowEntries(LEVER_OVERLAP_DIM, 'A,B', { attrs: { factor: 0.5 } })).toEqual([]);
    expect(dataRowEntries(LEVER_OVERLAP_DIM, 'A,B', { attrs: { factor: 1.5 } })).toHaveLength(1);
    expect(dataRowEntries(LEVER_OVERLAP_DIM, 'A,B', { attrs: { hard: 0.5 } })).toHaveLength(1);
    expect(dataRowEntries(LEVER_OVERLAP_DIM, 'A', { attrs: { factor: 0.5 } })).toHaveLength(1);
  });
  it('reads a factor only when it is a finite 0..1', () => {
    expect(leverOverlapOf({ factor: 0.3 })).toBe(0.3);
    expect(leverOverlapOf({ factor: '0.3' })).toBe(0.3);
    expect(leverOverlapOf({ factor: 7 })).toBeUndefined();
    expect(leverOverlapOf(null)).toBeUndefined();
  });
});
