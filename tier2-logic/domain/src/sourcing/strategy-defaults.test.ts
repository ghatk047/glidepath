import { describe, expect, it } from 'vitest';
import { STRATEGY_DEFAULTS, parseStrategyDefaults, strategyRecipe } from './strategy-defaults';
import type { RecipeVariable, StrategyRecipeBlock } from './strategy-defaults';

const scalar = (min: number, max: number): RecipeVariable => ({ min, max, dims: [], integer: false });
const registry = new Map<string, RecipeVariable>([
  ['lev.L07.pct', scalar(0, 0.8)],
  ['lev.L07.diff', scalar(0, 0.2)],
  ['lev.L03.pct', scalar(0, 0.7)],
  ['lev.start', { min: 1, max: 12, dims: ['lever'], integer: true }],
]);
const metrics = { movedShareOfTail: 0.9, rate: 0.12, share: 0.3, shareOfPool: 1 };
const block = (type: StrategyRecipeBlock['type'], start = 3): StrategyRecipeBlock => ({ type, pool: 'si', start, metrics });
const base = { baseScenarioId: 's1', name: 'Plan', registry };

describe('strategy defaults', () => {
  it('load and validate', () => {
    expect(STRATEGY_DEFAULTS.settings.horizonMonths).toBe(36);
    expect(parseStrategyDefaults(STRATEGY_DEFAULTS)).toBe(STRATEGY_DEFAULTS);
    expect(Object.keys(STRATEGY_DEFAULTS.blocks)).toEqual(['panel', 'tail_to_panel', 'captive', 'rebid']);
  });

  it('names every problem of a bad file', () => {
    const bad = JSON.parse(JSON.stringify(STRATEGY_DEFAULTS));
    bad.settings.percentiles = [0.9, 0.5, 0.1];
    bad.blocks.panel.triangles.rate.lo = 5;
    bad.blocks.rebid.scalars.switch_prob = 2;
    bad.leverMap.captive[0].metric = 'wish';
    expect(() => parseStrategyDefaults(bad)).toThrow(/percentiles.*triangles\.rate.*unknown metric.*switch_prob/s);
  });
});

describe('strategyRecipe', () => {
  it('sets the lever inputs from the block metrics and the start month', () => {
    const r = strategyRecipe({ ...base, blocks: [block('tail_to_panel'), block('captive', 20)] });
    expect(r.recipe.inputOverrides).toEqual([
      { var: 'lev.L07.pct', value: 0.8 },
      { var: 'lev.L07.diff', value: 0.12 },
      { var: 'lev.start', member: 'L07', value: 3 },
      { var: 'lev.L03.pct', value: 0.3 },
    ]);
    expect(r.warnings).toEqual([expect.stringContaining('lev.L07.pct set to 0.8')]);
    expect(r.unmapped).toEqual([]);
    expect(r.recipe.phasingShiftMonths).toBe(0);
  });

  it('skips an unknown var, a panel and a repeated var, and reports them', () => {
    const r = strategyRecipe({ ...base, blocks: [block('panel'), block('rebid'), block('tail_to_panel'), block('tail_to_panel')] });
    expect(r.unmapped.map((u) => [u.type, u.reason])).toEqual([
      ['panel', expect.stringContaining('no lever input')],
      ['rebid', expect.stringContaining('lev.L08.cov')],
      ['tail_to_panel', expect.stringContaining('already set')],
    ]);
    expect(r.recipe.inputOverrides.every((o) => registry.has(o.var))).toBe(true);
  });
});
