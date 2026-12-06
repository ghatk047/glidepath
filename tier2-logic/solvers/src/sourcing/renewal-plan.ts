/**
 * CRT-01 · renewal plan: when each contract can actually be acted on, what the scenario's levers earn on it in the plan
 * year given that timing, and the month the plan reaches the gross bar. Pure, deterministic, no IO, no clock: `today`
 * is an input. Every number comes from the input (engine savings, contract terms, the tenant's data).
 *
 * Model (all money $M, plan year = one calendar year, CY27 in the demo)
 * - A contract's `saving` is what the scenario's levers earn on its pools in the plan year if it were free from January
 *   (Σ over the levers that can act on it of s_X(p) x the contract's share of pool p, the LIX-01 in-year savings). What the
 *   levers earn on spend no contract covers (`free`) starts at once.
 * - Term end = the first day of `endMonth`; notice-by = end - noticeDays.
 *   - Auto-renew: notice-by must still be ahead (>= today) or the contract rolls into its next term (end + renewalTermMonths,
 *     repeated); the effective date is the end of the first term whose notice-by is not past.
 *   - No auto-renew: the contract simply ends; effective = its end (today, rounded up to the next month, when it has already
 *     ended). Notice-by is when to open the renegotiation.
 * - Savings start the first of the month on or after the effective date; in-year capture = saving x (months of the plan
 *   year from then on) / 12: nothing when it starts after the plan year, all of it when before. (The ramp already inside
 *   s_X is not re-timed: a flat share of the year is an approximation, stated, not hidden.)
 * - Early termination (only when the contract has a fee `etfPct`, is not hard-locked, and would end later): serve notice
 *   today, out `noticeDays` later (first of the next month); fee = etfPct x annualValue x months saved / 12, charged
 *   against the plan year. Chosen only when its in-year capture less the fee beats waiting (strictly: it pays back).
 * - Locked: a hard-locked contract (data flag, or every line addressability "locked") never acts; a contract whose
 *   effective date falls after the plan year (and that is not terminated early) is locked for the year by timing.
 *   `lockedSpend` is the annual value of both.
 * - Action: `locked`; `terminate_early`; else `exit` when at least half of its saving comes from exit-type levers
 *   (`exitShare`), else `renegotiate`; `none` when no lever acts on it and it is not locked.
 *
 * Algorithm: contracts are independent (no shared capacity), so the best plan is the best option per contract, taken
 * exactly (wait versus terminate early); the sequence is by notice-by date. The bar month scans the run-rate each month
 * from January of the plan year (savings of every contract effective by then, plus `free`) over `HORIZON_MONTHS` and reports
 * the first month at or above `bar` (1 = January of the plan year; above 12 = after it), or the gap at the plan year's end.
 */

export const HORIZON_MONTHS = 36;
const EPS = 1e-9;
const MONTHS = 12;
const DAY_MS = 86_400_000;
const PAD_MONTH = 2;
const PAD_YEAR = 4;
/** A contract's saving is an exit when at least this share of it comes from exit-type levers. */
const EXIT_MAJORITY = 0.5;
const DATE_END = 10;

export type RenewalAction = 'renegotiate' | 'exit' | 'terminate_early' | 'locked' | 'none';
export type RenewalLockReason = 'flag' | 'timing';

export interface RenewalPlanContract {
  readonly id: string;
  readonly label: string;
  /** Annual value, $M. */
  readonly annualValue: number;
  /** Plan-year saving the levers earn on it when free from January, $M. */
  readonly saving: number;
  /** Share 0..1 of `saving` from exit-type levers. */
  readonly exitShare: number;
  /** Term end: `YYYY-MM`, the first day of that month. */
  readonly endMonth: string;
  readonly noticeDays: number;
  readonly autoRenew: boolean;
  /** Length of a renewal term, months (> 0 for an auto-renewing contract). */
  readonly renewalTermMonths: number;
  /** Early-termination fee as a share of the annual value per year saved; null = no early exit. */
  readonly etfPct: number | null;
  /** Hard lock (a data flag or all lines locked): never acted on. */
  readonly locked: boolean;
}

export interface RenewalPlanInput {
  readonly contracts: readonly RenewalPlanContract[];
  /** Plan-year saving on spend no contract covers, $M. */
  readonly free: number;
  /** Today, `YYYY-MM-DD`. */
  readonly today: string;
  /** The plan's calendar year. */
  readonly year: number;
  /** The gross bar to clear, $M (null: no bar). */
  readonly bar: number | null;
}

export interface RenewalPlanRow {
  readonly contract: string;
  readonly label: string;
  readonly action: RenewalAction;
  readonly lockReason: RenewalLockReason | null;
  readonly annualValue: number;
  /** Plan-year saving if free from January. */
  readonly saving: number;
  /** `YYYY-MM-DD`: when to serve notice / open the renegotiation (today for an early termination; null for a hard lock). */
  readonly noticeBy: string | null;
  /** Normal term end the notice refers to, `YYYY-MM-DD` (rolled forward for an auto-renewal). */
  readonly termEnd: string;
  /** `YYYY-MM-DD`: first day the saving can start; null for a hard lock. */
  readonly effective: string | null;
  /** Months the contract rolled into a new term because notice was missed (auto-renew). */
  readonly rolledTerms: number;
  /** In-year saving captured, $M, before the fee. */
  readonly captured: number;
  /** Early-termination fee, $M (0 unless `terminate_early`). */
  readonly fee: number;
  /** `captured - fee`. */
  readonly net: number;
  /** Saving pushed out of the plan year by the timing (`saving - captured`). */
  readonly deferred: number;
}

export interface RenewalPlanResult {
  readonly today: string;
  readonly year: number;
  /** Every contract, in notice-by order (those with none last), then id. */
  readonly rows: readonly RenewalPlanRow[];
  readonly totals: {
    /** Annual value of the contracts locked for the plan year, $M. */
    readonly lockedSpend: number;
    readonly lockedContracts: readonly string[];
    /** What every lever would earn with no contract timing (`free` + Σ saving). */
    readonly unconstrained: number;
    /** In-year saving captured, plan year (`free` + Σ captured), before fees. */
    readonly captured: number;
    readonly fees: number;
    readonly net: number;
    readonly deferred: number;
  };
  readonly bar: number | null;
  /** First month (1 = January of the plan year) the run-rate reaches the bar; null = not within the horizon. */
  readonly hitMonth: number | null;
  /** `YYYY-MM` of `hitMonth`. */
  readonly hitDate: string | null;
  /** max(0, bar - run-rate at the end of the plan year); 0 without a bar. */
  readonly gap: number;
  /** Run-rate by month from January of the plan year, `HORIZON_MONTHS` entries, $M (annualised, gross of fees). */
  readonly runRate: readonly number[];
}

export class RenewalPlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RenewalPlanError';
  }
}

const pad = (n: number, w = PAD_MONTH): string => String(n).padStart(w, '0');
const monthIdx = (year: number, month: number): number => year * MONTHS + (month - 1);
const isoMonth = (idx: number): string => `${pad(Math.floor(idx / MONTHS), PAD_YEAR)}-${pad((idx % MONTHS) + 1)}`;
const firstDayMs = (idx: number): number => Date.UTC(Math.floor(idx / MONTHS), idx % MONTHS, 1);
const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, DATE_END);

function parseDay(s: string, where: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const ms = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN;
  if (Number.isNaN(ms) || isoDay(ms) !== s) throw new RenewalPlanError(`${where} must be a YYYY-MM-DD date, got '${s}'`);
  return ms;
}
function parseMonth(s: string, where: string): number {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(s);
  if (!m) throw new RenewalPlanError(`${where} must be YYYY-MM, got '${s}'`);
  return monthIdx(Number(m[1]), Number(m[2]));
}
/** The month index of the first month starting on or after a day. */
const monthOnOrAfter = (ms: number): number => {
  const d = new Date(ms);
  const idx = monthIdx(d.getUTCFullYear(), d.getUTCMonth() + 1);
  return d.getUTCDate() === 1 ? idx : idx + 1;
};

/** Plan-year share captured when savings start at month index `start`. */
const share = (start: number, yearStart: number): number =>
  Math.min(1, Math.max(0, (yearStart + MONTHS - Math.max(start, yearStart)) / MONTHS));

interface Timing {
  readonly end: number;
  readonly noticeMs: number;
  readonly rolled: number;
  readonly start: number;
}

function timing(c: RenewalPlanContract, todayMs: number): Timing {
  let end = parseMonth(c.endMonth, `contract ${c.id}: endMonth`);
  let noticeMs = firstDayMs(end) - c.noticeDays * DAY_MS;
  let rolled = 0;
  if (c.autoRenew) {
    if (!(c.renewalTermMonths > 0)) throw new RenewalPlanError(`contract ${c.id}: renewalTermMonths must be positive for an auto-renewing contract`);
    while (noticeMs < todayMs) {
      end += c.renewalTermMonths;
      rolled += 1;
      noticeMs = firstDayMs(end) - c.noticeDays * DAY_MS;
    }
    return { end, noticeMs, rolled, start: end };
  }
  return { end, noticeMs, rolled, start: Math.max(end, monthOnOrAfter(todayMs)) };
}

export function renewalPlan(input: RenewalPlanInput): RenewalPlanResult {
  const todayMs = parseDay(input.today, 'today');
  const yearStart = monthIdx(input.year, 1);
  const planEnd = yearStart + MONTHS;
  for (const c of input.contracts) {
    for (const [k, v] of [['annualValue', c.annualValue], ['saving', c.saving], ['noticeDays', c.noticeDays]] as const) {
      if (!Number.isFinite(v) || v < 0) throw new RenewalPlanError(`contract ${c.id}: ${k} must be a number >= 0`);
    }
    if (c.etfPct !== null && (!Number.isFinite(c.etfPct) || c.etfPct < 0)) throw new RenewalPlanError(`contract ${c.id}: etfPct must be a number >= 0`);
  }

  // Month index each contract's saving starts at (Infinity: never), for the run-rate scan.
  const starts: number[] = [];
  const rows: RenewalPlanRow[] = input.contracts.map((c) => {
    const t = timing(c, todayMs);
    const base = {
      contract: c.id,
      label: c.label,
      annualValue: c.annualValue,
      saving: c.saving,
      rolledTerms: t.rolled,
    };
    if (c.locked) {
      starts.push(Number.POSITIVE_INFINITY);
      return { ...base, action: 'locked', lockReason: 'flag', noticeBy: null, termEnd: isoDay(firstDayMs(t.end)), effective: null, captured: 0, fee: 0, net: 0, deferred: c.saving };
    }
    const wait = c.saving * share(t.start, yearStart);
    // Early exit: notice served today, out noticeDays later; fee on the months it saves.
    let early: { start: number; fee: number; net: number } | null = null;
    if (c.etfPct !== null && c.saving > EPS) {
      const out = monthOnOrAfter(todayMs + c.noticeDays * DAY_MS);
      if (out < t.start) {
        const fee = (c.etfPct * c.annualValue * (t.start - out)) / MONTHS;
        const net = c.saving * share(out, yearStart) - fee;
        if (net > wait + EPS) early = { start: out, fee, net };
      }
    }
    const startIdx = early ? early.start : t.start;
    starts.push(startIdx);
    const captured = c.saving * share(startIdx, yearStart);
    const timed = startIdx >= planEnd;
    const action: RenewalAction = early
      ? 'terminate_early'
      : timed
        ? 'locked'
        : c.saving <= EPS
          ? 'none'
          : c.exitShare >= EXIT_MAJORITY
            ? 'exit'
            : 'renegotiate';
    return {
      ...base,
      action,
      lockReason: action === 'locked' ? 'timing' : null,
      noticeBy: early ? input.today : isoDay(t.noticeMs),
      termEnd: isoDay(firstDayMs(t.end)),
      effective: isoDay(firstDayMs(startIdx)),
      captured,
      fee: early ? early.fee : 0,
      net: captured - (early ? early.fee : 0),
      deferred: c.saving - captured,
    };
  });

  const order = rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const an = a.r.noticeBy ?? '￿';
      const bn = b.r.noticeBy ?? '￿';
      return an < bn ? -1 : an > bn ? 1 : a.r.contract < b.r.contract ? -1 : a.r.contract > b.r.contract ? 1 : 0;
    });
  const sorted = order.map((o) => o.r);

  const sum = (f: (r: RenewalPlanRow) => number): number => rows.reduce((s, r) => s + f(r), 0);
  const locked = rows.filter((r) => r.action === 'locked');
  const runRate = Array.from({ length: HORIZON_MONTHS }, (_, m) => {
    const at = yearStart + m;
    let total = input.free;
    input.contracts.forEach((c, i) => {
      if (starts[i]! <= at) total += c.saving;
    });
    return total;
  });
  const bar = input.bar;
  const hit = bar === null ? -1 : runRate.findIndex((v) => v >= bar - EPS);
  return {
    today: input.today,
    year: input.year,
    rows: sorted,
    totals: {
      lockedSpend: locked.reduce((s, r) => s + r.annualValue, 0),
      lockedContracts: locked.map((r) => r.contract).sort(),
      unconstrained: input.free + sum((r) => r.saving),
      captured: input.free + sum((r) => r.captured),
      fees: sum((r) => r.fee),
      net: input.free + sum((r) => r.net),
      deferred: sum((r) => r.deferred),
    },
    bar,
    hitMonth: hit >= 0 ? hit + 1 : null,
    hitDate: hit >= 0 ? isoMonth(yearStart + hit) : null,
    gap: bar === null ? 0 : Math.max(0, bar - runRate[MONTHS - 1]!),
    runRate,
  };
}
