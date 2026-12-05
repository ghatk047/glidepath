/**
 * Export (TEN-03): the bundle document of one tenant's state, its canonical JSON and its sha256 digest.
 */
import { sha256Hex } from '@glidepath/spec';
import type { JsonObject, JsonValue } from '../changeset';
import { BMK_OVERRIDE_DIM } from '../validation/data-dimensions';
import {
  TENANT_BUNDLE_FORMAT,
  TENANT_BUNDLE_VERSION,
  type BundleChangesetDoc,
  type BundleDimensionMemberDoc,
  type BundleOverrideDoc,
  type BundleScenarioDoc,
  type BundleValueDoc,
  type StateLine,
  type StateScenario,
  type TenantBundleDoc,
  type TenantBundleState,
} from './types';

/** The dimension whose members live in line_item. */
export const BUNDLE_LINE_DIM = 'line';
/** Keys a line's `attrs` adds to its line_item columns. */
export const LINE_LEVERS_ATTR = 'lever_ids';
export const LINE_SOURCE_ATTR = 'source';
/** The `bmk_override` attribute that names a user: never exported, set to the importing user on import. */
export const BMK_OVERRIDE_USER_ATTR = 'by';

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

function canonicalValue(v: unknown): unknown {
  if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : canonicalValue(x)));
  if (isObject(v)) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) {
      const x = v[k];
      if (x !== undefined) out[k] = canonicalValue(x);
    }
    return out;
  }
  if (typeof v === 'number' && !Number.isFinite(v)) throw new Error('bundle: a number must be finite');
  return v;
}

/** JSON with object keys sorted at every level and `undefined` members left out; arrays keep their order. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalValue(value));
}

/** `sha256:` + hex of the canonical JSON of every field of the bundle but `digest`. */
export function bundleDigest(bundle: Omit<TenantBundleDoc, 'digest'> | TenantBundleDoc): string {
  const { digest: _ignored, ...rest } = bundle as TenantBundleDoc;
  void _ignored;
  return `sha256:${sha256Hex(canonicalJson(rest))}`;
}

const oneLineOrNull = (s: string | null): string | null => {
  if (s === null) return null;
  const t = s.replace(/\s+/g, ' ').trim();
  return t === '' ? null : t;
};

/** A changeset summary as one line: its own text, else its change count; null when it says nothing. */
export function changesetSummaryLine(summary: JsonValue): string | null {
  if (typeof summary === 'string') return oneLineOrNull(summary);
  if (isObject(summary) && typeof summary.changes === 'number') {
    return `${summary.changes} change${summary.changes === 1 ? '' : 's'}`;
  }
  return null;
}

/** A dimension_member row's attrs as exported: a benchmark override loses the user id it carries. */
export function exportedAttrs(dim: string, attrs: JsonObject): JsonObject {
  if (dim !== BMK_OVERRIDE_DIM || !(BMK_OVERRIDE_USER_ATTR in attrs)) return attrs;
  const { [BMK_OVERRIDE_USER_ATTR]: _user, ...rest } = attrs;
  void _user;
  return rest;
}

/** A line as a bundle member: its columns, its lever codes and its source by code. */
export function lineMember(line: StateLine, position: number): BundleDimensionMemberDoc {
  const name = typeof line.row.name === 'string' ? line.row.name : line.key;
  return {
    dim: BUNDLE_LINE_DIM,
    key: line.key,
    label: name,
    attrs: {
      ...line.row,
      [LINE_LEVERS_ATTR]: [...line.levers].sort(),
      [LINE_SOURCE_ATTR]: line.source === null ? null : { ...line.source },
    },
    sort: position,
    active: line.active,
  };
}

/**
 * The scenarios a bundle carries: every scenario that is not archived, and the archived ancestors of those
 * (a kept child resolves through its parent, so the parent must travel too, still archived).
 */
export function exportedScenarios(scenarios: readonly StateScenario[]): StateScenario[] {
  const byId = new Map(scenarios.map((s) => [s.id, s]));
  const keep = new Set<string>();
  for (const s of scenarios) {
    if (s.archived) continue;
    let at: StateScenario | undefined = s;
    while (at !== undefined && !keep.has(at.id)) {
      keep.add(at.id);
      at = at.parent_id === null ? undefined : byId.get(at.parent_id);
    }
  }
  return scenarios.filter((s) => keep.has(s.id));
}

export interface BuildBundleOptions {
  /** When the export was made (ISO 8601). */
  readonly exportedAt: string;
  /** The scenario chip name (tier 2's `shortLabelOf`); the label by default. */
  readonly shortLabelOf?: (s: Pick<StateScenario, 'key' | 'label' | 'kind'>) => string;
}

/**
 * The bundle of `state` with its digest. Only what the state holds of its own tenant goes in: the tenant record
 * (its slug for the record, never used to pick a target), every tenant member (data dimensions included), the
 * lines with their lever codes and source codes, the tenant defaults, the scenarios `exportedScenarios` keeps with
 * their own values and pins, and the history of those scenarios and of the defaults as metadata (no author).
 */
export function buildTenantBundle(state: TenantBundleState, options: BuildBundleOptions): TenantBundleDoc {
  const shortLabelOf = options.shortLabelOf ?? ((s) => s.label);
  const kept = exportedScenarios(state.scenarios);
  const keyOf = new Map(kept.map((s) => [s.id, s.key]));
  // Scenario rows in scenario list order (ids differ between tenants, so they cannot order a bundle).
  const rank = new Map(kept.map((s, i) => [s.id, i]));
  const byScenario = <T extends { readonly scenario_id: string }>(rows: readonly T[]): T[] =>
    rows.filter((r) => rank.has(r.scenario_id)).sort((a, b) => rank.get(a.scenario_id)! - rank.get(b.scenario_id)!);

  const scenarios: BundleScenarioDoc[] = kept.map((s) => ({
    key: s.key,
    label: s.label,
    shortLabel: shortLabelOf(s) || s.key,
    kind: s.kind,
    parentKey: s.parent_id === null ? null : (keyOf.get(s.parent_id) ?? null),
    locked: s.locked,
    archived: s.archived,
  }));

  const values: BundleValueDoc[] = [
    ...state.defaults.map((d) => ({
      scenarioKey: null,
      var: d.var,
      member: d.member,
      value: d.value,
      confidence: d.confidence,
      note: d.note === null || d.note === '' ? null : d.note,
    })),
    ...byScenario(state.scenarioValues).map((v) => ({
      scenarioKey: keyOf.get(v.scenario_id)!, var: v.var, member: v.member, value: v.value, confidence: null, note: null,
    })),
  ];

  const overrides: BundleOverrideDoc[] = byScenario(state.overrides).map((o) => ({
    scenarioKey: keyOf.get(o.scenario_id)!, node: o.node, member: o.member, value: o.value, reason: o.reason,
  }));

  const dimensionMembers: BundleDimensionMemberDoc[] = [
    ...state.members.map((m) => ({ dim: m.dim, key: m.key, label: m.label, attrs: exportedAttrs(m.dim, m.attrs), sort: m.sort, active: m.active })),
    ...state.lines.map((l, i) => lineMember(l, i + 1)),
  ];

  const changesets: BundleChangesetDoc[] = state.changesets.flatMap((c) => {
    if (c.scenario_id !== null && !keyOf.has(c.scenario_id)) return [];
    return [{
      id: c.id,
      scenarioKey: c.scenario_id === null ? null : keyOf.get(c.scenario_id)!,
      origin: c.origin,
      status: c.status,
      summary: changesetSummaryLine(c.summary),
      authorEmail: null,
      createdAt: c.created_at,
    }];
  });

  const t = state.tenant;
  const doc: Omit<TenantBundleDoc, 'digest'> = {
    format: TENANT_BUNDLE_FORMAT,
    version: TENANT_BUNDLE_VERSION,
    exportedAt: options.exportedAt,
    exportedBy: null,
    modelVersion: { id: state.modelVersion.id, semver: state.modelVersion.semver },
    tenant: {
      slug: t.slug,
      name: t.name,
      currency: t.currency,
      baseYear: t.baseYear,
      targetYear: t.targetYear,
      fiscalCalendar: t.fiscalCalendar,
      ticker: t.ticker,
      clientType: t.clientType,
      industry: oneLineOrNull(t.industry),
    },
    members: [],
    scenarios,
    values,
    overrides,
    dimensionMembers,
    changesets,
  };
  return { ...doc, digest: bundleDigest(doc) };
}
