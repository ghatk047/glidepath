/** Network study wording (UX copy only; every number is tier 2's). Short nouns and verbs; icons and the map carry the rest. */
export const NET = {
  save: (v: string) => `Save ${v}`,
  fromTo: (today: string, designed: string) => `Today ${today} → ${designed}`,
  redundancy: 'Redundancy',
  gold: 'Gold',
  silver: 'Silver',
  bronze: 'Bronze',
  maxCarriers: 'Max carriers',
  latency: 'Latency',
  tight: 'Tight',
  normal: 'Normal',
  relaxed: 'Relaxed',
  more: 'More',
  carrierCap: 'Carrier cap',
  mbpsPerUser: 'Mbps per user',
  sites: (n: string) => `${n} sites`,
  run: 'Run',
  running: 'Running',
  samplePrices: 'Sample prices',
  yourPrices: 'Your prices',
  sample: 'Sample',
  covers: (pct: string, pool: string) => `Covers ${pct} of ${pool}`,
  atRisk: 'Sites at risk',
  carriers: 'Carriers',
  oneTime: 'One-time',
  unserved: (n: string) => `${n} unserved`,
  map: 'Network map',
  noResult: 'Run the study to see the answer',
  failed: 'The study did not finish',
  lever: 'Lever',
  hint: 'Run once to tune redundancy by site type',
} as const;

export const TIER_LABEL = { gold: NET.gold, silver: NET.silver, bronze: NET.bronze } as const;

/** Latency choices: label and the scale tier 2 applies to each site kind's target. */
export const LATENCY = [
  { label: NET.tight, scale: 0.75 },
  { label: NET.normal, scale: 1 },
  { label: NET.relaxed, scale: 1.5 },
] as const;

/**
 * What the controls show before the person touches them. They mirror tier 2's illustrative defaults for display only:
 * tier 1 sends a value only once the person changed it, and tier 2 fills the rest.
 */
export const SHOWN_DEFAULTS = { maxCarriers: 3, latencyScale: 1, carrierCap: 0.7 } as const;
