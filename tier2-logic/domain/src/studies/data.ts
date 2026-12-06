/**
 * STU-01 / DEV-17: the tenant data a study reads, as the solvers take it. Pure: the caller loads the members (inside the
 * tenant's transaction) and passes them in; this maps them to rows and says whether a run's pinned data is still current.
 */
import { inventoryHash } from '../inventory/hash';
import type { InvMember } from '../inventory/types';

/** One cohort of the asset register (`inv_asset`): what the device study reads. */
export interface StudyAssetRow {
  readonly class: string;
  readonly year: number;
  readonly count: number;
  readonly unit_cost: number;
  readonly ownership: 'own' | 'lease' | 'daas';
  readonly monthly?: number;
  readonly tickets?: number;
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** The asset register's members as study rows; a member the importer's validators would have rejected is left out. */
export function assetRowsOf(members: readonly InvMember[]): StudyAssetRow[] {
  const rows: StudyAssetRow[] = [];
  for (const m of members) {
    const a = m.attrs;
    const year = num(a.year);
    const count = num(a.count);
    const cost = num(a.unit_cost);
    const own = a.ownership;
    if (typeof a.class !== 'string' || year === undefined || count === undefined || count <= 0 || cost === undefined || (own !== 'own' && own !== 'lease' && own !== 'daas')) continue;
    const monthly = num(a.monthly);
    const tickets = num(a.tickets);
    rows.push({ class: a.class, year, count, unit_cost: cost, ownership: own, ...(monthly === undefined ? {} : { monthly }), ...(tickets === undefined ? {} : { tickets }) });
  }
  return rows;
}

/** True when the members no longer hash to what the run pinned (the inventory changed after the run was started). */
export const isStale = (pinned: string | undefined, members: readonly InvMember[]): boolean => pinned !== inventoryHash(members);
