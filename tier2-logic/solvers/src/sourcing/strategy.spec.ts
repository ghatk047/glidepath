import { describe, expect, it } from 'vitest';
import type { ConsolidationParamRow, ConsolidationVendor } from './consolidation';
import { StrategyError, compareStrategies, triangleInverse } from './strategy';
import type { StrategyBlock, StrategyBlockDefaults, StrategyDefaults, StrategyTriangle } from './strategy';

// Toy cube: pool `si` with preferred A 30, B 30, C 20 and tail T 20 (total 100).
const vendor = (name: string, preferred: boolean, spend: number): ConsolidationVendor => ({
  vendor: name,
  vendorKey: null,
  preferred,
  aggregate: false,
  spendByPool: { si: spend },
});
const cube = [vendor('A', true, 30), vendor('B', true, 30), vendor('C', true, 20), vendor('T', false, 20)];

const row = (key: string, value: number, min = 0, max = 100): ConsolidationParamRow => ({ key, label: key, value, min, max });
const params = [
  row('rate_discount_pct', 0.06),
  row('transition_cost_pct', 0.08),
  row('concentration_cap_pct', 0.5),
  row('min_vendor_count', 1),
  row('max_moves', 10),
  row('horizon_years', 3),
];

const tri = (mode: number, spread = 0, integer = false): StrategyTriangle => ({
  label: 'x',
  unit: '',
  step: 0.01,
  ...(integer ? { integer } : {}),
  lo: mode - spread,
  mode,
  hi: mode + spread,
});
const common = (spread: number) => ({
  transition_cost_pct: tri(0.08, spread),
  transition_months: tri(3, spread * 100, true),
  dual_run_months: tri(2, spread * 100, true),
  dual_share: tri(0.5, spread),
  overrun_months: tri(3, spread * 100, true),
});
const defaults = (spread = 0, over: Partial<Record<string, Partial<StrategyBlockDefaults>>> = {}): StrategyDefaults => {
  const b = (d: StrategyBlockDefaults, k: string): StrategyBlockDefaults => ({ ...d, ...(over[k] ?? {}) });
  return {
    settings: { horizonMonths: 36, draws: 300, seed: 1, percentiles: [0.1, 0.5, 0.9] },
    blocks: {
      panel: b({ label: 'Panel', triangles: { rate: tri(0.06, spread), volume_discount_pct: tri(0.02, spread), ...common(spread) }, scalars: { kt_fail_prob: 0 } }, 'panel'),
      tail_to_panel: b({ label: 'Tail', triangles: { rate: tri(0.06, spread), ...common(spread) }, scalars: { kt_fail_prob: 0 } }, 'tail_to_panel'),
      captive: b(
        { label: 'Captive', triangles: { captive_cost_ratio: tri(0.55, spread), ...common(spread) }, scalars: { kt_fail_prob: 0 }, share: { default: 0.3, max: 0.8 } },
        'captive',
      ),
      rebid: b(
        { label: 'Rebid', triangles: { rebid_discount_pct: tri(0.05, spread), ...common(spread) }, scalars: { kt_fail_prob: 0, switch_prob: 0, process_cost_pct: 0 } },
        'rebid',
      ),
    },
  };
};
const run = (blocks: StrategyBlock[], d = defaults(), draws = 300) =>
  compareStrategies({ vendors: cube, params, defaults: d, draws, strategies: [{ id: 's', name: 's', blocks }] }).strategies[0]!;
const panel: StrategyBlock = { type: 'panel', pool: 'si', keep: ['A', 'B'] };

describe('compareStrategies toy', () => {
  it('panel keep [A,B]: moved 20, saving 2.4, one-time 1.6, dual 1.6667, years and concentration', () => {
    const r = run([panel]);
    const b = r.blocks[0]!;
    expect(b.moved).toBeCloseTo(20, 9);
    expect(b.annualSaving).toBeCloseTo(2.4, 9);
    expect(b.oneTime).toBeCloseTo(1.6, 9);
    expect(b.dualRunCost).toBeCloseTo(1.6667, 4);
    expect(r.years.map((y) => y.net.p50)).toEqual([expect.closeTo(-1.8667, 4), expect.closeTo(2.4, 9), expect.closeTo(2.4, 9)]);
    expect(r.point.net).toBeCloseTo(2.9333, 4);
    expect(r.concentration.hhiBefore).toBeCloseTo(2600, 6);
    expect(r.concentration.hhiAfter).toBeCloseTo(3600, 6);
    expect(r.concentration.topShareAfter).toBeCloseTo(0.4, 9);
    expect(r.concentration.vendorsBefore).toBe(4);
    expect(r.concentration.vendorsAfter).toBe(3);
    expect(r.concentration.capBreaches.map((x) => x.vendor)).toEqual([]);
  });

  it('composes: a rebid after the panel sees the pool the panel left (0.05 x 97.6, not 5.0)', () => {
    const r = run([panel, { type: 'rebid', pool: 'si' }]);
    expect(r.blocks[1]!.annualSaving).toBeCloseTo(4.88, 9);
  });

  it('captive share 0.5: 50 leaves the third-party total and saves 50 x (1 - 0.55)', () => {
    const r = run([{ type: 'captive', pool: 'si', share: 0.5 }]);
    expect(r.concentration.thirdPartyAfter).toBeCloseTo(50, 9);
    expect(r.blocks[0]!.annualSaving).toBeCloseTo(22.5, 9);
    expect(r.blocks[0]!.internalCostAdded).toBeCloseTo(27.5, 9);
  });

  it('rejects a captive share above the cap, an unknown pool and a bad parameter override', () => {
    expect(() => run([{ type: 'captive', pool: 'si', share: 0.9 }])).toThrow(StrategyError);
    expect(() => run([{ type: 'rebid', pool: 'nope' }])).toThrow(/not a third-party pool/);
    expect(() => run([{ type: 'rebid', pool: 'si', params: { rebid_discount_pct: 0.5 } }])).toThrow(/outside/);
    expect(run([{ type: 'rebid', pool: 'si', params: { rebid_discount_pct: 0.04 } }], defaults(0.02)).blocks[0]!.annualSaving).toBeCloseTo(100 * 0.04, 9);
  });

  it('tail_to_panel moves the tail to the preferred vendors and saves moved x rate', () => {
    const r = run([{ type: 'tail_to_panel', pool: 'si' }]);
    const b = r.blocks[0]!;
    expect(b.moved).toBeGreaterThan(0);
    expect(b.annualSaving).toBeCloseTo(b.moved * 0.06, 9);
    expect(r.concentration.vendorsAfter).toBeLessThan(r.concentration.vendorsBefore);
  });

  it('is deterministic, and strategy order changes nothing', () => {
    const d = defaults(0.02);
    const a = { id: 'a', name: 'a', blocks: [panel] };
    const b = { id: 'b', name: 'b', blocks: [{ type: 'captive', pool: 'si', share: 0.3 } as StrategyBlock, panel] };
    const one = compareStrategies({ vendors: cube, params, defaults: d, draws: 200, strategies: [a, b] });
    const two = compareStrategies({ vendors: cube, params, defaults: d, draws: 200, strategies: [a, b] });
    const rev = compareStrategies({ vendors: cube, params, defaults: d, draws: 200, strategies: [b, a] });
    expect(two).toEqual(one);
    expect(rev.strategies[0]).toEqual(one.strategies[1]);
    expect(rev.strategies[1]).toEqual(one.strategies[0]);
  });

  it('orders P10 <= P50 <= P90 on every range, and the best dot follows the better value', () => {
    const d = defaults(0.02, { panel: { scalars: { kt_fail_prob: 0.3 } } });
    const out = compareStrategies({
      vendors: cube,
      params,
      defaults: d,
      draws: 200,
      strategies: [
        { id: 'a', name: 'a', blocks: [panel] },
        { id: 'b', name: 'b', blocks: [{ type: 'captive', pool: 'si', share: 0.5 }] },
      ],
    });
    for (const s of out.strategies) {
      for (const p of [s.range.net, s.range.npv, s.range.savings, s.range.transition, s.range.dualRun, ...s.years.map((y) => y.net)]) {
        expect(p.p10).toBeLessThanOrEqual(p.p50);
        expect(p.p50).toBeLessThanOrEqual(p.p90);
      }
      expect(s.monthlyNetP50).toHaveLength(36);
    }
    expect(out.extent.net.lo).toBe(Math.min(...out.strategies.map((x) => x.range.net.p10)));
    expect(out.extent.cumulative.lo).toBeLessThanOrEqual(0);
    expect(out.extent.cumulative.hi).toBeGreaterThanOrEqual(0);
    expect(out.best['net']).toBe('b');
    expect(out.best['hhi']).toBe('b');
    expect(out.strategies[0]!.pOverrun).toBeGreaterThan(0);
  });

  it('collapsed triangles with probabilities 0 or 1 give P10 = P50 = P90 = the point value', () => {
    const d = defaults(0, { rebid: { scalars: { kt_fail_prob: 1, switch_prob: 1, process_cost_pct: 0.01 } } });
    const r = run([panel, { type: 'rebid', pool: 'si', start: 4 }], d);
    for (const p of [r.range.net, r.range.npv, r.range.savings, r.range.transition, r.range.dualRun]) {
      expect(p.p10).toBeCloseTo(p.p50, 9);
      expect(p.p90).toBeCloseTo(p.p50, 9);
    }
    // a certain knowledge-transfer failure only lengthens a draw; with a collapsed overrun the point has none
    const off = run([panel, { type: 'rebid', pool: 'si', start: 4 }], defaults(0, { rebid: { scalars: { kt_fail_prob: 0, switch_prob: 1, process_cost_pct: 0.01 } } }));
    expect(off.range.net.p50).toBeCloseTo(off.point.net, 9);
    expect(off.range.npv.p50).toBeCloseTo(off.point.npv, 9);
  });

  it('keep naming a non-preferred vendor, an unknown vendor or nobody throws', () => {
    expect(() => run([{ type: 'panel', pool: 'si', keep: ['A', 'T'] }])).toThrow(/not a preferred/);
    expect(() => run([{ type: 'panel', pool: 'si', keep: ['Z'] }])).toThrow(/no spend in the cube/);
    expect(() => run([{ type: 'panel', pool: 'si', keep: [] }])).toThrow(/no vendor/);
  });

  it('discounts the years when the tenant holds a discount rate', () => {
    const withRate = compareStrategies({
      vendors: cube,
      params: [...params, row('discount_rate', 0.1, 0, 1)],
      defaults: defaults(),
      draws: 50,
      strategies: [{ id: 's', name: 's', blocks: [panel] }],
    }).strategies[0]!;
    expect(withRate.point.npv).toBeCloseTo(-1.8667 / 1.1 + 2.4 / 1.21 + 2.4 / 1.331, 3);
  });
});

describe('triangleInverse', () => {
  it('hits the bounds and the mode, and a collapsed triangle gives its mode', () => {
    expect(triangleInverse(1e-12, 1, 2, 5)).toBeCloseTo(1, 5);
    expect(triangleInverse(1 - 1e-12, 1, 2, 5)).toBeCloseTo(5, 5);
    expect(triangleInverse(0.25, 1, 2, 5)).toBeCloseTo(2, 9);
    expect(triangleInverse(0.4, 3, 3, 3)).toBe(3);
  });
});
