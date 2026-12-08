/**
 * UAT-07: the shapes of the study data view (docs/architecture/13_study_data.md). Solvers may import only the engine and
 * the spec, so these mirror, field for field, the contract's `StudyDataView`/`StudyDelta` and the domain's `InvMember`:
 * the server passes domain members in and contract values out without mapping.
 */
import type { LocationPlanParams } from '../../types';
import type { DeviceCatalog } from '../devices';
import type { LeasebackCatalog } from '../leaseback';

export type StudyId = 'tel' | 'dev' | 'lic' | 'slb' | 'loc';
export type StudyDataSource = 'tenant' | 'sample' | 'model';
export type InventoryKind = 'site' | 'asset' | 'licence' | 'usage' | 'offer';
export type StudyDataUnit = 'count' | 'fte' | 'usd_m' | 'usd' | 'years' | 'mbps' | 'pct' | 'text';

export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };
export interface InvMember {
  readonly key: string;
  readonly label: string;
  readonly attrs: { readonly [key: string]: Json };
}
export type Members = Readonly<Partial<Record<InventoryKind, readonly InvMember[]>>>;

/** Make/model names of the sample by class id (domain `ASSET_MODELS`). Absent: the sample names no make or model. */
export type SampleModels = Readonly<Record<string, readonly { readonly make: string; readonly model: string; readonly share: number }[]>>;
/** `catalog` of Devices and Leaseback: the run's catalog plus the sample's make/model names. */
export type AssetViewCatalog = (DeviceCatalog | LeasebackCatalog) & { readonly models?: SampleModels };

export interface StudyDataInput {
  readonly study: StudyId;
  /** The plan's calendar year: the sample's ages are laid out back from it. */
  readonly asOf: number;
  /** The tenant's rows (may be empty). */
  readonly members: Members;
  /** The catalog `withTenantDefaults` puts in the study's params; `dev` and `slb` add `models` (`AssetViewCatalog`). */
  readonly catalog: unknown;
  /** The scenario's value of an engine cell by spec id, null when the model lacks it. */
  readonly cell: (id: string) => number | null;
  readonly split?: LocationPlanParams['split'];
}

export interface StudyDataColumn {
  id: string;
  label: string;
  unit: StudyDataUnit;
  total: boolean;
}
export type StudyDataValues = Record<string, number | string | null>;
export interface StudyDataLine {
  id: string;
  label: string;
  sub?: string;
  values: StudyDataValues;
  edit?: string[];
}
export interface StudyDataGroup {
  id: string;
  label: string;
  icon?: string;
  values: StudyDataValues;
  lines: StudyDataLine[];
  moreLines: number;
  edit?: string[];
}
export interface StudyDataLines {
  study: StudyId;
  source: StudyDataSource;
  columns: StudyDataColumn[];
  lines: (StudyDataLine & { group: string; groupLabel: string })[];
  matched: number;
  total: number;
  totals: StudyDataValues;
  page: number;
  pages: number;
}
export interface StudyDataTile {
  id: string;
  label: string;
  value: number;
  unit: StudyDataUnit;
  ties: boolean;
}
export interface StudyReconcile {
  measure: { id: string; label: string; unit: StudyDataUnit };
  itemised: number;
  model: { ids: string[]; label: string; value: number } | null;
  remainder: number | null;
  covered: number | null;
  internal: { groups: number; total: number; ok: boolean };
  sharedTie: { study: StudyId; label: string; value: number; same: boolean } | null;
  note: string | null;
}
export interface StudyDataView {
  study: StudyId;
  source: StudyDataSource;
  /** `at` (when the rows were last saved) is the loader's to fill. */
  kinds: { kind: InventoryKind; rows: number; at: string | null; editable: boolean }[];
  shared: StudyId[];
  columns: StudyDataColumn[];
  groups: StudyDataGroup[];
  totals: StudyDataValues;
  tiles: StudyDataTile[];
  reconcile: StudyReconcile;
  asOf: number;
  members: number;
  warnings: string[];
}

export interface InventoryRejected {
  row: number;
  reason: string;
}
export interface StudyDeltaLine {
  group: string;
  label: string;
  status: 'added' | 'changed' | 'removed';
  before: number | null;
  after: number | null;
}
export interface StudyDelta {
  from: StudyDataSource;
  added: number;
  changed: number;
  removed: number;
  unchanged: number;
  lines: StudyDeltaLine[];
  moreLines: number;
  tiles: { id: string; label: string; unit: StudyDataUnit; before: number; after: number }[];
  reconcile: { before: StudyReconcile; after: StudyReconcile };
  rejected: { count: number; first: InventoryRejected[] };
  alsoChanges: StudyId[];
}
