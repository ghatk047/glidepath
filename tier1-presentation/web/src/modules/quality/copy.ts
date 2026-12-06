/** Savings quality copy (SQW-01). Words only: every number on the screen comes from tier 2. */
export const COPY = {
  module: 'Savings quality',
  panel: 'Savings quality',
  identified: 'Identified',
  soft: 'Soft',
  avoidance: 'Avoidance',
  oneTime: 'One-time',
  hardRecurring: 'Hard recurring',
  bar: 'Bar',
  opex: 'Opex',
  capex: 'Capex',
  counts: 'Counts toward the target',
  of: 'of',
  quality: 'Quality',
  reset: 'Reset to default',
  failed: 'Could not read savings quality',
  retry: 'Retry',
} as const;

/** The four axes of a lever, in row order, with the one-line tip each shows. */
export const AXES = [
  { key: 'hard', label: 'Hard', tip: 'Cash saved, not capacity freed' },
  { key: 'recurring', label: 'Recurring', tip: 'Repeats every year, not one-time' },
  { key: 'capex', label: 'Capex', tip: 'Capital, not operating, spend' },
  { key: 'avoid', label: 'Avoidance', tip: 'Stops growth that has not happened yet' },
] as const;
