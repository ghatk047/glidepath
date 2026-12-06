import type { LocationChannel } from '@glidepath/api-contract';

/** Footprint study wording (UX copy only; every number is tier 2's). Short nouns and verbs; icons carry the rest. */
export const LOC = {
  today: 'Today',
  fromModel: 'From your model',
  editSplit: 'Edit split',
  closeSplit: 'Done',
  splitHint: 'Shares add up to 100% in each column.',
  heads: 'heads',
  save: (v: string, n: number) => `Save ${v} over ${n} years`,
  over: (n: number) => `saved over ${n} years`,
  npv: 'NPV',
  gcc: 'GCC',
  year1: 'Year-1 saving',
  binding: 'Binding',
  horizon: 'Horizon',
  years: (n: number) => `${n}`,
  locations: 'Locations',
  maxPer: 'Max per location',
  severance: 'Severance',
  more: 'More',
  rate: 'Rate',
  wage: 'Wage ↑',
  attrition: 'Attrition',
  talent: 'Talent',
  growth: 'Demand growth',
  family: 'Role family',
  linked: 'Linked to a market benchmark',
  run: 'Run',
  running: 'Running',
  failed: 'The study did not finish',
  noResult: 'Run the study to see the answer',
  lever: 'Lever',
  checkStaffing: 'Check staffing',
  checkHint: 'Add to plan first',
  checking: 'Starting',
  chart: 'Heads by location',
  path: 'GCC heads by year',
  none: '—',
  home: 'Home',
  perColumn: 'Channel',
} as const;

/** Channel names as the split grid and the legend show them. */
export const CHANNEL_LABEL: Readonly<Record<LocationChannel, string>> = {
  employee_onshore: 'Staff',
  contractor_onshore: 'Contractors',
  si_offshore: 'SI',
  captive: 'GCC',
  vendor_nearshore: 'Nearshore',
  vendor_offshore: 'Offshore',
};

/** The channels whose heads the model holds today (the split grid's columns). */
export const SPLIT_CHANNELS: readonly LocationChannel[] = ['employee_onshore', 'contractor_onshore', 'si_offshore', 'captive'];

/** What the controls show before the person touches them (display only: tier 2 holds the defaults and fills what is absent). */
export const SHOWN_DEFAULTS = { horizon: 5, cap: 0.5, severance: true, growth: 0 } as const;
