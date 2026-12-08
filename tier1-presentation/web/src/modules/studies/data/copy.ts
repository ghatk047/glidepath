import type { StudyDataSource, StudyId } from '@glidepath/api-contract';

/** Wording of the study data step, the reconciliation strip, the upload wizard and the plan switch (UAT-10). */
export const STUDY_NAME: Readonly<Record<StudyId, string>> = { tel: 'Network', dev: 'Devices', lic: 'Licences', slb: 'Leaseback', loc: 'Footprint' };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Sample", "Your data · 12 Nov" or "From the model". */
export function sourceText(source: StudyDataSource, at?: string | null): string {
  if (source === 'model') return 'From the model';
  if (source === 'sample') return 'Sample';
  if (!at) return 'Your data';
  const d = new Date(at);
  return `Your data · ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

export const DATA = {
  excel: 'Excel',
  upload: 'Upload',
  uploadHeads: 'Upload heads',
  more: 'More',
  group: 'Group / line',
  total: 'Total',
  shared: (names: string) => `Shared with ${names}`,
  folded: (n: string) => `+${n}`,
  failed: 'Data did not load.',
  downloadFailed: 'The file did not download.',
  loading: 'Loading…',
  ties: (label: string) => `Ties to ${label}`,
  notItemised: 'Not itemised',
  over: 'Over the model by',
  covers: (pct: string) => `covers ${pct}`,
  noModel: 'Not in the model',
  broken: 'Totals do not add up',
  same: 'matches',
  differs: 'does not match',
  editHint: 'Click a figure to change it',
  editSample: 'Click a figure to change it. The sample then becomes your data.',
  editShared: (names: string) => `Also changes ${names}`,
  editCell: (column: string, row: string) => `${column} of ${row}`,
  saving: 'Saving and re-running…',
  savedPlanned: 'Saved. Plan updated.',
  savedDone: 'Saved. Study re-run.',
  savedFailed: 'Saved. The re-run did not finish.',
  editData: 'Edit data',
  byGroup: 'By publisher',
  allLines: 'All products',
  search: 'Search product or publisher',
  found: (n: string, of: string) => `${n} of ${of} lines`,
  page: (p: string, of: string) => `Page ${p} of ${of}`,
  prev: 'Previous',
  nextPage: 'Next',
  none: 'Nothing matches.',
} as const;

export const UPLOAD = {
  title: 'Upload Excel',
  close: 'Close',
  steps: ['Drop', 'Check', 'Done'] as const,
  drop: 'Drop the Excel',
  choose: 'Choose file',
  accept: '.xlsx or .csv',
  reading: 'Reading…',
  replaces: { sample: 'replaces Sample', tenant: 'replaces your data', model: 'replaces model values' } as const,
  added: (n: string) => `+ ${n} added`,
  changed: (n: string) => `~ ${n} changed`,
  removed: (n: string) => `− ${n} removed`,
  more: (n: string) => `+${n} more`,
  skipped: (n: string) => `${n} rows skipped`,
  row: (n: number, reason: string) => `row ${n}: ${reason}`,
  also: (names: string) => `Also changes ${names}`,
  tie: 'Tie',
  discard: 'Discard',
  apply: 'Apply and re-run',
  applying: 'Saving…',
  saved: 'Saved',
  rerunning: 'Re-running…',
  reran: 'Re-run done · plan unchanged',
  replanned: 'Re-run done · plan updated',
  rerunFailed: 'Re-run did not finish',
  failed: 'The file could not be used.',
  missing: (names: string) => `Missing: ${names}`,
  again: 'Download the sheet again',
} as const;

export const PLAN = {
  inPlan: 'In plan',
  switchLabel: (study: string) => `${study} in plan`,
  readOnly: 'Editors can change this',
  byHand: 'Changed by hand',
  byHandHint: 'Turning on replaces hand changes',
  remove: 'Remove study values',
  refresh: 'Refresh',
  running: 'Running',
  include: 'Include in plan',
  exclude: 'Remove from plan',
  moved: 'The plan moved. Try again.',
  unfinished: 'The run did not finish.',
} as const;
