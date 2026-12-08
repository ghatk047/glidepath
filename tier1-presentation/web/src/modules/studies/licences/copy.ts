/** Licence study wording (UX copy only; every number is tier 2's). Short nouns and verbs; icons carry the rest. */
export const LIC = {
  save: (v: string) => `Save ${v}`,
  inYear: (v: string) => `In-year ${v}`,
  today: 'Today',
  best: 'Best',
  moves: 'Moves',
  buffer: 'Buffer',
  renewals: 'Wait for renewal',
  harvest: 'Harvest',
  downgrade: 'Downgrade',
  rebundle: 'Rebundle',
  metric: 'Metric',
  compliance: 'Compliance',
  run: 'Run',
  running: 'Running',
  sample: 'Sample',
  covers: (pct: string, pool: string) => `Covers ${pct} of ${pool}`,
  steps: 'Savings by move',
  products: 'Products',
  allProducts: (n: string) => `Products · ${n}`,
  noResult: 'Run the study to see the answer',
  failed: 'The study did not finish',
  lever: 'Lever',
  none: '—',
} as const;

export const MOVE_LABEL = { harvest: LIC.harvest, downgrade: LIC.downgrade, rebundle: LIC.rebundle, metric: LIC.metric, compliance: LIC.compliance } as const;

/** Month names for the Next renewal tile (a calendar label, not a number of tier 2's). */
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/**
 * What the controls show before the person touches them. They mirror tier 2's illustrative defaults for display only:
 * tier 1 sends a value only once the person changed it, and tier 2 fills the rest.
 */
export const SHOWN_DEFAULTS = { buffer: 0.03, wait: true } as const;
