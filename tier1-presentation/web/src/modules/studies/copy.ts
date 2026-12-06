import type { InventoryKind } from '@glidepath/api-contract';

/** Studies screen wording (UX copy only; every number is tier 2's). Short on purpose: icons and actions carry the screen. */
export const COPY = {
  screen: 'Studies',
  backed: 'Backed by studies',
  backedOf: (amount: string, of: string) => `${amount} of ${of}`,
  addData: 'Add data',
  useSample: 'Use sample',
  net: (v: string) => `Net ${v}`,
  open: 'Open',
  back: 'Back',
  next: 'Next',
  steps: 'Study steps',
  stepData: 'Data',
  stepSettings: 'Settings',
  stepResult: 'Result',
  stepPlan: 'Add to plan',
  addToPlan: 'Add to plan',
  added: 'Added to plan',
  moved: 'The plan moved since this run. Run it again.',
  soon: 'Arrives soon',
  soonHint: 'This study is not in this build yet. Add your data now and it will be ready.',
  sample: 'Sample',
  sampleHint: 'Shown on sample data until yours is added.',
  noResult: 'No result yet',
  settingsEmpty: 'No settings needed yet.',
  loadFailed: 'Studies did not load.',
  rows: (n: string) => `${n} rows`,
  none: 'No data',
  useSampleUsage: 'Use sample usage',
  samplePrices: 'Sample prices',
} as const;

export const STATE_LABEL = {
  plan: 'In plan',
  stale: 'Out of date',
  result: 'Result',
  ready: 'Ready',
  sample: 'Sample',
  soon: 'Soon',
} as const;
export type TileState = keyof typeof STATE_LABEL;

export const KIND_LABEL: Readonly<Record<InventoryKind, string>> = {
  site: 'Sites',
  asset: 'Assets',
  licence: 'Licences',
  usage: 'Usage',
  offer: 'Price quotes',
};

/** The data sheet. */
export const SHEET = {
  title: 'Add data',
  close: 'Close',
  drop: 'Drop a file, or choose one',
  choose: 'Choose file',
  accept: '.xlsx or .csv',
  template: 'Template',
  reading: 'Reading…',
  found: 'Looks like',
  columns: 'Columns',
  missing: 'Pick a column for',
  noColumn: 'No column',
  members: (n: string) => `${n} kept`,
  rejected: (n: string) => `${n} skipped`,
  replaces: (n: string) => `Replaces ${n}`,
  save: 'Save',
  saving: 'Saving…',
  discard: 'Discard',
  saved: (kind: string, n: string) => `${kind} saved · ${n}`,
  failed: 'The file could not be read.',
  kindOf: 'What is in the file',
  privacy: 'Only counts are kept. The file is deleted when you save or discard.',
} as const;
