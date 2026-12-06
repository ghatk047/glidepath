/**
 * INV-01 / STU-01: the product catalogs the shared inventory reads: site kinds (TEL-16) and asset classes (DEV-17,
 * SLB-15). Data files beside the domain code (no business numbers: lives and default tiers are method data). Pure.
 */
import classesFile from './assets/classes.json';
import kindsFile from './network/site-kinds.json';
import deviceDefaultsFile from './devices/defaults.json';
import deviceHandoffFile from './devices/handoff.json';
import deviceSampleFile from './devices/sample.json';
import licenceCatalogFile from './licences/catalog.json';
import licenceDefaultsFile from './licences/defaults.json';
import licenceHandoffFile from './licences/handoff.json';
import licenceSampleFile from './licences/sample.json';

export interface SiteKind {
  readonly id: string;
  readonly label: string;
  /** The service tier a site of this kind takes when the site list names none. */
  readonly tier: SiteTier;
  readonly synonyms: readonly string[];
}
export interface AssetClass {
  readonly id: string;
  readonly label: string;
  /** Years of straight-line book and tax life, used when a register gives no net book or tax value. */
  readonly book_life: number;
  readonly tax_life: number;
  readonly synonyms: readonly string[];
  /** DEV-17: the family, the icon and the illustrative price, failure and service curves of the class (see `classes.json`). */
  readonly family: AssetFamily;
  readonly icon: string;
  readonly price: number;
  readonly current_cycle: number;
  readonly weibull: { readonly k: number; readonly lambda: number };
  readonly repair_cost: number;
  readonly tickets: { readonly base: number; readonly growth: number };
  readonly ticket_cost: number;
  readonly energy: { readonly kwh: number; readonly growth: number };
  readonly downtime_hours: number;
  readonly residual: readonly number[];
  readonly lease: { readonly lrf: Readonly<Record<string, number>>; readonly return_cost: number };
  readonly daas: { readonly monthly_share: number; readonly ticket_reduction: number };
  readonly tat_days: number;
}

export const ASSET_FAMILIES = ['end_user', 'dc', 'network', 'facility'] as const;
export type AssetFamily = (typeof ASSET_FAMILIES)[number];

export const SITE_TIERS = ['gold', 'silver', 'bronze'] as const;
export type SiteTier = (typeof SITE_TIERS)[number];

/** Regions of a site (data, not an airline's list). */
export const SITE_REGIONS = ['na', 'latam', 'eu', 'mea', 'in', 'apac'] as const;
export type SiteRegion = (typeof SITE_REGIONS)[number];

export const OWNERSHIPS = ['own', 'lease', 'daas'] as const;
export type Ownership = (typeof OWNERSHIPS)[number];

export const LICENCE_METRICS = ['user', 'device', 'core', 'subscription'] as const;
export type LicenceMetric = (typeof LICENCE_METRICS)[number];

export const OFFER_TECHS = ['mpls', 'dia', 'broadband', 'lte', 'wave'] as const;
export type OfferTech = (typeof OFFER_TECHS)[number];

export const SITE_KINDS: readonly SiteKind[] = (kindsFile as { kinds: SiteKind[] }).kinds;
export const ASSET_CLASSES: readonly AssetClass[] = (classesFile as { classes: AssetClass[] }).classes;

/** Lower case, letters and digits only: how a header or a catalog word is compared. */
export const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

const resolver = <T extends { id: string; label: string; synonyms: readonly string[] }>(items: readonly T[]) => {
  const by = new Map<string, T>();
  for (const it of items) for (const w of [it.id, it.label, ...it.synonyms]) by.set(norm(w), it);
  return (word: string): T | undefined => by.get(norm(word));
};

/** The site kind a word names (id, label or synonym), or undefined. */
export const siteKindOf = resolver(SITE_KINDS);
/** The asset class a word names (id, label or synonym), or undefined. */
export const assetClassOf = resolver(ASSET_CLASSES);

/** DEV-17: illustrative defaults of the device lifecycle study (`devices/defaults.json`). */
export const DEVICE_DEFAULTS = deviceDefaultsFile as unknown as {
  readonly horizon: number;
  readonly options: readonly string[];
  readonly fill: number;
  readonly maxRefreshShare: number;
  readonly discountRate: number;
  readonly energyPrice: number;
  readonly loadedHourly: number;
  readonly draws: number;
  readonly seed: number;
  readonly spread: number;
  readonly cycles: readonly [number, number];
  readonly terms: readonly number[];
  readonly daasTerm: number;
};

/** DEV-17: family → the lever input the study's saving is matched to (`devices/handoff.json`). */
export const DEVICE_HANDOFF = deviceHandoffFile as unknown as Readonly<Record<'end_user' | 'dc', { id: string; lever: string; var: string; target: string; ot?: string; member?: string }>>;

/** DEV-17: the illustrative fleet per 1,000 users used as the labelled Sample (`devices/sample.json`). */
export const DEVICE_SAMPLE = deviceSampleFile as { readonly per: number; readonly classes: readonly { readonly class: string; readonly count: number; readonly ages: readonly number[] }[] };

/**
 * The device study's catalog as run params carry it (`params.catalog`): the classes, the defaults, the hand-off map and
 * the sample mix. The stored spec and its cache key then pin the exact data a run was solved on.
 */
export function deviceCatalog(): { classes: readonly AssetClass[]; defaults: typeof DEVICE_DEFAULTS; handoff: typeof DEVICE_HANDOFF; sample: typeof DEVICE_SAMPLE } {
  return { classes: ASSET_CLASSES, defaults: DEVICE_DEFAULTS, handoff: DEVICE_HANDOFF, sample: DEVICE_SAMPLE };
}

export interface LicenceNeed {
  readonly product: string;
  readonly edition: string;
}
export interface LicenceProduct {
  readonly publisher: string;
  readonly product: string;
  readonly metric: LicenceMetric;
  readonly editions: readonly { readonly id: string; readonly rank: number; readonly price: number; readonly includes?: readonly LicenceNeed[] }[];
  readonly bundles?: readonly { readonly id: string; readonly covers: readonly LicenceNeed[]; readonly price: number }[];
  readonly metrics?: { readonly alt: 'user'; readonly userPrice: number; readonly basePrice: number };
}

/** LIC-20: the illustrative licence catalog (`licences/catalog.json`): ranks, includes, bundles and metric alternatives. */
export const LICENCE_PRODUCTS = (licenceCatalogFile as unknown as { products: readonly LicenceProduct[] }).products;

/** LIC-20: illustrative defaults of the licence study (`licences/defaults.json`). */
export const LICENCE_DEFAULTS = licenceDefaultsFile as unknown as {
  readonly buffer: number;
  readonly moves: readonly ('harvest' | 'downgrade' | 'rebundle' | 'metric')[];
  readonly respectRenewals: boolean;
  /** Software-asset-management tooling one-time cost, $M. Absent: the hand-off sets no one-time input. */
  readonly samOneTime?: number;
};

/** LIC-20: the lever input the study's saving is matched to (`licences/handoff.json`). */
export const LICENCE_HANDOFF = licenceHandoffFile as unknown as { id: string; lever: string; var: string; target: string; ot?: string; member?: string };

/** LIC-20: the illustrative estate per 1,000 users used as the labelled Sample (`licences/sample.json`). */
export const LICENCE_SAMPLE = licenceSampleFile as unknown as {
  readonly per: number;
  readonly basisShare: number;
  readonly licences: readonly { readonly publisher: string; readonly product: string; readonly edition: string; readonly metric: LicenceMetric; readonly owned: number; readonly renewal_month?: number }[];
  readonly usage: readonly { readonly publisher: string; readonly needs: readonly LicenceNeed[]; readonly active: number; readonly inactive: number }[];
  readonly profile: { readonly inactive: number; readonly shift: readonly (readonly [number, number])[]; readonly usersPerCore: number };
};

/** The licence study's catalog as run params carry it (`params.catalog`): products, defaults, hand-off map and sample. */
export function licenceCatalog(): { products: readonly LicenceProduct[]; defaults: typeof LICENCE_DEFAULTS; handoff: typeof LICENCE_HANDOFF; sample: typeof LICENCE_SAMPLE } {
  return { products: LICENCE_PRODUCTS, defaults: LICENCE_DEFAULTS, handoff: LICENCE_HANDOFF, sample: LICENCE_SAMPLE };
}
