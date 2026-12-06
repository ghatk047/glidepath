import { describe, expect, it } from 'vitest';
import { renewalPlan } from './renewal-plan';
import type { RenewalPlanContract, RenewalPlanInput } from './renewal-plan';

const contract = (over: Partial<RenewalPlanContract> & { id: string }): RenewalPlanContract => ({
  label: over.id,
  annualValue: 20,
  saving: 12,
  exitShare: 0,
  endMonth: '2027-07',
  noticeDays: 90,
  autoRenew: false,
  renewalTermMonths: 12,
  etfPct: null,
  locked: false,
  ...over,
});
const plan = (contracts: RenewalPlanContract[], over: Partial<RenewalPlanInput> = {}) =>
  renewalPlan({ contracts, free: 0, today: '2026-12-06', year: 2027, bar: null, ...over });
const row = (r: ReturnType<typeof plan>, id: string) => r.rows.find((x) => x.contract === id)!;

describe('renewalPlan toy', () => {
  it('respects the notice window: notice-by is the end minus the notice days; savings start at the end', () => {
    const r = row(plan([contract({ id: 'a' })]), 'a');
    expect(r.noticeBy).toBe('2027-04-02');
    expect(r.effective).toBe('2027-07-01');
    expect(r.action).toBe('renegotiate');
    expect(r.captured).toBeCloseTo(6, 9);
    expect(r.deferred).toBeCloseTo(6, 9);
  });

  it('an expired contract without auto-renew starts next month', () => {
    const r = row(plan([contract({ id: 'a', endMonth: '2026-06' })]), 'a');
    expect(r.effective).toBe('2027-01-01');
    expect(r.captured).toBeCloseTo(12, 9);
  });

  it('rolls an auto-renewing contract whose notice date has passed into its next term', () => {
    const r = row(plan([contract({ id: 'b', endMonth: '2027-03', autoRenew: true })]), 'b');
    expect(r.rolledTerms).toBe(1);
    expect(r.termEnd).toBe('2028-03-01');
    expect(r.noticeBy).toBe('2027-12-02');
    expect(r.action).toBe('locked');
    expect(r.lockReason).toBe('timing');
    expect(r.captured).toBe(0);
    // the same contract with notice still ahead is actionable at the end of this term
    const ok = row(plan([contract({ id: 'b', endMonth: '2027-06', autoRenew: true })]), 'b');
    expect(ok.rolledTerms).toBe(0);
    expect(ok.effective).toBe('2027-06-01');
    expect(ok.captured).toBeCloseTo(7, 9);
  });

  it('terminates early only when the in-year saving beats the fee', () => {
    const late = { id: 'd', endMonth: '2028-06', noticeDays: 30 };
    const pays = row(plan([contract({ ...late, etfPct: 0.1 })]), 'd');
    expect(pays.action).toBe('terminate_early');
    expect(pays.noticeBy).toBe('2026-12-06');
    expect(pays.effective).toBe('2027-02-01');
    expect(pays.fee).toBeCloseTo((0.1 * 20 * 16) / 12, 9);
    expect(pays.net).toBeCloseTo(11 - pays.fee, 9);
    const dear = row(plan([contract({ ...late, etfPct: 1 })]), 'd');
    expect(dear.action).toBe('locked');
    expect(dear.fee).toBe(0);
    expect(row(plan([contract({ ...late })]), 'd').action).toBe('locked'); // no fee on file: no early exit
  });

  it('never terminates early when waiting is as good', () => {
    const r = row(plan([contract({ id: 'e', endMonth: '2027-02', etfPct: 0.01, noticeDays: 30 })]), 'e');
    expect(r.action).toBe('renegotiate');
  });

  it('flags hard-locked contracts and totals the spend locked for the year', () => {
    const r = plan([
      contract({ id: 'sabre', locked: true, annualValue: 30, endMonth: '2029-06', etfPct: 0.1 }),
      contract({ id: 'late', annualValue: 7, endMonth: '2028-09' }),
      contract({ id: 'a' }),
    ]);
    expect(row(r, 'sabre').action).toBe('locked');
    expect(row(r, 'sabre').lockReason).toBe('flag');
    expect(row(r, 'sabre').noticeBy).toBeNull();
    expect(r.totals.lockedSpend).toBeCloseTo(37, 9);
    expect(r.totals.lockedContracts).toEqual(['late', 'sabre']);
  });

  it('names exits, and contracts no lever acts on', () => {
    const r = plan([contract({ id: 'x', exitShare: 0.6 }), contract({ id: 'n', saving: 0 })]);
    expect(row(r, 'x').action).toBe('exit');
    expect(row(r, 'n').action).toBe('none');
  });

  it('orders the sequence by notice-by and totals the plan', () => {
    const r = plan(
      [contract({ id: 'a', endMonth: '2027-09' }), contract({ id: 'b', endMonth: '2027-03' }), contract({ id: 'c', locked: true })],
      { free: 3 },
    );
    expect(r.rows.map((x) => x.contract)).toEqual(['b', 'a', 'c']);
    expect(r.totals.unconstrained).toBeCloseTo(3 + 36, 9);
    expect(r.totals.captured).toBeCloseTo(3 + 12 * (10 / 12) + 12 * (4 / 12), 9);
    expect(r.totals.net).toBeCloseTo(r.totals.captured, 9);
  });

  it('finds the month the run-rate reaches the bar, or the gap', () => {
    const cs = [contract({ id: 'a', endMonth: '2027-04', saving: 10 }), contract({ id: 'b', endMonth: '2027-10', saving: 10 })];
    const hit = plan(cs, { free: 5, bar: 25 });
    expect(hit.hitMonth).toBe(10);
    expect(hit.hitDate).toBe('2027-10');
    expect(hit.gap).toBe(0);
    const miss = plan([...cs, contract({ id: 'c', locked: true, saving: 10 })], { free: 5, bar: 35 });
    expect(miss.hitMonth).toBeNull();
    expect(miss.gap).toBeCloseTo(10, 9);
    expect(plan(cs, { free: 5, bar: 4 }).hitMonth).toBe(1);
  });

  it('is deterministic and refuses bad input', () => {
    const cs = [contract({ id: 'a' }), contract({ id: 'b', endMonth: '2027-03', autoRenew: true })];
    expect(plan(cs)).toEqual(plan([...cs].reverse()));
    expect(() => plan([contract({ id: 'a', endMonth: '2027-13' })])).toThrow(/YYYY-MM/);
    expect(() => renewalPlan({ contracts: [], free: 0, today: 'nope', year: 2027, bar: null })).toThrow(/date/);
    expect(() => plan([contract({ id: 'a', autoRenew: true, renewalTermMonths: 0, endMonth: '2026-01' })])).toThrow(/renewalTermMonths/);
  });
});
