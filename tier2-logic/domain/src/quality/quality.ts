// SQW-01: the savings quality waterfall — gross identified savings classified along four axes per lever, as a pure
// view over the scenario's evaluation, the lever members and the tenant's `lever_quality` overrides. The shares are
// data (defaults.json, the tenant's `lever_quality` members); the engine and the spec are untouched, so no existing
// node or golden value moves.
//
// Basis: CY27 in-year (`lev.iy`, Σ = `res.tot_iy`), the basis of `res.net`, the bar and the target.
//
// Axes, each a share 0..1 of a lever (`hard`, `recurring`, `avoid` are independent fractions applied in sequence):
//   soft          = gross × (1 − hard)                        productivity / capacity freed, not cash
//   avoidance     = (gross − soft) × avoid                    stops growth not yet happened: no CY26 baseline reduction
//   oneTime       = (gross − soft − avoidance) × (1 − recurring)   cash that does not repeat
//   hardRecurring = (gross − soft − avoidance) × recurring    hard, recurring, budget-reducing
// so gross = soft + avoidance + oneTime + hardRecurring for every lever and in total. `capex` splits hardRecurring:
// capex = hardRecurring × capex share, opex the rest; its default is the engine's own capex share of the lever's
// saving (`lev.cx`), so it follows the baseline's capex mix until a tenant overrides it.
//
// Target (cash basis, as `res.net = res.tot_iy − res.tot_ot_it`): the cash that counts is gross − soft − avoidance
// (one-time savings are cash in CY27, so they count; they are shown apart because they do not repeat) less the
// one-time cost charged to IT. It is compared with the same bar as `res.gap` (`res.bar`).
import type { Member, TenantMembers } from '@glidepath/spec';
import type { JsonObject, JsonValue, StructuralChange } from '../changeset';
import { LEVER_QUALITY_DIM, QUALITY_AXES } from '../validation';
import { LEVER_DIM, LEVER_FAMILY_ATTRIBUTE, leverGroupOf } from '../views/levers';
import { attrOf, contractCell, inDisplayOrder, labelOf, membersOf, valueOf } from '../views/read';
import type { ViewEvaluation } from '../views/types';
import defaults from './defaults.json';
import type { QualityAxis, QualityLeverRow, QualityShares, QualityStep, SavingsQualityView } from './types';

/** The engine cells the view reads, verbatim from formula_graph.json. */
export const QUALITY_CELLS = {
  inYear: 'lev.iy',
  totalInYear: 'res.tot_iy',
  capexShare: 'lev.cx',
  costToAchieve: 'res.tot_ot_it',
  net: 'res.net',
  bar: 'res.bar',
  target: 'res.target',
  gap: 'res.gap',
} as const;

type Partial3 = Partial<Record<'hard' | 'recurring' | 'avoid', number>>;
interface DefaultsFile {
  readonly default: Required<Partial3>;
  readonly tags: Readonly<Record<string, Partial3>>;
  readonly families: Readonly<Record<string, Partial3>>;
  readonly levers: Readonly<Record<string, Partial3>>;
}
const DEFAULTS: DefaultsFile = defaults;
const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/**
 * The default `hard`, `recurring` and `avoid` of a lever: the file's `default`, then the entry of its family tag,
 * of its family (`category`, verbatim) and of its own id, each overriding only the axes it names.
 */
export function leverQualityDefaults(lever: Member): Required<Partial3> {
  const family = attrOf(lever, LEVER_FAMILY_ATTRIBUTE);
  const tag = family === undefined ? undefined : leverGroupOf(family).tag;
  return {
    ...DEFAULTS.default,
    ...(tag === undefined ? {} : own(DEFAULTS.tags, tag)),
    ...(family === undefined ? {} : own(DEFAULTS.families, family)),
    ...own(DEFAULTS.levers, lever.id),
  };
}

const isObject = (v: JsonValue | undefined): v is JsonObject =>
  v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v);

/** The axes a `lever_quality` member (`{ id, label, ...attrs }`) or a stored row's attrs name, each a finite 0..1. */
export function leverQualityOf(source: Readonly<Record<string, unknown>> | JsonValue | undefined): Partial<Record<QualityAxis, number>> {
  const out: Partial<Record<QualityAxis, number>> = {};
  if (source === null || source === undefined || typeof source !== 'object' || Array.isArray(source)) return out;
  const attrs = source as Readonly<Record<string, unknown>>;
  for (const axis of QUALITY_AXES) {
    const v = attrs[axis];
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    if (Number.isFinite(n) && n >= 0 && n <= 1) out[axis] = n;
  }
  return out;
}

// ---------------------------------------------------------------------------------- the change

export interface LeverQualityChangeInput {
  readonly lever: string;
  /** The lever's label, the member's label. */
  readonly label: string;
  /** The stored member row (`ChangesetTx.loadMemberRows` content), null when the tenant has no override. */
  readonly current: JsonObject | null;
  /** Axes to set (a share 0..1) or reset to the default (null); axes not named stay as stored. */
  readonly patch: Partial<Record<QualityAxis, number | null>>;
}

/**
 * The structural change that sets or resets the tenant's shares for a lever on `lever_quality`: `insert` for the first,
 * `set` after, `delete` once no axis is left overridden. null when nothing changes. The stored row is the change's
 * `old_value`, so a concurrent edit is caught as stale.
 */
export function leverQualityChange(input: LeverQualityChangeInput): StructuralChange | null {
  const { lever, label, current, patch } = input;
  const stored = leverQualityOf(current === null || !isObject(current.attrs) ? undefined : current.attrs);
  const next: Partial<Record<QualityAxis, number>> = { ...stored };
  for (const axis of QUALITY_AXES) {
    const v = patch[axis];
    if (v === undefined) continue;
    if (v === null) delete next[axis];
    else next[axis] = v;
  }
  const same = QUALITY_AXES.every((a) => next[a] === stored[a]);
  if (same && !(current !== null && Object.keys(next).length === 0)) return null;
  if (Object.keys(next).length === 0) {
    if (current === null) return null;
    return { target: 'structural', key: LEVER_QUALITY_DIM, member_key: lever, op: 'delete', old_value: current, new_value: null, note: 'Savings quality reset' };
  }
  const sort = current !== null && typeof current.sort === 'number' ? current.sort : 0;
  return {
    target: 'structural',
    key: LEVER_QUALITY_DIM,
    member_key: lever,
    op: current === null ? 'insert' : 'set',
    old_value: current,
    new_value: { label, attrs: next as JsonObject, sort, active: true },
    note: 'Savings quality',
  };
}

// ---------------------------------------------------------------------------------- the view

export interface SavingsQualityArgs {
  readonly scenarioId: string;
  /** The scenario's evaluation (lev.iy, lev.cx by lever; res.* totals). */
  readonly ev: ViewEvaluation;
  /** The tenant's members: `lever` (rows, labels, `order`, `category`). */
  readonly members: TenantMembers;
  /** The tenant's `lever_quality` members (`{ id: lever, ...axes }`); `[]` when it has none. */
  readonly overrides: readonly Member[];
}

function leverRow(ev: ViewEvaluation, lever: Member, override: Partial<Record<QualityAxis, number>> | undefined): QualityLeverRow {
  const d = leverQualityDefaults(lever);
  const gross = valueOf(ev, QUALITY_CELLS.inYear, lever.id);
  const defaultShares: QualityShares = {
    hard: clamp01(d.hard),
    recurring: clamp01(d.recurring),
    capex: clamp01(valueOf(ev, QUALITY_CELLS.capexShare, lever.id)),
    avoid: clamp01(d.avoid),
  };
  const effective: QualityShares = { ...defaultShares, ...override };
  const soft = gross * (1 - effective.hard);
  const afterSoft = gross - soft;
  const avoidance = afterSoft * effective.avoid;
  const afterAvoidance = afterSoft - avoidance;
  const hardRecurring = afterAvoidance * effective.recurring;
  const oneTime = afterAvoidance - hardRecurring;
  return {
    lever: lever.id,
    label: labelOf(lever),
    gross,
    soft,
    avoidance,
    oneTime,
    hardRecurring,
    hardRecurringCapex: hardRecurring * effective.capex,
    defaults: defaultShares,
    effective,
    overridden: Object.fromEntries(QUALITY_AXES.map((a) => [a, override?.[a] !== undefined])) as Record<QualityAxis, boolean>,
  };
}

/** The waterfall of a scenario: gross → − soft → − avoidance → − one-time → hard recurring, with the target block. */
export function savingsQuality(args: SavingsQualityArgs): SavingsQualityView {
  const { ev, members, overrides } = args;
  const byLever = new Map(overrides.map((m) => [m.id, leverQualityOf(m)]));
  const levers = inDisplayOrder(membersOf(members, LEVER_DIM)).map((l) => leverRow(ev, l, byLever.get(l.id)));
  const sum = (pick: (r: QualityLeverRow) => number): number => levers.reduce((s, r) => s + pick(r), 0);
  const gross = sum((r) => r.gross);
  const soft = sum((r) => r.soft);
  const avoidance = sum((r) => r.avoidance);
  const oneTime = sum((r) => r.oneTime);
  const hardRecurring = sum((r) => r.hardRecurring);
  const capex = sum((r) => r.hardRecurringCapex);
  const afterSoft = gross - soft;
  const afterAvoidance = afterSoft - avoidance;
  const step = (key: QualityStep['key'], cell: string | null, value: number, from: number, to: number): QualityStep => ({ key, cell, value, from, to });
  const costToAchieve = valueOf(ev, QUALITY_CELLS.costToAchieve);
  const countable = gross - soft - avoidance - costToAchieve;
  const bar = valueOf(ev, QUALITY_CELLS.bar);
  return {
    scenarioId: args.scenarioId,
    steps: [
      step('gross', contractCell(QUALITY_CELLS.totalInYear), gross, 0, gross),
      step('soft', null, -soft, gross, afterSoft),
      step('avoidance', null, -avoidance, afterSoft, afterAvoidance),
      step('oneTime', null, -oneTime, afterAvoidance, hardRecurring),
      step('hardRecurring', null, hardRecurring, 0, hardRecurring),
    ],
    split: { opex: hardRecurring - capex, capex },
    headline: { identified: gross, hardRecurring, share: gross > 0 ? hardRecurring / gross : 0 },
    target: {
      target: valueOf(ev, QUALITY_CELLS.target),
      bar,
      costToAchieve,
      reported: valueOf(ev, QUALITY_CELLS.net),
      countable,
      gap: countable - bar,
      reportedGap: valueOf(ev, QUALITY_CELLS.gap),
    },
    levers,
  };
}
