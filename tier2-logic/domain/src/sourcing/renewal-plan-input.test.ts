// CRT-01: the renewal plan's input from toy lines and savings (the seed run with the solver is in @glidepath/server).
import type { Member, TenantMembers } from '@glidepath/spec';
import { describe, expect, it } from 'vitest';
import { engineCell } from '../views/read';
import type { ViewEvaluation } from '../views/types';
import { readSourcingParams } from './index';
import type { SourcingLine } from './index';
import { renewalPlanInputs } from './renewal-plan-input';

const near = (a: number, b: number, tol = 1e-9) => expect(Math.abs(a - b), `${a} vs ${b}`).toBeLessThanOrEqual(Math.max(tol * Math.abs(b), tol));

const line = (over: Partial<SourcingLine> & { id: string }): SourcingLine => ({
  label: over.id, pool: 'software', vendor: 'Acme', vendorKey: null, qty: 1, unit: 'seat', addr: 'addressable',
  inScope: true, memo: false, leverIds: [], amount: 1, outlay: 1, ...over,
});

describe('renewalPlanInputs (toy)', () => {
  const members = {
    pool: [{ id: 'software' }, { id: 'cloud' }],
    lever: [{ id: 'L1', order: 1 }, { id: 'L9', order: 2 }],
  } as unknown as TenantMembers;
  // L1: run-rate 10, in-year 5 -> scale 0.5; 8 on software and 2 on cloud. L9: rr 4, iy 4; 4 on software.
  const cells = new Map<string, number>([
    [engineCell('lev.iy', 'L1'), 5], [engineCell('lev.rr', 'L1'), 10],
    [engineCell('lev.eff', 'L1,software'), 8], [engineCell('lev.eff', 'L1,cloud'), 2],
    [engineCell('lev.iy', 'L9'), 4], [engineCell('lev.rr', 'L9'), 4], [engineCell('lev.eff', 'L9,software'), 4],
    [engineCell('res.bar'), 7],
  ]);
  const ev: ViewEvaluation = { get: (c) => cells.get(c) ?? 0, has: (c) => cells.has(c) };
  const params = readSourcingParams([
    { id: 'asof_year', value: 2026, min: 2025, max: 2030, step: 1 },
    { id: 'asof_month', value: 12, min: 1, max: 12, step: 1 },
  ] as unknown as Member[]);
  // software pool: s1 (acme, 1.0, levers L1) + s2 (3.0, L9) + s3 uncontracted (1.0); cloud: c1 uncontracted
  const lines = [
    line({ id: 's1', outlay: 1, leverIds: ['L1'] }),
    line({ id: 's2', outlay: 3, leverIds: ['L9'] }),
    line({ id: 's3', outlay: 1 }),
    line({ id: 'c1', pool: 'cloud', outlay: 2 }),
  ];
  const contract = (id: string, ls: string[], extra: Record<string, unknown> = {}) =>
    ({ id, label: id, lines: ls, renewal_month: '2027-07', notice_days: 90, term_months: 36, auto_renew: 0, ...extra }) as unknown as Member;
  const run = (cs: Member[], ls: SourcingLine[] = lines) => renewalPlanInputs({ ev, members, contracts: cs, lines: ls, params, year: 2027 });

  it('attributes lever savings by pool share to the levers that can act, the rest is free; reads the bar and today', () => {
    const r = run([contract('a', ['s1']), contract('b', ['s2'], { etf_pct: 0.4, exit_levers: ['L9'] })]);
    // L1 software in-year = 8 x 0.5 = 4, a holds 1/5 of the software pool -> 0.8; L9 = 4, b holds 3/5 -> 2.4
    near(r.contracts[0]!.saving, 0.8);
    near(r.contracts[1]!.saving, 2.4);
    expect(r.contracts[0]!.exitShare).toBe(0);
    expect(r.contracts[1]!.exitShare).toBe(1);
    expect(r.contracts[0]!.etfPct).toBeNull();
    expect(r.contracts[1]!.etfPct).toBe(0.4);
    near(r.free, 4 + 1 + 4 - 0.8 - 2.4); // L1 software 4 + cloud 1 + L9 4, less the attributed
    expect(r.today).toBe('2026-12-01');
    expect(r.bar).toBe(7);
    expect(r.year).toBe(2027);
  });

  it('`levers` replaces the levers its lines name (the others stay free); renewal term defaults to the term', () => {
    const r = run([contract('a', ['s1'], { levers: ['L9'] })]);
    near(r.contracts[0]!.saving, 0.8); // L9 on the software pool x a's fifth of it; L1 (its line's own lever) no longer counts
    near(r.free, 4 + 1 + 4 - 0.8);
    expect(r.contracts[0]!.renewalTermMonths).toBe(36);
    expect(run([contract('a', ['s1'], { renewal_term_months: 12 })]).contracts[0]!.renewalTermMonths).toBe(12);
  });

  it('locks by flag, or when every line is locked', () => {
    const all = lines.map((l) => (l.id === 's1' ? { ...l, addr: 'locked' } : l));
    expect(run([contract('a', ['s1'])], all).contracts[0]!.locked).toBe(true);
    expect(run([contract('a', ['s1', 's3'])], all).contracts[0]!.locked).toBe(false);
    expect(run([contract('a', ['s1'], { locked: 1 })]).contracts[0]!.locked).toBe(true);
  });
});
