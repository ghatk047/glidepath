/**
 * INV-01 / STU-01: the product catalogs the shared inventory reads: site kinds (TEL-16) and asset classes (DEV-17,
 * SLB-15). Data files beside the domain code (no business numbers: lives and default tiers are method data). Pure.
 */
import classesFile from './assets/classes.json';
import kindsFile from './network/site-kinds.json';
import deviceDefaultsFile from './devices/defaults.json';
import deviceHandoffFile from './devices/handoff.json';
import deviceSampleFile from './devices/sample.json';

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
