/** Device study wording (UX copy only; every number is tier 2's). Short nouns and verbs; icons carry the rest. */
export const DEV = {
  save: (v: string) => `Save ${v}/yr`,
  today: 'Today',
  best: 'Best',
  buy: 'Buy',
  lease: 'Lease',
  daas: 'DaaS',
  keep: 'Keep',
  horizon: 'Horizon',
  options: 'Options',
  spares: 'Spares',
  maxRefresh: 'Max refresh/yr',
  more: 'More',
  discount: 'Discount rate',
  energy: 'Energy $/kWh',
  downtime: 'Downtime $/h',
  cycles: 'Refresh cycle today',
  run: 'Run',
  running: 'Running',
  sample: 'Sample',
  covers: (pct: string, pool: string) => `Covers ${pct} of ${pool}`,
  more_classes: (n: number) => `+${n} more`,
  range: 'P10 to P90',
  years: (n: number) => `${n}y`,
  noResult: 'Run the study to see the answer',
  on: 'On',
  failed: 'The study did not finish',
  lever: 'Lever',
} as const;

export const OPTION_LABEL = { buy: DEV.buy, lease: DEV.lease, daas: DEV.daas } as const;

/**
 * What the controls show before the person touches them. They mirror tier 2's illustrative defaults for display only:
 * tier 1 sends a value only once the person changed it, and tier 2 fills the rest.
 */
export const SHOWN_DEFAULTS = { horizon: 5, fill: 0.95, share: 0.4 } as const;
