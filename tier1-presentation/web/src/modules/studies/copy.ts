import type { InventoryKind } from '@glidepath/api-contract';

/** Studies screen wording (UX copy only; every number is tier 2's). Short on purpose: icons and actions carry the screen. */
export const COPY = {
  screen: 'Infra modeling studies',
  backed: 'Backed by studies',
  studyBacked: 'Study-backed',
  backedOf: (of: string) => `of ${of} run-rate`,
  addData: 'Add data',
  useSample: 'Use sample',
  open: 'Open',
  back: 'Back',
  next: 'Next',
  steps: 'Study steps',
  stepData: 'Data',
  stepSettings: 'Settings',
  stepResult: 'Result',
  stepPlan: 'Plan',
  notNow: 'Not now',
  inPlan: 'In plan',
  planDelta: (v: string) => `Plan ${v}`,
  cashDelta: (v: string) => `Cash ${v}`,
  netFromTo: (a: string, b: string) => `Net ${a} → ${b}`,
  lower: 'The study supports less than the plan assumed.',
  capped: (v: string) => `Capped at ${v}`,
  floor: (v: string) => `Floor ${v}`,
  kept: 'Kept',
  ofSpend: 'of spend',
  updated: (net: string, d: string) => `Plan updated · Net ${net} (${d})`,
  assumes: (v: string) => `Plan assumes ${v}`,
  moreLines: (n: number) => `+${n}`,
  notRun: 'Not run',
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
  /** Usage not uploaded: tier 2 estimates it (UAT-11). */
  estimated: 'Estimated',
} as const;

/** `ready` and `result` have no label: a tile says something only when it is in the plan, out of date, sample or soon. */
export const STATE_LABEL = {
  plan: 'In plan',
  stale: 'Out of date',
  result: '',
  ready: '',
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
