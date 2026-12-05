import { describe, expect, it } from 'vitest';
import { loadSeedModel } from '../../test/helpers';
import { compileModel } from '../compile';
import { findScenario, resolveInputs } from '../eval';
import type { CalcPart } from '../types';
import { catalogOf } from './catalog';
import { cellLabel, cellLabelOf } from './calc';

const OPS: Readonly<Record<string, (a: number, b: number) => number>> = {
  '+': (a, b) => a + b,
  '−': (a, b) => a - b,
  '×': (a, b) => a * b,
  '÷': (a, b) => a / b,
};

/** The value a chain of parts (`v op v op v`, one precedence level) stands for; null when it is not such a chain. */
function chainValue(parts: readonly CalcPart[]): number | null {
  if (parts.length === 0 || parts.length % 2 === 0) return null;
  let acc: number | null = null;
  let op: ((a: number, b: number) => number) | null = null;
  for (const [i, p] of parts.entries()) {
    if (i % 2 === 1) {
      if (p.kind !== 'text') return null;
      op = OPS[p.text.trim()] ?? null;
      if (!op) return null;
      continue;
    }
    if (p.kind !== 'value' || p.value === null) return null;
    acc = acc === null ? p.value : op!(acc, p.value);
  }
  return acc;
}

describe('explain calc: the formula with its numbers (calc.spec.ts)', async () => {
  const { bundle, seed } = await loadSeedModel();
  const model = compileModel(bundle, seed.dimensionMembers);
  const inputs = resolveInputs(bundle, seed.variableValues, findScenario(seed.scenarios, 'C'));
  const at = model.evaluate(inputs.values, inputs.overrides);

  it('lev.iy reads run-rate × ramp factor × realisation, with each operand and its value', () => {
    const ex = model.explain('lev.iy[L05]', at);
    const calc = ex.calc!;
    expect(calc.map((p) => (p.kind === 'text' ? p.text.trim() : 'v'))).toEqual(['v', '×', 'v', '×', 'v']);
    const values = calc.filter((p) => p.kind === 'value');
    expect(values.map((p) => p.cell)).toEqual(['lev.rr[L05]', 'lev.ramp_factor[L05]', 'lev.realize[L05]']);
    for (const p of values) expect(p.value).toBe(at.get(p.cell!));
    expect(values[0]!.label).toBe(ex.inputs.find((i) => i.cell === 'lev.rr[L05]')!.label);
    expect(chainValue(calc)).toBeCloseTo(at.get('lev.iy[L05]'), 9);
  });

  it('every pure operator chain of the seed tenant multiplies out to the cell value', () => {
    let chains = 0;
    for (const key of model.upstream('res.net')) {
      if (!at.has(key) || at.overrides.has(key)) continue;
      const ex = model.explain(key, at);
      if (ex.kind !== 'node' || !ex.calc) continue;
      const v = chainValue(ex.calc);
      if (v === null) continue;
      chains++;
      const y = at.get(key);
      expect(Math.abs(v - y), key).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(y)));
    }
    expect(chains).toBeGreaterThan(50);
  });

  it('no calc for an input or a pinned cell', () => {
    expect(model.explain('lev.L05.nb', at).calc).toBeUndefined();
    const pinned = model.evaluate(inputs.values, new Map([...inputs.overrides, ['lev.iy[L05]', 1]]));
    expect(model.explain('lev.iy[L05]', pinned).calc).toBeUndefined();
  });

  it('a cell label names its member and its symbol: "<member> · <label>"', () => {
    const catalog = catalogOf(model as never);
    const line = seed.dimensionMembers['line']![0]!;
    const label = cellLabel(catalog, `base.line_outlay[${line.id}]`);
    expect(label).toBe(`${String(line['name'])} · ${catalog.symbol('base.line_outlay').label}`);
    expect(cellLabelOf(model, `base.line_outlay[${line.id}]`)).toBe(label);
    expect(cellLabel(catalog, 'res.net')).toBe(catalog.symbol('res.net').label);
  });
});
