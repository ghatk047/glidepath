/**
 * STU-01 / DEV-17: the tenant data a study reads, as the solvers take it. Pure: the caller loads the members (inside the
 * tenant's transaction) and passes them in; this maps them to rows and says whether a run's pinned data is still current.
 */
import { inventoryHash } from '../inventory/hash';
import modelsFile from './assets/models.json';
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
  /** SLB-15: net book value and tax written-down value of the cohort, dollars (absent: derived from the class's lives). */
  readonly nbv?: number;
  readonly tax_wdv?: number;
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
    const nbv = num(a.nbv);
    const wdv = num(a.tax_wdv);
    rows.push({
      class: a.class,
      year,
      count,
      unit_cost: cost,
      ownership: own,
      ...(monthly === undefined ? {} : { monthly }),
      ...(tickets === undefined ? {} : { tickets }),
      ...(nbv === undefined || nbv < 0 ? {} : { nbv }),
      ...(wdv === undefined || wdv < 0 ? {} : { tax_wdv: wdv }),
    });
  }
  return rows;
}

/** An asset cohort with its member key and, when the register names them, its make and model: what the data view shows. */
export interface StudyAssetLine extends StudyAssetRow {
  readonly key: string;
  readonly make?: string;
  readonly model?: string;
}

/** The asset members as view lines. The same rows as `assetRowsOf` (solvers never read make or model). */
export function assetLinesOf(members: readonly InvMember[]): StudyAssetLine[] {
  return members.flatMap((m) => {
    const make = text(m.attrs.make);
    const model = text(m.attrs.model);
    return assetRowsOf([m]).map((r) => ({ ...r, key: m.key, ...(make === undefined ? {} : { make }), ...(model === undefined ? {} : { model }) }));
  });
}

/** One illustrative make/model of a class with its share of a sample cohort (`assets/models.json`). */
export interface AssetModelShare {
  readonly make: string;
  readonly model: string;
  readonly share: number;
}

/** Make/model names of the labelled Sample by asset class. The data view reads them from `catalog.models`; no solver does. */
export const ASSET_MODELS: Readonly<Record<string, readonly AssetModelShare[]>> = modelsFile.models;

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

/** One site of the site list (`inv_site`): what the network study reads. */
export interface StudySiteRow {
  readonly id: string;
  readonly label: string;
  readonly kind: string;
  readonly region: string;
  readonly users: number;
  readonly lat?: number;
  readonly lon?: number;
  readonly mbps?: number;
  readonly tier?: 'gold' | 'silver' | 'bronze';
  /** UAT-11: how many sites of this kind the row stands for (a kept sample); absent means one. */
  readonly weight?: number;
  readonly circuits: readonly { readonly carrier: string; readonly tech: string; readonly mbps: number; readonly monthly: number; readonly term_end?: string }[];
}

/** One price quote (`inv_offer`): a carrier's price for a technology, region and bandwidth. */
export interface StudyOfferRow {
  readonly carrier: string;
  readonly tech: string;
  readonly region: string;
  readonly mbps: number;
  readonly monthly: number;
  readonly install?: number;
  readonly latency_ms?: number;
  readonly backup_only?: boolean;
}

const TIERS = ['gold', 'silver', 'bronze'] as const;

/** The site members as study rows; a member the importer's validators would have rejected is left out. */
export function siteRowsOf(members: readonly InvMember[]): StudySiteRow[] {
  const rows: StudySiteRow[] = [];
  for (const m of members) {
    const a = m.attrs;
    const kind = text(a.kind);
    const region = text(a.region);
    const users = num(a.users);
    if (kind === undefined || region === undefined || users === undefined || users < 0) continue;
    const circuits: { carrier: string; tech: string; mbps: number; monthly: number; term_end?: string }[] = [];
    if (Array.isArray(a.circuits)) {
      for (const c of a.circuits) {
        const o = c as { carrier?: unknown; tech?: unknown; mbps?: unknown; monthly?: unknown; term_end?: unknown } | null;
        const carrier = text(o?.carrier);
        const tech = text(o?.tech);
        const mbps = num(o?.mbps);
        const monthly = num(o?.monthly);
        if (carrier === undefined || tech === undefined || mbps === undefined || monthly === undefined || mbps < 0 || monthly < 0) continue;
        const end = text(o?.term_end);
        circuits.push({ carrier, tech, mbps, monthly, ...(end === undefined ? {} : { term_end: end }) });
      }
    }
    const tier = TIERS.find((t) => t === a.tier);
    const lat = num(a.lat);
    const lon = num(a.lon);
    const mbps = num(a.mbps);
    const weight = num(a.weight);
    rows.push({
      id: m.key,
      label: text(a.label) ?? m.label,
      kind,
      region,
      users,
      ...(lat === undefined ? {} : { lat }),
      ...(lon === undefined ? {} : { lon }),
      ...(mbps === undefined ? {} : { mbps }),
      ...(tier === undefined ? {} : { tier }),
      ...(weight === undefined || weight < 0 ? {} : { weight }),
      circuits,
    });
  }
  return rows;
}

/** The price quotes as study rows. */
export function offerRowsOf(members: readonly InvMember[]): StudyOfferRow[] {
  const rows: StudyOfferRow[] = [];
  for (const m of members) {
    const a = m.attrs;
    const carrier = text(a.carrier);
    const tech = text(a.tech);
    const region = text(a.region);
    const mbps = num(a.mbps);
    const monthly = num(a.monthly);
    if (carrier === undefined || tech === undefined || region === undefined || mbps === undefined || monthly === undefined || mbps <= 0 || monthly < 0) continue;
    const install = num(a.install);
    const latency = num(a.latency_ms);
    rows.push({ carrier, tech, region, mbps, monthly, ...(install === undefined ? {} : { install }), ...(latency === undefined ? {} : { latency_ms: latency }), ...(a.backup_only === true ? { backup_only: true } : {}) });
  }
  return rows;
}
