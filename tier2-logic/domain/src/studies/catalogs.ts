/**
 * INV-01 / STU-01: the product catalogs the shared inventory reads: site kinds (TEL-16) and asset classes (DEV-17,
 * SLB-15). Data files beside the domain code (no business numbers: lives and default tiers are method data). Pure.
 */
import classesFile from './assets/classes.json';
import kindsFile from './network/site-kinds.json';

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
}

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
