/**
 * Import (TEN-03): check a bundle, then plan it against a target tenant's state. Pure: what to write and the
 * counts a dry run reports; `applyBundleImport` (./apply) writes the plan.
 *
 * An import merges: a member, default, scenario or pin the bundle holds is added when the target lacks it and set
 * when it differs; what the target holds beyond the bundle stays, except a kept scenario's own values and pins,
 * which are made the bundle's (so the scenario resolves as it did where it came from). Nothing is deleted.
 */
import type { JsonObject, StructuralChange, ValueChange } from '../changeset';
import type { ScenarioKind } from '../ports';
import { BMK_OVERRIDE_DIM } from '../validation/data-dimensions';
import {
  BMK_OVERRIDE_USER_ATTR,
  BUNDLE_LINE_DIM,
  LINE_LEVERS_ATTR,
  LINE_SOURCE_ATTR,
  bundleDigest,
  canonicalJson,
} from './build';
import {
  TENANT_BUNDLE_FORMAT,
  TENANT_BUNDLE_VERSION,
  BundleInvalidError,
  type BundleCounts,
  type BundleDimensionMemberDoc,
  type BundleScenarioDoc,
  type BundleSource,
  type BundleTenantRecord,
  type TenantBundleDoc,
  type TenantBundleState,
} from './types';

// ---------------------------------------------------------------------------------- check

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const major = (semver: string): string => semver.split('.')[0] ?? semver;

/** The scenarios in an order that puts every parent before its children; null when a parent is missing or a cycle. */
export function scenarioOrder(scenarios: readonly BundleScenarioDoc[]): BundleScenarioDoc[] | null {
  const byKey = new Map(scenarios.map((s) => [s.key, s]));
  const out: BundleScenarioDoc[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (s: BundleScenarioDoc): boolean => {
    const seen = state.get(s.key);
    if (seen === 'done') return true;
    if (seen === 'visiting') return false;
    state.set(s.key, 'visiting');
    if (s.parentKey !== null) {
      const parent = byKey.get(s.parentKey);
      if (parent === undefined || !visit(parent)) return false;
    }
    state.set(s.key, 'done');
    out.push(s);
    return true;
  };
  for (const s of scenarios) if (!visit(s)) return null;
  return out;
}

/** The source a line's attrs cite, or null; undefined when the attribute is malformed. */
function lineSource(attrs: JsonObject): BundleSource | null | undefined {
  const s = attrs[LINE_SOURCE_ATTR];
  if (s === undefined || s === null) return null;
  if (!isObject(s) || typeof s.code !== 'string' || s.code === '') return undefined;
  return {
    code: s.code,
    kind: typeof s.kind === 'string' ? s.kind : 'spec',
    title: typeof s.title === 'string' ? s.title : s.code,
    url: typeof s.url === 'string' ? s.url : null,
    as_of: typeof s.as_of === 'string' ? s.as_of : null,
  };
}

function lineLevers(attrs: JsonObject): string[] | undefined {
  const l = attrs[LINE_LEVERS_ATTR];
  if (l === undefined || l === null) return [];
  if (!Array.isArray(l) || !l.every((x) => typeof x === 'string')) return undefined;
  return [...new Set(l as string[])].sort();
}

export interface BundleCheck {
  /** One-line notes (a model version mapped). */
  readonly warnings: readonly string[];
}

/**
 * Checks a bundle before anything is planned: its format and version, its digest (over every other field, so
 * any edit after export is caught), the target's model version (same semver, or the same major with a warning;
 * the database id is not compared, it differs between installs), and its own references: scenario keys unique,
 * every parent and every value's or pin's scenario in the bundle, no cycle, no row twice, lines' lever and
 * source attributes well formed. Throws `BundleInvalidError` listing every problem.
 */
export function checkTenantBundle(bundle: TenantBundleDoc, target: { readonly modelSemver: string }): BundleCheck {
  const issues: string[] = [];
  const warnings: string[] = [];
  if (bundle.format !== TENANT_BUNDLE_FORMAT) issues.push(`The file is not a tenant bundle (format ${String(bundle.format)}).`);
  if (bundle.version !== TENANT_BUNDLE_VERSION) issues.push(`Bundle version ${String(bundle.version)} is not supported; this server reads version ${TENANT_BUNDLE_VERSION}.`);
  if (issues.length > 0) throw new BundleInvalidError(issues);
  if (bundleDigest(bundle) !== bundle.digest) {
    throw new BundleInvalidError(['The bundle digest does not match its content: the file was changed after export. Export it again.']);
  }
  if (bundle.modelVersion.semver !== target.modelSemver) {
    if (major(bundle.modelVersion.semver) === major(target.modelSemver)) {
      warnings.push(`The bundle was made on model version ${bundle.modelVersion.semver}; this tenant uses ${target.modelSemver}.`);
    } else {
      issues.push(`The bundle was made on model version ${bundle.modelVersion.semver}, which this tenant's model ${target.modelSemver} cannot read.`);
    }
  }

  const keys = new Set<string>();
  for (const s of bundle.scenarios) {
    if (keys.has(s.key)) issues.push(`Scenario ${s.key} is in the bundle twice.`);
    keys.add(s.key);
  }
  for (const s of bundle.scenarios) {
    if (s.parentKey !== null && !keys.has(s.parentKey)) issues.push(`Scenario ${s.key} names a parent ${s.parentKey} the bundle does not hold.`);
  }
  if (issues.length === 0 && scenarioOrder(bundle.scenarios) === null) issues.push('The scenarios of the bundle form a cycle of parents.');

  const cells = new Set<string>();
  for (const v of bundle.values) {
    if (v.scenarioKey !== null && !keys.has(v.scenarioKey)) issues.push(`A value of ${v.var} names a scenario ${v.scenarioKey} the bundle does not hold.`);
    const cell = `${v.scenarioKey ?? ''}\u0000${v.var}\u0000${v.member}`;
    if (cells.has(cell)) issues.push(`The value ${v.var}[${v.member}] of ${v.scenarioKey ?? 'the tenant defaults'} is in the bundle twice.`);
    cells.add(cell);
  }
  const pins = new Set<string>();
  for (const o of bundle.overrides) {
    if (!keys.has(o.scenarioKey)) issues.push(`A pin of ${o.node} names a scenario ${o.scenarioKey} the bundle does not hold.`);
    const cell = `${o.scenarioKey}\u0000${o.node}\u0000${o.member}`;
    if (pins.has(cell)) issues.push(`The pin ${o.node}[${o.member}] of ${o.scenarioKey} is in the bundle twice.`);
    pins.add(cell);
  }
  const members = new Set<string>();
  for (const m of bundle.dimensionMembers) {
    const id = `${m.dim}\u0000${m.key}`;
    if (members.has(id)) issues.push(`Member ${m.dim}.${m.key} is in the bundle twice.`);
    members.add(id);
    if (m.dim === BUNDLE_LINE_DIM) {
      if (lineSource(m.attrs) === undefined) issues.push(`Line ${m.key} has a malformed source.`);
      if (lineLevers(m.attrs) === undefined) issues.push(`Line ${m.key} has malformed lever ids.`);
    }
  }
  if (issues.length > 0) throw new BundleInvalidError(issues);
  return { warnings };
}

// ---------------------------------------------------------------------------------- plan

/** A line to write: its row without `source_id` (resolved from `sourceCode` when the plan is applied). */
export interface PlannedLine {
  readonly key: string;
  readonly op: 'insert' | 'set';
  readonly row: JsonObject;
  readonly sourceCode: string | null;
}

/** One scenario of the bundle, in parent-first order. */
export interface PlannedScenario {
  readonly key: string;
  /** The target's scenario of that key, or null when the import creates it. */
  readonly existingId: string | null;
  /** What a new scenario is created as (unlocked until its values are in). */
  readonly create: { readonly kind: ScenarioKind; readonly parentKey: string | null } | null;
  /** Its metadata after the import. */
  readonly label: string;
  readonly locked: boolean;
  readonly archived: boolean;
  /** True when an existing scenario's label, lock or archive flag changes. */
  readonly metadataChanged: boolean;
  /** Its own values and pins, made the bundle's: set, or unset when the target has one the bundle does not. */
  readonly changes: readonly ValueChange[];
}

/** What changes in the tenant record: the movable fields that differ (slug and name stay the target's). */
export type TenantRecordPatch = Partial<Omit<BundleTenantRecord, 'slug' | 'name'>>;

export interface BundleImportPlan {
  readonly digest: string;
  readonly tenantPatch: TenantRecordPatch;
  /** Structural changes of every dimension but `line`, then the tenant defaults: with the lines, one changeset. */
  readonly members: readonly StructuralChange[];
  readonly lines: readonly PlannedLine[];
  readonly defaults: readonly ValueChange[];
  /** Lines whose lever links become these codes (written by data-access: the port has no write for them). */
  readonly leverLinks: readonly { readonly line: string; readonly levers: readonly string[] }[];
  /** Sources the written lines cite, by code (found or created in the target by data-access). */
  readonly sources: readonly BundleSource[];
  readonly scenarios: readonly PlannedScenario[];
  /** Bundle scenario key → its position in the bundle (the target's list order for new scenarios). */
  readonly order: Readonly<Record<string, number>>;
  readonly added: BundleCounts;
  readonly updated: BundleCounts;
  readonly unchanged: BundleCounts;
  readonly warnings: readonly string[];
  /** Changesets applying the plan writes (0 when nothing changes). */
  readonly changesetCount: number;
}

type MutableCounts = { -readonly [K in keyof BundleCounts]: number };
const zero = (): MutableCounts => ({ scenarios: 0, values: 0, overrides: 0, dimensionMembers: 0, members: 0, changesets: 0 });

const cellOf = (key: string, member: string): string => `${key}\u0000${member}`;
const same = (a: unknown, b: unknown): boolean => canonicalJson(a) === canonicalJson(b);

/** A member's attrs compared across tenants: a benchmark override's user id is local to its tenant. */
function comparableAttrs(dim: string, attrs: JsonObject): JsonObject {
  if (dim !== BMK_OVERRIDE_DIM) return attrs;
  const { [BMK_OVERRIDE_USER_ATTR]: _user, ...rest } = attrs;
  void _user;
  return rest;
}

/** A line member's line_item row as written: its attrs without the lever and source attributes, plus `active`. */
function lineRow(m: BundleDimensionMemberDoc): JsonObject {
  const { [LINE_LEVERS_ATTR]: _levers, [LINE_SOURCE_ATTR]: _source, ...columns } = m.attrs;
  void _levers;
  void _source;
  return { ...columns, active: m.active };
}

/** Tenant record fields a bundle's null leaves as the target has them. */
const OPTIONAL_TENANT_FIELDS: ReadonlySet<string> = new Set(['ticker', 'clientType', 'industry']);
const TENANT_FIELD_LABEL: Readonly<Record<string, string>> = {
  currency: 'currency', baseYear: 'base year', targetYear: 'target year', fiscalCalendar: 'fiscal calendar',
  ticker: 'ticker', clientType: 'client type', industry: 'industry',
};

export interface PlanOptions {
  /** The importing user: the `by` of every benchmark override the import writes. */
  readonly actor: string;
}

/**
 * The plan of importing `bundle` (already checked by `checkTenantBundle`) into the tenant `target` holds. Counts
 * are per row kind; `members` (people) are never moved, so they count nothing and earn a warning. History is not
 * replayed: `added.changesets` is the changesets the import itself writes.
 */
export function planBundleImport(bundle: TenantBundleDoc, target: TenantBundleState, options: PlanOptions): BundleImportPlan {
  const added = zero();
  const updated = zero();
  const unchanged = zero();
  const warnings: string[] = [];

  // ---- tenant record (the target keeps its own slug and name)
  const tenantPatch: Record<string, unknown> = {};
  for (const f of ['currency', 'baseYear', 'targetYear', 'fiscalCalendar', 'ticker', 'clientType', 'industry'] as const) {
    const want = bundle.tenant[f];
    // an optional field the bundle leaves empty does not wipe the target's own
    if (want === null && OPTIONAL_TENANT_FIELDS.has(f)) continue;
    if (want !== target.tenant[f]) tenantPatch[f] = want;
  }
  const changedFields = Object.keys(tenantPatch);
  if (changedFields.length > 0) {
    warnings.push(`The tenant's ${changedFields.map((f) => TENANT_FIELD_LABEL[f] ?? f).join(', ')} take the bundle's values.`);
  }
  if (bundle.tenant.name !== target.tenant.name) warnings.push(`The tenant keeps its own name ${target.tenant.name} (the bundle's is ${bundle.tenant.name}).`);
  if (bundle.members.length > 0) {
    warnings.push(`${bundle.members.length} people listed in the bundle are not moved: invite them to give them access.`);
  }

  // ---- members (every dimension but line) and lines
  const ownMembers = new Map(target.members.map((m) => [cellOf(m.dim, m.key), m]));
  const members: StructuralChange[] = [];
  const position = new Map<string, number>();
  for (const m of bundle.dimensionMembers) {
    if (m.dim === BUNDLE_LINE_DIM) continue;
    const sort = m.sort ?? (position.get(m.dim) ?? 0) + 1;
    position.set(m.dim, sort);
    const have = ownMembers.get(cellOf(m.dim, m.key));
    const want = { label: m.label, attrs: comparableAttrs(m.dim, m.attrs), sort, active: m.active };
    if (have !== undefined && same(want, { label: have.label, attrs: comparableAttrs(have.dim, have.attrs), sort: have.sort, active: have.active })) {
      unchanged.dimensionMembers += 1;
      continue;
    }
    const attrs: JsonObject = m.dim === BMK_OVERRIDE_DIM ? { ...m.attrs, [BMK_OVERRIDE_USER_ATTR]: options.actor } : m.attrs;
    members.push({
      target: 'structural',
      key: m.dim,
      member_key: m.key,
      op: have === undefined ? 'insert' : 'set',
      new_value: { label: m.label, attrs, sort, active: m.active },
    });
    if (have === undefined) added.dimensionMembers += 1;
    else updated.dimensionMembers += 1;
  }

  const ownLines = new Map(target.lines.map((l) => [l.key, l]));
  const lines: PlannedLine[] = [];
  const leverLinks: { line: string; levers: string[] }[] = [];
  const sources = new Map<string, BundleSource>();
  for (const m of bundle.dimensionMembers) {
    if (m.dim !== BUNDLE_LINE_DIM) continue;
    const row = lineRow(m);
    const source = lineSource(m.attrs) ?? null;
    const levers = lineLevers(m.attrs) ?? [];
    const have = ownLines.get(m.key);
    const rowSame = have !== undefined && same(row, { ...have.row, active: have.active }) && (have.source?.code ?? null) === (source?.code ?? null);
    const leversSame = have !== undefined && same(levers, [...have.levers].sort());
    if (!rowSame) {
      lines.push({ key: m.key, op: have === undefined ? 'insert' : 'set', row, sourceCode: source?.code ?? null });
      if (source !== null) sources.set(source.code, source);
    }
    if (!leversSame && (have !== undefined || levers.length > 0)) leverLinks.push({ line: m.key, levers });
    if (have === undefined) added.dimensionMembers += 1;
    else if (rowSame && leversSame) unchanged.dimensionMembers += 1;
    else updated.dimensionMembers += 1;
  }

  // ---- tenant defaults
  const ownDefaults = new Map(target.defaults.map((d) => [cellOf(d.var, d.member), d]));
  const defaults: ValueChange[] = [];
  let unconfident = 0;
  for (const v of bundle.values) {
    if (v.scenarioKey !== null) continue;
    const have = ownDefaults.get(cellOf(v.var, v.member));
    const note = v.note ?? '';
    if (have !== undefined && have.value === v.value && (have.note ?? '') === note) {
      unchanged.values += 1;
      continue;
    }
    defaults.push({ target: 'variable', key: v.var, member_key: v.member, op: 'set', new_value: v.value, ...(note === '' ? {} : { note }) });
    if (have === undefined) {
      added.values += 1;
      if (v.confidence !== null) unconfident += 1;
    } else updated.values += 1;
  }
  if (unconfident > 0) {
    warnings.push(`${unconfident} new tenant defaults take this server's default confidence: a value's confidence is not imported.`);
  }

  // ---- scenarios, parents first
  const ownScenarios = new Map(target.scenarios.map((s) => [s.key, s]));
  const ownKeyById = new Map(target.scenarios.map((s) => [s.id, s.key]));
  const valuesOf = new Map<string, Map<string, number>>();
  for (const v of target.scenarioValues) {
    const m = valuesOf.get(v.scenario_id) ?? new Map<string, number>();
    m.set(cellOf(v.var, v.member), v.value);
    valuesOf.set(v.scenario_id, m);
  }
  const pinsOf = new Map<string, Map<string, { value: number; reason: string }>>();
  for (const o of target.overrides) {
    const m = pinsOf.get(o.scenario_id) ?? new Map<string, { value: number; reason: string }>();
    m.set(cellOf(o.node, o.member), { value: o.value, reason: o.reason });
    pinsOf.set(o.scenario_id, m);
  }
  const bundleValues = new Map<string, { var: string; member: string; value: number }[]>();
  for (const v of bundle.values) {
    if (v.scenarioKey === null) continue;
    bundleValues.set(v.scenarioKey, [...(bundleValues.get(v.scenarioKey) ?? []), v]);
  }
  const bundlePins = new Map<string, { node: string; member: string; value: number; reason: string }[]>();
  for (const o of bundle.overrides) bundlePins.set(o.scenarioKey, [...(bundlePins.get(o.scenarioKey) ?? []), o]);

  const scenarios: PlannedScenario[] = [];
  for (const s of scenarioOrder(bundle.scenarios) ?? []) {
    const have = ownScenarios.get(s.key);
    const changes: ValueChange[] = [];
    let valuesChanged = false;
    const ownValues = have === undefined ? new Map<string, number>() : (valuesOf.get(have.id) ?? new Map<string, number>());
    const wanted = new Set<string>();
    for (const v of bundleValues.get(s.key) ?? []) {
      const cell = cellOf(v.var, v.member);
      wanted.add(cell);
      const old = ownValues.get(cell);
      if (old === v.value) {
        unchanged.values += 1;
        continue;
      }
      changes.push({ target: 'variable', key: v.var, member_key: v.member, op: 'set', new_value: v.value });
      valuesChanged = true;
      if (old === undefined) added.values += 1;
      else updated.values += 1;
    }
    for (const [cell] of ownValues) {
      if (wanted.has(cell)) continue;
      const [key = '', member = ''] = cell.split('\u0000');
      changes.push({ target: 'variable', key, member_key: member, op: 'unset', new_value: null });
      valuesChanged = true;
      updated.values += 1;
    }
    const ownPins = have === undefined ? new Map<string, { value: number; reason: string }>() : (pinsOf.get(have.id) ?? new Map());
    const wantedPins = new Set<string>();
    for (const o of bundlePins.get(s.key) ?? []) {
      const cell = cellOf(o.node, o.member);
      wantedPins.add(cell);
      const old = ownPins.get(cell);
      if (old !== undefined && old.value === o.value && old.reason === o.reason) {
        unchanged.overrides += 1;
        continue;
      }
      changes.push({ target: 'override', key: o.node, member_key: o.member, op: 'set', new_value: o.value, ...(o.reason === '' ? {} : { note: o.reason }) });
      valuesChanged = true;
      if (old === undefined) added.overrides += 1;
      else updated.overrides += 1;
    }
    for (const [cell] of ownPins) {
      if (wantedPins.has(cell)) continue;
      const [key = '', member = ''] = cell.split('\u0000');
      changes.push({ target: 'override', key, member_key: member, op: 'unset', new_value: null });
      valuesChanged = true;
      updated.overrides += 1;
    }

    if (have === undefined) {
      added.scenarios += 1;
      scenarios.push({
        key: s.key, existingId: null, create: { kind: s.kind, parentKey: s.parentKey },
        label: s.label, locked: s.locked, archived: s.archived, metadataChanged: false, changes,
      });
      continue;
    }
    const ownParent = have.parent_id === null ? null : (ownKeyById.get(have.parent_id) ?? null);
    if (have.kind !== s.kind || ownParent !== s.parentKey) {
      warnings.push(`Scenario ${s.key} keeps its own kind and parent in this tenant.`);
    }
    const metadataChanged = have.label !== s.label || have.locked !== s.locked || have.archived !== s.archived;
    if (metadataChanged || valuesChanged) updated.scenarios += 1;
    else unchanged.scenarios += 1;
    scenarios.push({
      key: s.key, existingId: have.id, create: null,
      label: s.label, locked: s.locked, archived: s.archived, metadataChanged, changes,
    });
  }

  const changesetCount = (members.length + lines.length + defaults.length > 0 ? 1 : 0) + scenarios.filter((s) => s.changes.length > 0).length;
  added.changesets = changesetCount;
  if (bundle.changesets.length > 0) {
    warnings.push(`The history of ${bundle.changesets.length} changesets stays in the bundle: an import is new changesets, not a replay.`);
  }
  return {
    digest: bundle.digest,
    tenantPatch: tenantPatch as TenantRecordPatch,
    members,
    lines,
    defaults,
    leverLinks,
    sources: [...sources.values()],
    scenarios,
    order: Object.fromEntries(bundle.scenarios.map((s, i) => [s.key, i])),
    added,
    updated,
    unchanged,
    warnings,
    changesetCount,
  };
}

/** True when applying the plan writes nothing at all (re-importing a tenant's own export). */
export function planIsEmpty(plan: BundleImportPlan): boolean {
  return (
    plan.changesetCount === 0 &&
    plan.leverLinks.length === 0 &&
    Object.keys(plan.tenantPatch).length === 0 &&
    plan.scenarios.every((s) => s.existingId !== null && !s.metadataChanged)
  );
}
