/**
 * Tenant bundle (TEN-03): one tenant's own data as a versioned JSON document, and the tenant state it is built
 * from or planned against. The document mirrors the contract's `TenantBundle` (contract/api-contract tenancy.ts)
 * field for field; the server checks it with that zod schema at the boundary, this package works on plain types.
 *
 * Rows carry keys, never database ids: scenarios by key (`parentKey`, `scenarioKey`), members by (dim, key),
 * sources by code. Nothing of a user travels: `members` is always empty, `exportedBy` and `authorEmail` are null,
 * and a benchmark override's `attrs.by` (a user id) is left out and set to the importing user on import.
 */
import type { ChangesetOrigin, ChangesetStatus, JsonObject, JsonValue } from '../changeset';
import type { ScenarioKind } from '../ports';

export const TENANT_BUNDLE_FORMAT = 'glidepath.tenant-bundle';
export const TENANT_BUNDLE_VERSION = 1;

/** The changeset origin of an import (NXT-02 contract decision): the spec enum has no `import`. */
export const BUNDLE_IMPORT_ORIGIN: ChangesetOrigin = 'api';

/** The tenant record fields that are safe to move: no id, no lifecycle, no users. */
export interface BundleTenantRecord {
  readonly slug: string;
  readonly name: string;
  readonly currency: string;
  readonly baseYear: number;
  readonly targetYear: number;
  readonly fiscalCalendar: string;
  readonly ticker: string | null;
  readonly clientType: string | null;
  readonly industry: string | null;
}

/** contract `BundleMember`: never filled (people are invited, not moved). */
export interface BundleMemberDoc {
  readonly email: string;
  readonly name: string;
  readonly role: string;
}

export interface BundleScenarioDoc {
  readonly key: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly kind: ScenarioKind;
  readonly parentKey: string | null;
  readonly locked: boolean;
  readonly archived: boolean;
}

export interface BundleValueDoc {
  readonly scenarioKey: string | null;
  readonly var: string;
  readonly member: string;
  readonly value: number;
  readonly confidence: string | null;
  readonly note: string | null;
}

export interface BundleOverrideDoc {
  readonly scenarioKey: string;
  readonly node: string;
  readonly member: string;
  readonly value: number;
  readonly reason: string;
}

/**
 * A tenant member of any dimension. A dimension_member row is `{ label, attrs, sort, active }` as stored. A
 * baseline line (dim `line`) is its line_item row: `attrs` holds the table's columns (other than member_key,
 * source_id and active) under their column names, plus `lever_ids` (its line_item_lever codes, sorted) and
 * `source` (the source it cites, by code, or null); `label` is its name and `sort` its position in key order.
 */
export interface BundleDimensionMemberDoc {
  readonly dim: string;
  readonly key: string;
  readonly label: string;
  readonly attrs: JsonObject;
  readonly sort: number | null;
  readonly active: boolean;
}

export interface BundleChangesetDoc {
  readonly id: string;
  readonly scenarioKey: string | null;
  readonly origin: ChangesetOrigin;
  readonly status: ChangesetStatus;
  readonly summary: string | null;
  readonly authorEmail: string | null;
  readonly createdAt: string;
}

/** contract `TenantBundle`. */
export interface TenantBundleDoc {
  readonly format: typeof TENANT_BUNDLE_FORMAT;
  readonly version: typeof TENANT_BUNDLE_VERSION;
  readonly exportedAt: string;
  readonly exportedBy: string | null;
  readonly modelVersion: { readonly id: string; readonly semver: string };
  readonly tenant: BundleTenantRecord;
  readonly members: readonly BundleMemberDoc[];
  readonly scenarios: readonly BundleScenarioDoc[];
  readonly values: readonly BundleValueDoc[];
  readonly overrides: readonly BundleOverrideDoc[];
  readonly dimensionMembers: readonly BundleDimensionMemberDoc[];
  readonly changesets: readonly BundleChangesetDoc[];
  readonly digest: string;
}

// ---------------------------------------------------------------------------------- tenant state

/** A `source` row a line cites, by code (its uuid stays behind). */
export interface BundleSource {
  readonly code: string;
  readonly kind: string;
  readonly title: string;
  readonly url: string | null;
  readonly as_of: string | null;
}

/** A dimension_member row of the tenant (any dimension but `line`). */
export interface StateMember {
  readonly dim: string;
  readonly key: string;
  readonly label: string;
  readonly attrs: JsonObject;
  readonly sort: number;
  readonly active: boolean;
}

/** A line_item row of the tenant: its columns but member_key, source_id and active; its source and lever codes. */
export interface StateLine {
  readonly key: string;
  readonly row: JsonObject;
  readonly active: boolean;
  readonly source: BundleSource | null;
  /** line_item_lever codes, sorted. */
  readonly levers: readonly string[];
}

export interface StateScenario {
  readonly id: string;
  readonly key: string;
  readonly label: string;
  readonly kind: ScenarioKind;
  readonly parent_id: string | null;
  readonly locked: boolean;
  readonly archived: boolean;
}

export interface StateDefault {
  readonly var: string;
  readonly member: string;
  readonly value: number;
  readonly confidence: string | null;
  readonly note: string | null;
}

export interface StateScenarioValue {
  readonly scenario_id: string;
  readonly var: string;
  readonly member: string;
  readonly value: number;
}

export interface StateOverride {
  readonly scenario_id: string;
  readonly node: string;
  readonly member: string;
  readonly value: number;
  readonly reason: string;
}

export interface StateChangeset {
  readonly id: string;
  readonly scenario_id: string | null;
  readonly origin: ChangesetOrigin;
  readonly status: ChangesetStatus;
  readonly summary: JsonValue;
  readonly created_at: string;
}

/**
 * One tenant's own rows as data-access reads them (RLS: the tenant of the transaction only), in a stable order:
 * members by (dim, sort, key), lines by key, scenarios in list order, values by (var, member).
 */
export interface TenantBundleState {
  readonly tenant: BundleTenantRecord;
  readonly modelVersion: { readonly id: string; readonly semver: string };
  readonly members: readonly StateMember[];
  readonly lines: readonly StateLine[];
  readonly defaults: readonly StateDefault[];
  readonly scenarios: readonly StateScenario[];
  readonly scenarioValues: readonly StateScenarioValue[];
  readonly overrides: readonly StateOverride[];
  readonly changesets: readonly StateChangeset[];
}

/** Rows by kind (contract `BundleCounts`). */
export interface BundleCounts {
  readonly scenarios: number;
  readonly values: number;
  readonly overrides: number;
  readonly dimensionMembers: number;
  readonly members: number;
  readonly changesets: number;
}

/** A bundle that cannot be imported: wrong format or version, digest mismatch, broken references, model version. */
export class BundleInvalidError extends Error {
  readonly issues: readonly string[];
  constructor(issues: readonly string[]) {
    const more = issues.length > 1 ? ` (and ${issues.length - 1} more)` : '';
    super(`${issues[0] ?? 'The bundle is not valid.'}${more}`);
    this.name = 'BundleInvalidError';
    this.issues = issues;
  }
}
