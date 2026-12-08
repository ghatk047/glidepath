import { z } from 'zod';
import {
  ChangesetId,
  ClientRequestId,
  DimKey,
  MemberKey,
  ModelVersionId,
  NodeKey,
  OneLine,
  TenantSlug,
  Timestamp,
  VarKey,
} from './ids';
import { ChangesetOrigin, ChangesetStatus } from './changeset';
import { ClientType, Confidence, Industry, MembershipRole, ScenarioKind } from './core';

/**
 * Tenant bundle (NXT-02 for TEN-03): one tenant's own data, exported and imported as a versioned JSON document.
 *
 * - `GET  /api/t/:tenant/data/bundle`   `TenantBundle` (owner only)
 * - `POST /api/t/:tenant/data/bundle`   `TenantBundleImportRequest` → `TenantBundleImportResult` (owner only)
 *
 * The path is `/data/bundle`, not TEN-03's `/bundle`: `GET /api/t/:tenant/bundle` is already the model definitions
 * route (`coreRoutes.bundle`). Rows carry keys, never database ids, so tier 2 maps them onto the target tenant;
 * import applies one changeset (through `applyChangeset`) and `dryRun` only reports what it would do.
 * The tenant summary's lifecycle, client type and industry are on `Tenant` (core.ts).
 */

export const TENANT_BUNDLE_FORMAT = 'glidepath.tenant-bundle';
export const TENANT_BUNDLE_VERSION = 1;

/** `sha256:` + 64 lowercase hex: the digest tier 2 computes over the canonical JSON of every other field. */
export const BundleDigest = z.string().regex(/^sha256:[0-9a-f]{64}$/, 'must be sha256:<64 hex>');
export type BundleDigest = z.infer<typeof BundleDigest>;

export const BundleTenant = z.object({
  slug: TenantSlug,
  name: z.string().min(1),
  currency: z.string().regex(/^[A-Z]{3}$/),
  baseYear: z.number().int(),
  targetYear: z.number().int(),
  fiscalCalendar: z.string(),
  ticker: z.string().nullable(),
  clientType: ClientType.nullable(),
  industry: Industry.nullable(),
});
export type BundleTenant = z.infer<typeof BundleTenant>;

export const BundleMember = z.object({
  email: z.email(),
  name: z.string(),
  role: MembershipRole,
});
export type BundleMember = z.infer<typeof BundleMember>;

/** A scenario by its key; `parentKey` names the parent scenario's key. */
export const BundleScenario = z.object({
  key: z.string().min(1),
  label: z.string(),
  shortLabel: z.string().min(1),
  kind: ScenarioKind,
  parentKey: z.string().min(1).nullable(),
  locked: z.boolean(),
  archived: z.boolean(),
});
export type BundleScenario = z.infer<typeof BundleScenario>;

/** An input value: on a scenario (`scenarioKey`) or the tenant default (`null`). */
export const BundleValue = z.object({
  scenarioKey: z.string().min(1).nullable(),
  var: VarKey,
  member: MemberKey,
  value: z.number(),
  confidence: Confidence.nullable(),
  note: z.string().nullable(),
});
export type BundleValue = z.infer<typeof BundleValue>;

export const BundleOverride = z.object({
  scenarioKey: z.string().min(1),
  node: NodeKey,
  member: MemberKey,
  value: z.number(),
  reason: z.string(),
});
export type BundleOverride = z.infer<typeof BundleOverride>;

/** A tenant-scoped dimension member (line items, vendors, benchmark overrides ...). */
export const BundleDimensionMember = z.object({
  dim: DimKey,
  key: MemberKey,
  label: z.string(),
  attrs: z.record(z.string(), z.json()),
  sort: z.number().int().nullable(),
  active: z.boolean(),
});
export type BundleDimensionMember = z.infer<typeof BundleDimensionMember>;

/** History, for the record: imported changesets are not replayed (the import is one new changeset). */
export const BundleChangeset = z.object({
  id: ChangesetId,
  scenarioKey: z.string().min(1).nullable(),
  origin: ChangesetOrigin,
  status: ChangesetStatus,
  summary: OneLine.nullable(),
  authorEmail: z.email().nullable(),
  createdAt: Timestamp,
});
export type BundleChangeset = z.infer<typeof BundleChangeset>;

/** `GET /api/t/:tenant/data/bundle`. Only this tenant's rows; `digest` covers every other field. */
export const TenantBundle = z.object({
  format: z.literal(TENANT_BUNDLE_FORMAT),
  version: z.literal(TENANT_BUNDLE_VERSION),
  exportedAt: Timestamp,
  exportedBy: z.email().nullable(),
  modelVersion: z.object({ id: ModelVersionId, semver: z.string().min(1) }),
  tenant: BundleTenant,
  members: z.array(BundleMember),
  scenarios: z.array(BundleScenario),
  values: z.array(BundleValue),
  overrides: z.array(BundleOverride),
  dimensionMembers: z.array(BundleDimensionMember),
  changesets: z.array(BundleChangeset),
  digest: BundleDigest,
});
export type TenantBundle = z.infer<typeof TenantBundle>;

/** `POST /api/t/:tenant/data/bundle`. `dryRun: true` validates and counts without writing (the Data panel's diff). */
export const TenantBundleImportRequest = z.object({
  bundle: TenantBundle,
  dryRun: z.boolean().optional(),
  clientRequestId: ClientRequestId.optional(),
});
export type TenantBundleImportRequest = z.infer<typeof TenantBundleImportRequest>;

/** Rows by kind: what an import adds, changes or leaves alone. */
export const BundleCounts = z.object({
  scenarios: z.number().int().nonnegative(),
  values: z.number().int().nonnegative(),
  overrides: z.number().int().nonnegative(),
  dimensionMembers: z.number().int().nonnegative(),
  members: z.number().int().nonnegative(),
  changesets: z.number().int().nonnegative(),
});
export type BundleCounts = z.infer<typeof BundleCounts>;

export const TenantBundleImportResult = z.object({
  dryRun: z.boolean(),
  /** The digest that was checked (equal to the bundle's; a mismatch is a 422 problem instead). */
  digest: BundleDigest,
  added: BundleCounts,
  updated: BundleCounts,
  unchanged: BundleCounts,
  /**
   * The import's one changeset; null on a dry run or when nothing changed. `ChangesetOrigin` is the spec's enum
   * verbatim and has no `import` value, so tier 2 picks the closest existing origin (see the NXT-02 report).
   */
  changesetId: ChangesetId.nullable(),
  /** One-line notes from tier 2 (e.g. members that need an invite, a model version mapped). */
  warnings: z.array(OneLine),
});
export type TenantBundleImportResult = z.infer<typeof TenantBundleImportResult>;

/** TEN-05: what the delete confirmation shows. `deletable` false: the company is protected. */
export const TenantDeletionInfo = z.object({
  name: z.string(),
  /** The address of the person who created the company; null when there is no creation record. */
  createdByEmail: z.string().nullable(),
  deletable: z.boolean(),
});
export type TenantDeletionInfo = z.infer<typeof TenantDeletionInfo>;

/** The person confirms by echoing the slug, so a stray call deletes nothing. */
export const TenantDeleteRequest = z.object({ confirm: z.string().min(1).max(64) });
export type TenantDeleteRequest = z.infer<typeof TenantDeleteRequest>;

export const TenantDeleted = z.object({ deleted: z.literal(true) });
export type TenantDeleted = z.infer<typeof TenantDeleted>;
