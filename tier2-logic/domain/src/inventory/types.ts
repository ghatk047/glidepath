import type { JsonObject } from '../changeset';
import { INV_ASSET_DIM, INV_LICENCE_DIM, INV_OFFER_DIM, INV_SITE_DIM, INV_USAGE_DIM } from '../validation/data-dimensions';

export const INVENTORY_KINDS = ['site', 'asset', 'licence', 'usage', 'offer'] as const;
export type InventoryKind = (typeof INVENTORY_KINDS)[number];

/** The data-only dimension each kind is stored in (tenant data, no scenario). */
export const KIND_DIMENSION: Readonly<Record<InventoryKind, string>> = {
  site: INV_SITE_DIM,
  asset: INV_ASSET_DIM,
  licence: INV_LICENCE_DIM,
  usage: INV_USAGE_DIM,
  offer: INV_OFFER_DIM,
};

export type FieldType = 'text' | 'number' | 'date' | 'enum';

export interface ColumnField {
  readonly id: string;
  readonly label: string;
  readonly type: FieldType;
  readonly required: boolean;
  readonly synonyms: readonly string[];
  readonly enum?: readonly string[];
  readonly example?: readonly string[];
}

export interface KindCatalog {
  readonly label: string;
  readonly fields: readonly ColumnField[];
}

export interface ColumnMatch {
  /** The file's header, verbatim. */
  readonly column: string;
  readonly field: string;
  /** True when found by name; false when the person chose it. */
  readonly auto: boolean;
}

export interface MappingResult {
  readonly mapping: readonly ColumnMatch[];
  /** Required fields no column was found for. */
  readonly missing: readonly string[];
}

export interface Detected {
  readonly kind: InventoryKind | null;
  readonly score: number;
  readonly matched: readonly string[];
}

export interface InvMember {
  readonly key: string;
  readonly label: string;
  readonly attrs: JsonObject;
}

export interface Rejected {
  /** The row's number in the file (the header is row 1). */
  readonly row: number;
  readonly reason: string;
}

export interface Aggregated {
  readonly members: readonly InvMember[];
  readonly rejected: readonly Rejected[];
  /** Source rows read. */
  readonly rows: number;
  /** Source rows that became part of a member. */
  readonly kept: number;
  readonly totals: Readonly<Record<string, number>>;
  /** Set when the members exceed the cap (the file must be grouped first). */
  readonly overCap: boolean;
}
