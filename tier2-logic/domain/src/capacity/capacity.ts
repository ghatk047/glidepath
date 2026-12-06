// CAP-01: change capacity — a calendar of available FTE per role and month, and what each lever needs of each role,
// as a pure view over the lever members and two data-only tenant dimensions (`capacity_role`, `lever_demand`).
// Nothing in the engine or the spec moves: the numbers are data (defaults.json, the tenant's rows).
//
// Demand of a lever on a role: `total` FTE-months spread evenly over `months` months, from month `start + lag`. The part
// that falls past month 12 (the calendar covers the plan year) is the spill: reported, not constrained. Demand does not
// scale with lever intensity: it counts when the lever is on.
import type { Member } from '@glidepath/spec';
import type { JsonObject, JsonValue, StructuralChange } from '../changeset';
import { CAPACITY_MONTHS, CAPACITY_ROLE_DIM, CAPACITY_ROLE_ID, LEVER_DEMAND_DIM } from '../validation';
import { LEVER_FAMILY_ATTRIBUTE } from '../views/levers';
import { attrOf } from '../views/read';
import defaults from './defaults.json';
import type {
  CapacityInput,
  CapacityRole,
  CapacitySource,
  DemandProfile,
  DemandRow,
  DemandSeries,
  LoadView,
  OverRow,
  ResolvedCapacity,
  RoleLoad,
  SpillRow,
} from './types';

interface DefaultsFile {
  readonly roles: readonly { readonly id: string; readonly label: string; readonly perMonth: number }[];
  readonly reductions: Readonly<Record<string, number>>;
  readonly profiles: {
    readonly default: Readonly<Record<string, DemandProfile>>;
    readonly families: Readonly<Record<string, Readonly<Record<string, DemandProfile>>>>;
    readonly levers: Readonly<Record<string, Readonly<Record<string, DemandProfile>>>>;
  };
}
export type CapacityDefaults = DefaultsFile;
export const CAPACITY_DEFAULTS: CapacityDefaults = defaults;

/** Calendar month names of the plan year, for labels: index 0 = month 1 (`lev.start` = 1). */
export const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** A cell is over its calendar when the load exceeds it by more than this, relative to max(1, available). */
export const OVER_TOL = 1e-9;

const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(table, key) ? table[key] : undefined);
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

// ---------------------------------------------------------------------------------- the calendar

/** The default calendar: `perMonth` less the `reductions` share of a month. */
export function defaultRoles(d: CapacityDefaults = CAPACITY_DEFAULTS): CapacityRole[] {
  return d.roles.map((r) => ({
    id: r.id,
    label: r.label,
    available: Array.from({ length: CAPACITY_MONTHS }, (_, i) => r.perMonth * (1 - (own(d.reductions, String(i + 1)) ?? 0))),
    source: 'default' as CapacitySource,
  }));
}

/** The calendar of a stored `capacity_role` member (`{ id, label, fte }`); null when it is not a valid row. */
export function roleOf(m: Readonly<Record<string, unknown>>): CapacityRole | null {
  const fte = m['fte'];
  if (!Array.isArray(fte) || fte.length !== CAPACITY_MONTHS || !fte.every((x) => isNum(x) && x >= 0)) return null;
  if (!CAPACITY_ROLE_ID.test(String(m['id']))) return null;
  const label = typeof m['label'] === 'string' && m['label'].trim() !== '' ? m['label'] : String(m['id']);
  return { id: String(m['id']), label, available: fte as number[], source: 'tenant' };
}

// ---------------------------------------------------------------------------------- demand

const profileOf = (v: unknown): DemandProfile | null => {
  if (!isObject(v) || !isNum(v['total']) || v['total'] < 0) return null;
  const { months, lag } = v;
  if (!isNum(months) || !Number.isInteger(months) || months < 1 || months > CAPACITY_MONTHS) return null;
  if (!isNum(lag) || !Number.isInteger(lag) || lag < 0 || lag > CAPACITY_MONTHS - 1) return null;
  return { total: v['total'], months, lag };
};

/** The profile a lever has of each role by default: the file's `default`, then its family's, then its own id's, each layer per role. */
export function leverDemandDefaults(lever: Member, d: CapacityDefaults = CAPACITY_DEFAULTS): Record<string, DemandProfile> {
  const family = attrOf(lever, LEVER_FAMILY_ATTRIBUTE);
  return { ...d.profiles.default, ...(family === undefined ? {} : own(d.profiles.families, family)), ...own(d.profiles.levers, lever.id) };
}

/** The roles a `lever_demand` member (`{ id: lever, profile }`) names: a valid profile, or null (reset). */
export function leverDemandOf(m: Readonly<Record<string, unknown>> | undefined): Record<string, DemandProfile | null> {
  const out: Record<string, DemandProfile | null> = {};
  const profile = m?.['profile'];
  if (!isObject(profile)) return out;
  for (const [role, p] of Object.entries(profile)) {
    if (p === null) out[role] = null;
    else {
      const ok = profileOf(p);
      if (ok !== null) out[role] = ok;
    }
  }
  return out;
}

/**
 * The calendar and the demand of a tenant. No `capacity_role` member: the default roles (source `default`). Any member
 * replaces the whole default calendar (same-id defaults are not merged in). A lever's demand is its defaults, with a
 * role its `lever_demand` member names overriding (null resets to the default). Demand on a role the calendar lacks is
 * dropped: there is nothing to constrain.
 */
export function resolveCapacity(
  levers: readonly Member[],
  roleMembers: readonly Member[],
  demandMembers: readonly Member[],
  d: CapacityDefaults = CAPACITY_DEFAULTS,
): ResolvedCapacity {
  const tenantRoles = roleMembers.map(roleOf).filter((r): r is CapacityRole => r !== null);
  const roles = roleMembers.length === 0 ? defaultRoles(d) : tenantRoles;
  const known = new Set(roles.map((r) => r.id));
  const byLever = new Map(demandMembers.map((m) => [m.id, leverDemandOf(m)]));
  const demand: DemandRow[] = [];
  for (const lever of levers) {
    const base = leverDemandDefaults(lever, d);
    const mine = byLever.get(lever.id) ?? {};
    for (const role of roles.map((r) => r.id)) {
      const over = mine[role];
      const p = over ?? base[role];
      if (p === undefined || !known.has(role)) continue;
      demand.push({ lever: lever.id, role, ...p, source: over === undefined || over === null ? 'default' : 'tenant' });
    }
  }
  return { roles, demand };
}

/** The solver's `capacity` parameter: the calendar and the demand that is more than nothing. */
export function capacityInputOf(c: ResolvedCapacity): CapacityInput {
  return {
    roles: c.roles.map((r) => ({ id: r.id, available: [...r.available] })),
    demand: c.demand.filter((x) => x.total > 0).map((x) => ({ lever: x.lever, role: x.role, total: x.total, months: x.months, lag: x.lag })),
  };
}

/**
 * FTE per month of the plan year (index 0 = month 1) of a lever that starts in month `start`: `total / months` in months
 * `start + lag … start + lag + months − 1`, those after month 12 left out and returned as `spill` (FTE-months).
 */
export function demandSeries(d: DemandProfile, start: number): DemandSeries {
  const series = new Array<number>(CAPACITY_MONTHS).fill(0);
  const each = d.total / d.months;
  let spill = 0;
  for (let k = 0; k < d.months; k++) {
    const month = start + d.lag + k;
    if (month >= 1 && month <= CAPACITY_MONTHS) series[month - 1] = each;
    else if (month > CAPACITY_MONTHS) spill += each;
  }
  return { series, spill };
}

// ---------------------------------------------------------------------------------- load

/**
 * Load per role and month under the starts of the levers that are on, split by lever; the cells over the calendar and the
 * spill past month 12. `starts` is lever → start month (1..12), `on` the levers that are on.
 */
export function loadView(resolved: ResolvedCapacity, starts: Readonly<Record<string, number>>, on: Readonly<Record<string, boolean>>): LoadView {
  const load: RoleLoad[] = [];
  const spill: SpillRow[] = [];
  const over: OverRow[] = [];
  for (const role of resolved.roles) {
    const total = new Array<number>(CAPACITY_MONTHS).fill(0);
    const byLever: { lever: string; load: number[] }[] = [];
    for (const row of resolved.demand) {
      if (row.role !== role.id || row.total <= 0 || on[row.lever] !== true) continue;
      const start = Math.round(starts[row.lever] ?? 1);
      const s = demandSeries(row, start);
      s.series.forEach((x, i) => {
        total[i] = total[i]! + x;
      });
      byLever.push({ lever: row.lever, load: [...s.series] });
      if (s.spill > 0) spill.push({ lever: row.lever, role: role.id, fteMonths: s.spill });
    }
    load.push({ role: role.id, load: total, scale: Math.max(...total, ...role.available), byLever });
    total.forEach((x, i) => {
      const a = role.available[i]!;
      if (x - a > OVER_TOL * Math.max(1, a)) over.push({ role: role.id, month: i + 1, load: x, available: a });
    });
  }
  return { load, over, spill };
}

/** How many levers a role's load chart names before the rest are one `Other` (a display choice). */
export const TOP_LEVERS = 6;

/**
 * The `top` levers of a role by total load (ties by id), each with its months, and the months of all the others added up
 * (`other`, zeros when there are no more): what the capacity chart stacks.
 */
export function topLevers(role: RoleLoad, top: number = TOP_LEVERS): { byLever: RoleLoad['byLever']; other: number[] } {
  const total = (l: { load: readonly number[] }) => l.load.reduce((a, b) => a + b, 0);
  const sorted = [...role.byLever].sort((a, b) => total(b) - total(a) || a.lever.localeCompare(b.lever));
  const other = new Array<number>(CAPACITY_MONTHS).fill(0);
  for (const l of sorted.slice(top)) l.load.forEach((x, i) => (other[i] = other[i]! + x));
  return { byLever: sorted.slice(0, top), other };
}

// ---------------------------------------------------------------------------------- the changes

/** A role's row; `sort` keeps the calendar's order (the stored one, else the one given). */
const roleRow = (label: string, fte: readonly number[], current: JsonObject | null, sort = 0): JsonObject => ({
  label,
  attrs: { label, fte: [...fte] },
  sort: current !== null && typeof current.sort === 'number' ? current.sort : sort,
  active: true,
});

/** JSON text with keys in order: stored rows come back from jsonb with their keys reordered. */
const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) => (isObject(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));
const sameJson = (a: unknown, b: unknown): boolean => canon(a) === canon(b);

export interface CapacityRoleChangeInput {
  readonly role: string;
  /** The stored rows of the tenant's roles, by role id (`ChangesetTx.loadMemberRows` content). */
  readonly stored: ReadonlyMap<string, JsonObject>;
  /** True when the tenant has no `capacity_role` member yet (the default calendar is in use). */
  readonly usingDefaults: boolean;
  /** Set label and/or the 12 months of FTE; absent keeps what the role has (or the label = id, zeros, for a new role). */
  readonly label?: string;
  readonly fte?: readonly number[];
  /** Delete the role. */
  readonly remove?: boolean;
  readonly defaults?: CapacityDefaults;
}

/**
 * The structural changes that set, create or delete a role. The first write of a tenant that still uses the defaults
 * copies the default calendar, with the edit applied, into its own rows (an `insert` per role), so that later edits are
 * explicit. Otherwise `insert`, `set` or `delete` on the one row, the stored row as `old_value` (a concurrent edit is
 * caught as stale). Empty when nothing changes.
 */
export function capacityRoleChanges(input: CapacityRoleChangeInput): StructuralChange[] {
  const { role, stored, usingDefaults } = input;
  const d = input.defaults ?? CAPACITY_DEFAULTS;
  const before = new Map<string, JsonObject>();
  if (usingDefaults) defaultRoles(d).forEach((r, i) => before.set(r.id, roleRow(r.label, r.available, null, i)));
  else for (const [id, row] of stored) before.set(id, row);
  const after = new Map(before);
  if (input.remove === true) after.delete(role);
  else {
    const row = before.get(role) ?? null;
    const attrs = row !== null && isObject(row.attrs) ? row.attrs : {};
    const label = input.label ?? (typeof attrs.label === 'string' ? attrs.label : role);
    const fte = input.fte ?? (Array.isArray(attrs.fte) ? (attrs.fte as number[]) : new Array<number>(CAPACITY_MONTHS).fill(0));
    const last = Math.max(-1, ...[...before.values()].map((r) => (typeof r.sort === 'number' ? r.sort : 0)));
    after.set(role, roleRow(label, fte, row, last + 1));
  }
  const changes: StructuralChange[] = [];
  const change = (id: string, op: 'insert' | 'set' | 'delete', old_value: JsonObject | null, new_value: JsonObject | null): void => {
    changes.push({ target: 'structural', key: CAPACITY_ROLE_DIM, member_key: id, op, old_value, new_value, note: 'Capacity calendar' });
  };
  if (usingDefaults) {
    if (sameJson([...before], [...after])) return [];
    for (const [id, row] of after) change(id, 'insert', null, row);
    return changes;
  }
  for (const [id, row] of after) {
    const was = stored.get(id) ?? null;
    if (was === null) change(id, 'insert', null, row);
    else if (!sameJson(was.attrs, row.attrs) || was.label !== row.label) change(id, 'set', was, row);
  }
  for (const [id, was] of stored) if (!after.has(id)) change(id, 'delete', was, null);
  return changes;
}

export interface LeverDemandChangeInput {
  readonly lever: string;
  /** The lever's label, the member's label. */
  readonly label: string;
  /** The stored `lever_demand` row, null when the tenant has none. */
  readonly current: JsonObject | null;
  readonly role: string;
  /** What the lever has of the role now (default, or the tenant's own): the base a partial patch applies to. */
  readonly effective: DemandProfile | null;
  /** Set (any of the three) or reset to the default. */
  readonly patch: { readonly total?: number; readonly months?: number; readonly lag?: number } | 'reset';
}

/**
 * The structural change that sets or resets a lever's demand on a role: `insert` for the first, `set` after, `delete` once
 * no role is left overridden. A partial patch fills the rest from `effective`. null when nothing changes.
 */
export function leverDemandChange(input: LeverDemandChangeInput): StructuralChange | null {
  const { lever, label, current, role, patch } = input;
  const stored = leverDemandOf(isObject(current?.attrs) ? (current!.attrs as Record<string, unknown>) : undefined);
  const next: Record<string, DemandProfile | null> = { ...stored };
  if (patch === 'reset') delete next[role];
  else {
    const base = input.effective ?? { total: 0, months: 1, lag: 0 };
    next[role] = { total: patch.total ?? base.total, months: patch.months ?? base.months, lag: patch.lag ?? base.lag };
  }
  if (sameJson(next, stored)) return null;
  if (Object.keys(next).length === 0) {
    if (current === null) return null;
    return { target: 'structural', key: LEVER_DEMAND_DIM, member_key: lever, op: 'delete', old_value: current, new_value: null, note: 'Capacity demand reset' };
  }
  const sort = current !== null && typeof current.sort === 'number' ? current.sort : 0;
  return {
    target: 'structural',
    key: LEVER_DEMAND_DIM,
    member_key: lever,
    op: current === null ? 'insert' : 'set',
    old_value: current,
    new_value: { label, attrs: { profile: next as unknown as JsonValue }, sort, active: true },
    note: 'Capacity demand',
  };
}
