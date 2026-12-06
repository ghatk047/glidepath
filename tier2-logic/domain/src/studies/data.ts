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

/** One licence line of the register (`inv_licence`): what the licence study reads. */
export interface StudyLicenceRow {
  readonly publisher: string;
  readonly product: string;
  readonly edition: string;
  readonly metric: 'user' | 'device' | 'core' | 'subscription';
  readonly owned: number;
  readonly unit_price: number;
  /** `YYYY-MM` of the next renewal. */
  readonly renewal?: string;
  readonly cores?: number;
}

/** One usage segment (`inv_usage`): counts of people by what they need. A segment holds no person, only counts. */
export interface StudyUsageRow {
  readonly publisher: string;
  readonly needs: readonly { readonly product: string; readonly edition: string }[];
  readonly active: number;
  readonly inactive: number;
}

const METRICS = ['user', 'device', 'core', 'subscription'] as const;
const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** The licence members as study rows; a member the importer's validators would have rejected is left out. */
export function licenceRowsOf(members: readonly InvMember[]): StudyLicenceRow[] {
  const rows: StudyLicenceRow[] = [];
  for (const m of members) {
    const a = m.attrs;
    const publisher = text(a.publisher);
    const product = text(a.product);
    const edition = text(a.edition);
    const owned = num(a.owned);
    const price = num(a.unit_price);
    const metric = METRICS.find((x) => x === a.metric);
    if (publisher === undefined || product === undefined || edition === undefined || owned === undefined || owned < 0 || price === undefined || price < 0 || metric === undefined) continue;
    const renewal = text(a.renewal);
    const cores = num(a.cores);
    rows.push({ publisher, product, edition, metric, owned, unit_price: price, ...(renewal === undefined ? {} : { renewal }), ...(cores === undefined ? {} : { cores }) });
  }
  return rows;
}

/** The usage members as study rows (counts only). */
export function usageRowsOf(members: readonly InvMember[]): StudyUsageRow[] {
  const rows: StudyUsageRow[] = [];
  for (const m of members) {
    const a = m.attrs;
    const publisher = text(a.publisher);
    const active = num(a.active);
    const inactive = num(a.inactive);
    if (publisher === undefined || active === undefined || inactive === undefined || active < 0 || inactive < 0 || !Array.isArray(a.needs)) continue;
    const needs: { product: string; edition: string }[] = [];
    for (const n of a.needs) {
      const o = n as { product?: unknown; edition?: unknown } | null;
      const product = text(o?.product);
      const edition = text(o?.edition);
      if (product !== undefined && edition !== undefined) needs.push({ product, edition });
    }
    if (needs.length === 0) continue;
    rows.push({ publisher, needs, active, inactive });
  }
  return rows;
}
