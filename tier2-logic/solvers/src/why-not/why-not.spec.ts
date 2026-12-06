/**
 * WHY-01 acceptance:
 * 1. units: values and differences formatted per registry unit;
 * 2. pins: a pinned cell has bounds [v, v] in its decision set, `pinModel` holds the value in the start point;
 * 3. a toy whose net is linear in two lever intensities: forcing a lever off re-runs `robust_plan` with it fixed,
 *    the other lever stays at its cap, the deltas and the sentence follow, an impossible choice is "Not possible";
 * 4. the seed tenant: `min_risk_mix`, `vp_feasible`, `wave_plan` and `robust_plan` each answer a why-not;
 *    an impossible forced choice names the limit it breaks.
 */
import type { CompiledModel, Evaluation } from '@glidepath/engine';
import type { VariableDef } from '@glidepath/spec';
import { describe, expect, it } from 'vitest';
import { seedModel } from '../../test/helpers';
import { decisionSet } from '../decision-sets';
import { SolverError } from '../errors';
import type { SolverModel } from '../model';
import { runSolver } from '../run';
import type { ForcedDecision, SolverResult, WhyNotBase } from '../types';
import { formatDelta, formatValue } from './format';
import { pinModel } from './why-not';

const noYield = () => Promise.resolve();

const whyNot = (model: SolverModel, base: WhyNotBase, forced: ForcedDecision[], original?: SolverResult) =>
  runSolver(
    model,
    {
      problem: 'why_not',
      params: { base, forced, ...(original === undefined ? {} : { original: { status: original.status as 'feasible', changes: original.changes, metrics: original.metrics } }) },
    },
    { yield: noYield },
  ) as Promise<SolverResult<'why_not'>>;

describe('WHY-01 formatting', () => {
  it('formats per unit', () => {
    expect(formatValue('$M', 4.2)).toBe('$4.2M');
    expect(formatValue('$M', 1234.5)).toBe('$1,235M');
    expect(formatValue('$M', -3)).toBe('-$3M');
    expect(formatValue('%', 0.8)).toBe('80%');
    expect(formatValue('month', 3)).toBe('month 3');
    expect(formatValue('0/1', 1)).toBe('on');
    expect(formatValue('x', 1.25)).toBe('1.25x');
    expect(formatDelta('$M', 1.1)).toBe('+$1.1M');
    expect(formatDelta('%', -0.04)).toBe('-4 pts');
  });
});

// ---------------------------------------------------------------------------------------------------
// toy
// ---------------------------------------------------------------------------------------------------

const variable = (id: string, kind: VariableDef['kind'], dims: string[], min: number | null, max: number | null): VariableDef =>
  ({ id, kind, label: id, unit: '', type: 'number', dims, min, max, step: null, layer: 'test', role: 'driver', ui: { control: 'slider', hero: false }, scenario_varies: true }) as VariableDef;

const LEVERS = [
  { id: 'L01', input: 'lev.L01.x', gain: 12, cost: 6, conf: 0.6, label: 'Alpha' },
  { id: 'L09', input: 'lev.L09.x', gain: 6, cost: 1, conf: 0.9, label: 'Beta' },
] as const;

function toyModel(): SolverModel {
  const variables = [
    ...LEVERS.map((l) => variable(l.input, 'decision', [], 0, 2)),
    variable('lev.realize', 'simulation', ['lever'], 0, 1.2),
    variable('lev.conf', 'estimate', ['lever'], 0, 1),
  ];
  const values = new Map<string, number>();
  for (const l of LEVERS) {
    values.set(l.input, 1);
    values.set(`lev.realize[${l.id}]`, 1);
    values.set(`lev.conf[${l.id}]`, l.conf);
  }
  const net = (read: (cell: string) => number) => LEVERS.reduce((s, l) => s + (l.gain * read(`lev.realize[${l.id}]`) - l.cost) * read(l.input), 0);
  const evaluation = (vals: ReadonlyMap<string, number>): Evaluation => ({
    values: vals,
    overrides: new Map(),
    has: (cell) => vals.has(cell) || cell === 'res.net' || cell === 'res.bar',
    get: (cell) => {
      if (cell === 'res.net') return net((c) => vals.get(c)!);
      if (cell === 'res.bar') return 5;
      const v = vals.get(cell);
      if (v === undefined) throw new Error(`unknown cell ${cell}`);
      return v;
    },
  });
  const compiled = {
    evaluate: (v: ReadonlyMap<string, number>) => evaluation(v),
    rerun: (prev: Evaluation, changes: readonly { cell: string; value: number }[]) => {
      const v = new Map(prev.values);
      for (const c of changes) v.set(c.cell, c.value);
      return evaluation(v);
    },
    evaluateBatch: (from: Evaluation, input: { size: number; values: ReadonlyMap<string, Float64Array> }) => {
      const out = new Float64Array(input.size);
      for (let i = 0; i < input.size; i++) out[i] = net((cell) => input.values.get(cell)?.[i] ?? from.values.get(cell)!);
      return { size: input.size, values: new Map([['res.net', out]]), failed: new Uint8Array(input.size), errors: new Map<number, Error>() };
    },
  } as unknown as CompiledModel;
  return {
    compiled,
    base: evaluation(values),
    bundle: { variables },
    members: { lever: LEVERS.map((l) => ({ id: l.id, label: l.label, attrs: {} })) } as unknown as SolverModel['members'],
  };
}

const ROBUST: WhyNotBase = { problem: 'robust_plan', params: { scenarios: 120, seed: 11, bar: -50 } };

describe('WHY-01 pins and the toy', () => {
  const model = toyModel();

  it('a pinned cell has bounds [v, v] and the start point holds it', () => {
    const pinned = pinModel(model, [{ cell: 'lev.L01.x', value: 0.5 }]);
    const d = decisionSet(pinned, 'lever_intensity').find((x) => x.cell === 'lev.L01.x')!;
    expect([d.lo, d.hi, d.value]).toEqual([0.5, 0.5, 0.5]);
    const other = decisionSet(pinned, 'lever_intensity').find((x) => x.cell === 'lev.L09.x')!;
    expect([other.lo, other.hi]).toEqual([0, 2]);
    expect(model.base.get('lev.L01.x')).toBe(1);
  });

  it('forcing a lever off: it stays off, the other stays at its cap, net falls by the lever, the sentence says so', async () => {
    const free = (await runSolver(model, { problem: 'robust_plan', params: ROBUST.params }, { yield: noYield })) as SolverResult<'robust_plan'>;
    expect(free.detail!.mix.L01).toBeCloseTo(2, 9);
    const r = await whyNot(model, ROBUST, [{ kind: 'lever', lever: 'L01', level: 0 }]);
    const d = r.detail!;
    expect(d.possible).toBe(true);
    expect(d.breach).toBeNull();
    const moves = new Map(r.changes.map((c) => [c.cell, c.value]));
    expect(moves.get('lev.L01.x')).toBe(0);
    expect(moves.get('lev.L09.x')).toBeCloseTo(2, 9);
    const net = d.rows.find((x) => x.id === 'net')!;
    expect(net.original).toBeCloseTo(free.detail!.plan.expectedNet, 9);
    expect(net.delta!).toBeLessThan(0);
    expect(net.delta!).toBeCloseTo(-(free.detail!.plan.expectedNet - r.detail!.rows.find((x) => x.id === 'net')!.alternative!), 12);
    expect(d.sentence).toMatch(/^Keeping Alpha off costs \$[\d.,]+M of net savings/);
    expect(d.forced).toEqual([{ kind: 'lever', key: 'L01', label: 'Alpha', from: 0.5, to: 0, text: 'Keeping Alpha off' }]);
  });

  it('a given original is used as is (no second run)', async () => {
    const free = (await runSolver(model, { problem: 'robust_plan', params: ROBUST.params }, { yield: noYield })) as SolverResult;
    const a = await whyNot(model, ROBUST, [{ kind: 'cell', cell: 'lev.L01.x[]', value: 0.5 }], free);
    const b = await whyNot(model, ROBUST, [{ kind: 'cell', cell: 'lev.L01.x', value: 0.5 }]);
    expect(a.detail!.rows).toEqual(b.detail!.rows);
    expect(a.detail!.forced[0]!.text).toBe('Forcing Alpha to 0.5');
  });

  it('an impossible choice reads "Not possible" and names the bad-year bar', async () => {
    const params = { scenarios: 120, seed: 11 };
    // The best worst-year average is with the wide lever off: read it off a why-not, then ask for a bar just under it.
    const probe = await whyNot(model, { problem: 'robust_plan', params: { ...params, bar: -50 } }, [{ kind: 'lever', lever: 'L01', level: 0 }]);
    const best = probe.detail!.rows.find((x) => x.id === 'worst_avg')!.alternative!;
    const base: WhyNotBase = { problem: 'robust_plan', params: { ...params, bar: best - Math.abs(best) * 0.01 } };
    const r = await whyNot(model, base, [{ kind: 'lever', lever: 'L01', level: 1 }]);
    expect(r.status).toBe('infeasible');
    expect(r.detail!.possible).toBe(false);
    expect(r.detail!.sentence).toBe('Not possible: forcing Alpha breaks the bad-year bar limit.');
  });

  it('rejects bad input', async () => {
    await expect(whyNot(model, ROBUST, [])).rejects.toBeInstanceOf(SolverError);
    await expect(whyNot(model, ROBUST, [{ kind: 'lever', lever: 'L77', level: 0 }])).rejects.toThrow(/not a lever/);
    await expect(whyNot(model, ROBUST, [{ kind: 'lever', lever: 'L01', level: 2 }])).rejects.toThrow(/\[0, 1\]/);
    await expect(whyNot(model, ROBUST, [{ kind: 'cell', cell: 'lev.conf[L01]', value: 0.1 }])).rejects.toThrow(/held fixed/);
    await expect(whyNot(model, ROBUST, [{ kind: 'cell', cell: 'lev.L01.x', value: 9 }])).rejects.toThrow(/outside the range/);
  });
});

// ---------------------------------------------------------------------------------------------------
// seed tenant
// ---------------------------------------------------------------------------------------------------

describe('WHY-01 on the seed tenant', () => {
  const isLeverCell = (cell: string) => /^lev\.L\d+\./.test(cell);

  it('min_risk_mix: turning a chosen lever off costs something and the solver compensates', { timeout: 120_000 }, async () => {
    const model = await seedModel('C');
    const base: WhyNotBase = { problem: 'min_risk_mix', params: {} };
    const orig = (await runSolver(model, base, { yield: noYield })) as SolverResult;
    const lever = /^lev\.(L\d+)\./.exec(orig.changes.find((c) => isLeverCell(c.cell))!.cell)![1]!;
    const r = await whyNot(model, base, [{ kind: 'lever', lever, level: 0 }], orig);
    const d = r.detail!;
    expect(d.possible).toBe(true);
    expect(d.rows.map((x) => x.id)).toEqual(expect.arrayContaining(['net', 'one_time']));
    expect(d.sentence).toMatch(/^Keeping .+ off /);
    expect(d.sentence).toMatch(/the solver compensates by /);
    // the lever's inputs are at the floor in the saved alternative, or unmoved at it
    const moved = new Map(r.changes.map((c) => [c.cell, c.value]));
    for (const c of decisionSet(model, 'lever_intensity').filter((x) => x.id.startsWith(`lev.${lever}.`))) {
      expect(moved.get(c.cell) ?? model.base.get(c.cell)).toBe(c.min ?? c.lo);
    }
    expect(d.shifts.length).toBeGreaterThan(0);
  });

  it('min_risk_mix: forcing every chosen lever off is not possible and names the savings target', { timeout: 120_000 }, async () => {
    const model = await seedModel('C');
    const base: WhyNotBase = { problem: 'min_risk_mix', params: {} };
    const orig = (await runSolver(model, base, { yield: noYield })) as SolverResult;
    expect(orig.status).not.toBe('infeasible');
    const levers = [...new Set(decisionSet(model, 'lever_intensity').map((d) => /^lev\.(L\d+)\./.exec(d.id)?.[1]).filter((x): x is string => x !== undefined))];
    const r = await whyNot(model, base, levers.map((lever) => ({ kind: 'lever' as const, lever, level: 0 })), orig);
    expect(r.detail!.possible).toBe(false);
    expect(r.detail!.sentence).toMatch(/^Not possible: forcing .+ breaks the savings target limit\.$/);
  });

  it('vp_feasible, wave_plan and robust_plan each answer', { timeout: 300_000 }, async () => {
    const model = await seedModel('C');
    const vp: WhyNotBase = { problem: 'vp_feasible', params: {} };
    const vpOrig = (await runSolver(model, vp, { yield: noYield })) as SolverResult;
    const vpLever = /^lev\.(L\d+)\./.exec(vpOrig.changes.find((c) => isLeverCell(c.cell))!.cell)![1]!;
    expect((await whyNot(model, vp, [{ kind: 'lever', lever: vpLever, level: 0 }], vpOrig)).detail!.sentence.length).toBeGreaterThan(20);

    const wave: WhyNotBase = { problem: 'wave_plan', params: {} };
    const waveOrig = (await runSolver(model, wave, { yield: noYield })) as SolverResult<'wave_plan'>;
    const moved = waveOrig.detail!.levers[0]!;
    const w = await whyNot(model, wave, [{ kind: 'cell', cell: `lev.start[${moved.lever}]`, value: 1 }], waveOrig);
    expect(w.detail!.forced[0]!.text).toMatch(/^Starting .+ in month 1$/);
    expect(w.changes.find((c) => c.cell === `lev.start[${moved.lever}]`)?.value ?? 1).toBe(1);

    const rob: WhyNotBase = { problem: 'robust_plan', params: { scenarios: 120, bar: 40 } };
    const robOrig = (await runSolver(model, rob, { yield: noYield })) as SolverResult;
    const rl = /^lev\.(L\d+)\./.exec(robOrig.changes[0]!.cell)![1]!;
    const x = await whyNot(model, rob, [{ kind: 'lever', lever: rl, level: 0 }], robOrig);
    expect(x.detail!.rows.map((r) => r.id)).toContain('p_clear');
  });
});
