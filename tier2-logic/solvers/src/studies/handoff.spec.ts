import { describe, expect, it } from 'vitest';
import { buildHandoff, priceHandoff, rateFigure, type HandoffTarget, type PriceRun } from './handoff';

const entries: HandoffTarget[] = [
  { id: 'a', lever: 'L01', var: 'x.rate', target: 'x.out' },
  { id: 'b', lever: 'L02', var: 'x.rate', target: 'x.out', ot: 'x.one', member: 'M2' },
  { id: 'c', lever: 'L03', var: 'x.rate', target: 'x.out' },
];
const now: Record<string, number> = { 'x.rate[L01]': 0.2, 'x.rate[M2]': 0.1, 'x.one[M2]': 5 };
const current = (v: string, m: string) => now[`${v}[${m}]`];

describe('buildHandoff (STU-01)', () => {
  it('sets each input to the study figure, with its one-time input, and lists the rows', () => {
    const h = buildHandoff(entries, { a: { value: 0.3 }, b: { value: 0.15, oneTime: 7 } }, current);
    expect(h.changes).toEqual([
      { target: 'variable', cell: 'x.rate[L01]', value: 0.3 },
      { target: 'variable', cell: 'x.rate[M2]', value: 0.15 },
      { target: 'variable', cell: 'x.one[M2]', value: 7 },
    ]);
    expect(h.rows.map((r) => [r.lever, r.from, r.to])).toEqual([['L01', 0.2, 0.3], ['L02', 0.1, 0.15], ['L02', 5, 7]]);
  });
  it('leaves out inputs already at the figure, so a repeat is a no-op', () => {
    const h = buildHandoff(entries, { a: { value: 0.2 } }, current);
    expect(h.changes).toEqual([]);
  });
  it('names the entries it cannot map: no figure, or an input the model lacks', () => {
    const h = buildHandoff(entries, { a: { value: 0.3 }, c: { value: 1 } }, current);
    expect(h.unmapped).toEqual(['b', 'c']);
    expect(h.changes).toHaveLength(1);
  });
  it('a figure that is not a number is a warning, never a change', () => {
    const h = buildHandoff(entries, { a: { value: Number.NaN } }, current);
    expect(h.changes).toEqual([]);
    expect(h.warnings).toEqual(['a: not a number']);
  });
});

describe('rateFigure (STU-01)', () => {
  it('is the saving over what it covered when inside the range', () => {
    expect(rateFigure(3, 20, [0, 0.25])).toEqual({ value: 0.15, capped: null });
  });
  it('is clamped to the max and says so', () => {
    expect(rateFigure(10, 20, [0, 0.25])).toEqual({ value: 0.25, capped: 'max' });
  });
  it('is clamped to the min and says so', () => {
    expect(rateFigure(1, 20, [0.1, 0.25])).toEqual({ value: 0.1, capped: 'min' });
    expect(rateFigure(-1, 20, [0, 0.25])).toEqual({ value: 0, capped: 'min' });
  });
  it('is a warning, never a figure, when nothing was covered', () => {
    expect(rateFigure(3, 0, [0, 0.25])).toHaveProperty('warning');
    expect(rateFigure(3, -1, [0, 0.25])).toHaveProperty('warning');
  });
});

describe('priceHandoff (STU-01)', () => {
  const base = new Map<string, number>([['res.net', 100], ['lev.rr[L01]', 10], ['lev.rr[L02]', 5]]);
  const run: PriceRun = {
    model: { base: base as never, bundle: { variables: [{ id: 'x.rate', unit: '%' }, { id: 'x.one', unit: '$M' }] } as never },
    evaluateBatch: async (input) => {
      expect(input.size).toBe(1);
      return { size: 1, values: new Map([['res.net', Float64Array.of(103)], ['lev.rr[L01]', Float64Array.of(13)]]), failed: new Uint8Array(1), errors: new Map() } as never;
    },
  };
  const row = (lever: string, v: string) => ({ lever, var: v, member: '', from: 0.1, to: 0.2, capped: null, kept: false });
  it('reads the net and each lever\'s run-rate before and after, once per lever in the sum', async () => {
    const p = await priceHandoff(run, [{ target: 'variable', cell: 'x.rate' as never, value: 0.2 }], [row('L01', 'x.rate'), row('L01', 'x.one'), row('L02', 'x.rate')]);
    expect(p.net).toEqual({ from: 100, to: 103 });
    expect(p.rows.map((r) => [r.rate, r.rr])).toEqual([[true, { from: 10, to: 13 }], [false, { from: 10, to: 13 }], [true, { from: 5, to: 5 }]]);
    expect(p.assumed).toBe(15);
  });
});
