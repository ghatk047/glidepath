// CRT-01: the renewal plan's input from the scenario: the contracts' terms (tenant `contract` members), the lever
// savings by pool (LIX-01's s_X(p), engine outputs) attributed to the contracts by their share of each pool, and the
// gross bar. Pure; the solver (@glidepath/solvers `renewalPlan`) takes this shape (structurally; domain does not import solvers).
import type { Member, TenantMembers } from '@glidepath/spec';
import { leverPoolSavings } from '../interactions';
import { valueOf } from '../views/read';
import type { ViewEvaluation } from '../views/types';
import { counted } from './lines';
import { SOURCING_PARAM_KEYS as K, SourcingDataError, flag, memberLabel, numOrUndef, requiredNum, str, strings } from './params';
import type { SourcingParamsLookup } from './params';
import defaults from './renewal-defaults.json';
import type { SourcingLine } from './types';

/** The engine cell the bar is read from. */
export const RENEWAL_BAR_CELL = 'res.bar';

export interface RenewalPlanContractInput {
  readonly id: string;
  readonly label: string;
  readonly annualValue: number;
  readonly saving: number;
  readonly exitShare: number;
  readonly endMonth: string;
  readonly noticeDays: number;
  readonly autoRenew: boolean;
  readonly renewalTermMonths: number;
  readonly etfPct: number | null;
  readonly locked: boolean;
}

export interface RenewalPlanInputs {
  readonly contracts: readonly RenewalPlanContractInput[];
  readonly free: number;
  readonly today: string;
  readonly year: number;
  readonly bar: number | null;
}

export interface RenewalPlanInputArgs {
  readonly ev: ViewEvaluation;
  readonly members: TenantMembers;
  readonly contracts: readonly Member[];
  readonly lines: readonly SourcingLine[];
  readonly params: SourcingParamsLookup;
  /** The plan's calendar year (the tenant's target year). */
  readonly year: number;
  /** `YYYY-MM-DD`; absent: the first day of the as-of month of the sourcing parameters, like the renewal calendar. */
  readonly today?: string;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/**
 * Contract terms (`contract` members; optional attributes in brackets): `renewal_month` `YYYY-MM` (the term end),
 * `notice_days`, `auto_renew`, `term_months`, [`renewal_term_months`] (defaults to `term_months`), [`etf_pct`] (early-termination
 * fee per year saved, as a share of the annual value; none = no early exit), [`locked`] (1 = locked for the plan year),
 * [`levers`] (lever ids that can act on it; default: the levers named by its lines), [`exit_levers`] (default `renewal-defaults.json`).
 * A contract is also locked when every one of its lines is addressability "locked".
 */
export function renewalPlanInputs(args: RenewalPlanInputArgs): RenewalPlanInputs {
  const { ev, members, params } = args;
  const outlay = new Map(args.lines.map((l) => [l.id, l] as const));
  const poolTotal = new Map<string, number>();
  for (const l of args.lines) if (counted(l)) poolTotal.set(l.pool, (poolTotal.get(l.pool) ?? 0) + l.outlay);
  const savings = leverPoolSavings(ev, members);
  let total = 0;
  for (const byPool of savings.values()) for (const v of byPool.values()) total += v;

  let attributed = 0;
  const contracts = args.contracts.map((c): RenewalPlanContractInput => {
    const lines = strings(c['lines']).map((id) => outlay.get(id)).filter((l): l is SourcingLine => l !== undefined);
    const byPool = new Map<string, number>();
    for (const l of lines) if (counted(l)) byPool.set(l.pool, (byPool.get(l.pool) ?? 0) + l.outlay);
    const named = strings(c['levers']);
    const levers = new Set(named.length > 0 ? named : lines.flatMap((l) => l.leverIds));
    const exitNamed = strings(c['exit_levers']);
    const exit = new Set(exitNamed.length > 0 ? exitNamed : defaults.exitLevers);
    let saving = 0;
    let exitSaving = 0;
    for (const x of levers) {
      for (const [pool, value] of savings.get(x) ?? []) {
        const denominator = poolTotal.get(pool) ?? 0;
        const part = denominator > 0 ? value * ((byPool.get(pool) ?? 0) / denominator) : 0;
        saving += part;
        if (exit.has(x)) exitSaving += part;
      }
    }
    attributed += saving;
    const term = requiredNum(c, 'term_months', 'contract');
    const etf = numOrUndef(c['etf_pct']);
    return {
      id: c.id,
      label: memberLabel(c),
      annualValue: lines.reduce((s, l) => s + l.outlay, 0),
      saving,
      exitShare: saving > 0 ? exitSaving / saving : 0,
      endMonth: str(c, 'renewal_month'),
      noticeDays: requiredNum(c, 'notice_days', 'contract'),
      autoRenew: flag(c['auto_renew']),
      renewalTermMonths: numOrUndef(c['renewal_term_months']) ?? term,
      etfPct: etf === undefined ? null : etf,
      locked: flag(c['locked']) || (lines.length > 0 && lines.every((l) => l.addr === 'locked')),
    };
  });

  const today = args.today ?? `${String(params.value(K.asofYear)).padStart(4, '0')}-${pad(params.value(K.asofMonth))}-01`;
  if (!Number.isFinite(args.year)) throw new SourcingDataError('the plan year is not a number');
  const bar = ev.has(RENEWAL_BAR_CELL) ? valueOf(ev, RENEWAL_BAR_CELL) : null;
  return { contracts, free: Math.max(0, total - attributed), today, year: args.year, bar };
}
