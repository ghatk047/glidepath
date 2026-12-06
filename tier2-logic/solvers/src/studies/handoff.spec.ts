import { describe, expect, it } from 'vitest';
import { buildHandoff, type HandoffTarget } from './handoff';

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
