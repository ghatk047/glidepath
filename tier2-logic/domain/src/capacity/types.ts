// CAP-01 view-model. Domain may not import contract/api-contract (02 §1), so these mirror the contract's
// capacity.ts schemas field for field; the server parses the payload with them.

/** Where a calendar or a demand row comes from: the illustrative defaults, or the tenant's own rows. */
export type CapacitySource = 'default' | 'tenant';

/** FTE available per month of the plan year (index 0 = month 1). */
export interface CapacityRole {
  readonly id: string;
  readonly label: string;
  readonly available: readonly number[];
  readonly source: CapacitySource;
}

/** What a lever needs of a role: `total` FTE-months spread evenly over `months`, from `lag` months after its start. */
export interface DemandProfile {
  readonly total: number;
  readonly months: number;
  readonly lag: number;
}

export interface DemandRow extends DemandProfile {
  readonly lever: string;
  readonly role: string;
  readonly source: CapacitySource;
}

export interface ResolvedCapacity {
  readonly roles: readonly CapacityRole[];
  readonly demand: readonly DemandRow[];
}

/** The solver's input (`wave_plan` params `capacity`): a calendar and the demand, without labels or sources. */
export interface CapacityInput {
  readonly roles: readonly { readonly id: string; readonly available: readonly number[] }[];
  readonly demand: readonly { readonly lever: string; readonly role: string; readonly total: number; readonly months: number; readonly lag: number }[];
}

export interface DemandSeries {
  /** FTE per month of the plan year (index 0 = month 1). */
  readonly series: readonly number[];
  /** FTE-months past month 12: reported, not counted. */
  readonly spill: number;
}

export interface RoleLoad {
  readonly role: string;
  readonly load: readonly number[];
  /** The largest of the role's load and calendar in any month: the scale a chart draws both against. */
  readonly scale: number;
  readonly byLever: readonly { readonly lever: string; readonly load: readonly number[] }[];
}

export interface OverRow {
  readonly role: string;
  /** 1..12 */
  readonly month: number;
  readonly load: number;
  readonly available: number;
}

export interface SpillRow {
  readonly lever: string;
  readonly role: string;
  readonly fteMonths: number;
}

export interface LoadView {
  readonly load: readonly RoleLoad[];
  readonly over: readonly OverRow[];
  readonly spill: readonly SpillRow[];
}
