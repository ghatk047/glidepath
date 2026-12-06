/** WHY-01 copy: minimal. The sentence and every figure come from tier 2. */
export const COPY = {
  open: 'Why not?',
  title: 'Why not this instead?',
  run: 'Show cost',
  running: 'Re-solving',
  use: 'Use this instead',
  saving: 'Saving',
  close: 'Close',
  failed: 'The re-run failed',
  /** Column heads of the mini table. */
  now: 'Plan',
  alt: 'Instead',
  change: 'Change',
  /** Spoken name of the picker; the visible one is the variable's label. */
  level: 'Level',
  saved: 'Saved to your draft',
  impossible: 'Not possible',
} as const;

/** Step of the lever-level slider: a share of the lever's range. */
export const LEVEL_STEP = 0.05;
