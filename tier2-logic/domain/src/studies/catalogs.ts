/**
 * INV-01 / STU-01: the product catalogs the shared inventory reads: site kinds (TEL-16) and asset classes (DEV-17,
 * SLB-15). Data files beside the domain code (no business numbers: lives and default tiers are method data). Pure.
 */
import classesFile from './assets/classes.json';
import kindsFile from './network/site-kinds.json';
import deviceDefaultsFile from './devices/defaults.json';
import deviceHandoffFile from './devices/handoff.json';
import deviceSampleFile from './devices/sample.json';
import leasebackDefaultsFile from './leaseback/defaults.json';
import leasebackFinanceFile from './leaseback/finance-map.json';
import leasebackServiceFile from './leaseback/service.json';
import leasebackHandoffFile from './leaseback/handoff.json';
import leasebackSampleFile from './leaseback/sample.json';
import licenceCatalogFile from './licences/catalog.json';
import licenceDefaultsFile from './licences/defaults.json';
import licenceHandoffFile from './licences/handoff.json';
import licenceSampleFile from './licences/sample.json';
import networkBookFile from './network/offers.json';
import networkDefaultsFile from './network/defaults.json';
import networkHandoffFile from './network/handoff.json';
import networkProfilesFile from './network/profiles.json';
import networkSampleFile from './network/sample.json';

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

/** TEL-16: what the network study needs to know of a site kind: its default tier, bandwidth and latency needs, and whether it is a hub. */
export interface NetworkKind {
  readonly id: string;
  readonly label: string;
  readonly tier: SiteTier;
  readonly mbpsPerUser: number;
  readonly minMbps: number;
  readonly latencyMs: number;
  readonly hub: boolean;
}

const PROFILES = (networkProfilesFile as unknown as { profiles: Readonly<Record<string, Omit<NetworkKind, 'id' | 'label' | 'tier'>>> }).profiles;

/** TEL-16: every site kind with its network profile (`network/profiles.json`); a kind without one is left out. */
export const NETWORK_KINDS: readonly NetworkKind[] = SITE_KINDS.flatMap((k) => {
  const p = PROFILES[k.id];
  return p === undefined ? [] : [{ id: k.id, label: k.label, tier: k.tier, ...p }];
});

/** TEL-16: the illustrative price book (`network/offers.json`): carriers with volume tiers, region factors and offers by region and technology. */
export interface NetworkBook {
  readonly regionFactor: Readonly<Record<string, number>>;
  readonly carriers: readonly { readonly id: string; readonly tiers: readonly { readonly minMonthly: number; readonly discount: number }[] }[];
  readonly offers: readonly {
    readonly carrier: string;
    readonly tech: OfferTech;
    readonly regions: readonly string[];
    readonly latency_ms: number;
    readonly backup_only: boolean;
    /** `[Mbps, monthly price, install]` before the region factor. */
    readonly steps: readonly (readonly [number, number, number])[];
  }[];
}
export const NETWORK_BOOK = networkBookFile as unknown as NetworkBook;

/** TEL-16: illustrative defaults of the network design study (`network/defaults.json`). */
export const NETWORK_DEFAULTS = networkDefaultsFile as unknown as { readonly maxCarriers: number; readonly backupShare: number; readonly coreShare: number; readonly carrierCap: number };

/** TEL-16: the lever input the study's gap is matched to (`network/handoff.json`). */
export const NETWORK_HANDOFF = networkHandoffFile as unknown as { id: string; lever: string; var: string; target: string; ot?: string; member?: string };

/** TEL-16: the illustrative site mix used as the labelled Sample (`network/sample.json`). */
export const NETWORK_SAMPLE = networkSampleFile as unknown as {
  readonly per: number;
  readonly copies: number;
  readonly headroom: number;
  readonly premium: number;
  readonly legacy: { readonly carrier: string; readonly tech: OfferTech };
  readonly sites: readonly { readonly kind: string; readonly region: string; readonly n: number; readonly users: number }[];
};

/** The network study's catalog as run params carry it (`params.catalog`): kinds, price book, defaults, hand-off map and sample mix. */
export function networkCatalog(): { kinds: readonly NetworkKind[]; book: NetworkBook; defaults: typeof NETWORK_DEFAULTS; handoff: typeof NETWORK_HANDOFF; sample: typeof NETWORK_SAMPLE } {
  return { kinds: NETWORK_KINDS, book: NETWORK_BOOK, defaults: NETWORK_DEFAULTS, handoff: NETWORK_HANDOFF, sample: NETWORK_SAMPLE };
}

/** SLB-15: illustrative defaults of the leaseback study (`leaseback/defaults.json`). */
export const LEASEBACK_DEFAULTS = leasebackDefaultsFile as unknown as {
  readonly terms: readonly number[];
  readonly ends: readonly ('buyback' | 'refresh')[];
  readonly haircut: number;
  readonly discountRate: number;
  readonly taxRate: number;
  readonly covenant: { readonly cap: number; readonly leaseIsDebt: boolean; readonly leaseInEbitda: boolean };
  readonly cashTarget: 'max' | number;
  readonly maxBookLoss: number | null;
  readonly carveOut: { readonly families: readonly string[]; readonly haircut: number; readonly servicePremium: number };
  readonly energyPrice: number;
  readonly loadedHourly: number;
};

/** SLB-15: where the finance facts sit in the model (`leaseback/finance-map.json`). */
export const LEASEBACK_FINANCE = {
  ebitda: leasebackFinanceFile.ebitda,
  netDebt: leasebackFinanceFile.netDebt,
  taxRate: leasebackFinanceFile.taxRate,
} as { readonly ebitda: string; readonly netDebt: string; readonly taxRate: string };

/** SLB-15: carve-out service prices by asset class (`leaseback/service.json`). */
export const LEASEBACK_SERVICE = Object.fromEntries(Object.entries(leasebackServiceFile).filter(([k]) => k !== '$comment')) as unknown as Readonly<
  Record<string, { readonly unit: string; readonly unitsPerAsset: number; readonly price: number; readonly benchmark?: string }>
>;

/** SLB-15: the cash input the proceeds are added to (`leaseback/handoff.json`). */
export const LEASEBACK_HANDOFF = { cash: leasebackHandoffFile.cash } as { readonly cash: readonly { readonly var: string; readonly member: string }[] };

/** SLB-15: the illustrative estate per 1,000 users used as the labelled Sample (`leaseback/sample.json`). */
export const LEASEBACK_SAMPLE = leasebackSampleFile as unknown as {
  readonly per: number;
  readonly scale: { readonly endUser: string; readonly endUserDiscount: number; readonly dc: string; readonly dcMultiple: number };
  readonly dc: readonly { readonly class: string; readonly count: number; readonly ages: readonly number[] }[];
};

/** The leaseback study's catalog as run params carry it: the shared asset classes and device sample, plus its own files. */
export function leasebackCatalog(): {
  classes: readonly AssetClass[];
  defaults: typeof LEASEBACK_DEFAULTS;
  finance: typeof LEASEBACK_FINANCE;
  service: typeof LEASEBACK_SERVICE;
  handoff: typeof LEASEBACK_HANDOFF;
  sample: typeof LEASEBACK_SAMPLE;
  deviceSample: typeof DEVICE_SAMPLE;
} {
  return {
    classes: ASSET_CLASSES,
    defaults: LEASEBACK_DEFAULTS,
    finance: LEASEBACK_FINANCE,
    service: LEASEBACK_SERVICE,
    handoff: LEASEBACK_HANDOFF,
    sample: LEASEBACK_SAMPLE,
    deviceSample: DEVICE_SAMPLE,
  };
}
