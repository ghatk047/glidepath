/** ASK-01 copy: every sentence tier 2 writes for an ask. No digits (answer text) and no numbers of the model's. */

/** Labels of the problems the model may start. */
export const SOLVER_LABELS: Readonly<Record<string, string>> = {
  goal_seek: 'Goal seek',
  min_risk_mix: 'Minimum risk mix',
  wave_plan: 'Wave plan',
  breakeven: 'Breakeven',
};

export const COPY = {
  unsupported: 'No model input matches that question.',
  arrow: ' → ',
  netSavings: 'Net savings ',
  isWord: ' is ',
  topDrivers: '. Top drivers: ',
  willStart: 'Will start ',
  onDraft: ' on your draft once you apply.',
  started: 'Started ',
  onYourDraft: ' on your draft.',
  nothingToChange: 'Nothing to change: every proposed input was rejected.',
  sep: ', ',
  period: '.',
  open: ' (',
  close: ')',
  readFailTitle: 'Could not read the reply',
  readFailDetail: 'The model answered in a form the app cannot use. Try again, or ask it another way.',
  unavailable: 'Ask needs Claude Code on this Mac: set CLAUDE_CODE_OAUTH_TOKEN.',
  // validation reasons
  noSuchVar: 'No such input in this model.',
  notAnInput: 'That is a result or a simulation setting, not an input you can change.',
  noSuchMember: 'No such member for that input.',
  needsMember: 'That input needs a member (for example a lever).',
  scalarHasNoMember: 'That input has no members.',
  noCurrent: 'The input has no current value to change from.',
  badNumber: 'The value is not a finite number.',
  perMissing: 'The quantity to divide by is not in this model.',
  perUnit: 'The unit does not match that quantity.',
  perNeedsUnit: 'A count needs its unit.',
  perZero: 'The quantity to divide by is zero.',
  notWhole: 'That input takes whole numbers only.',
  duplicate: 'Asked for twice; ask for one value.',
  noSuchSolver: 'That solver is not available here.',
  noSuchCell: 'No such cell in this model.',
  tooMany: 'Too many calls.',
} as const;

/** `outside range (min to max)`: both bounds from the registry. */
export const outsideRange = (min: number | null, max: number | null): string =>
  min === null && max === null
    ? 'Outside the allowed range.'
    : `Outside the allowed range (${min === null ? 'no minimum' : min} to ${max === null ? 'no maximum' : max}).`;

export const solverLabel = (problem: string): string => SOLVER_LABELS[problem] ?? problem;
