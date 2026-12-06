import type { WizardStep } from './store';

/** Wizard copy for the frame and steps 1-2 (plan §3.8). Short on purpose. */
export const COPY = {
  steps: { 1: 'Levers', 2: 'Tune', 3: 'Policy', 4: 'Result' } as Record<WizardStep, string>,
  stepsLabel: 'Steps',
  back: 'Back',
  next: 'Next',
  tape: {
    label: 'Running total',
    inYear: 'In-year',
    oneTime: 'One-time',
    net: 'Net',
    bar: 'Bar',
    minus: '−',
    equals: '=',
    vs: 'vs',
  },
  levers: 'Levers',
  families: 'Families',
  total: 'Total',
  title: 'Build a plan',
  chosen: 'Chosen',
  decisions: 'Decisions',
  assumptions: 'Assumptions',
  switchedOff: 'Switched off',
  switchOn: 'Switch on',
  inYear: 'In-year',
  runRate: 'Run-rate',
  oneTime: 'One-time',
  confidence: 'Confidence',
  none: 'No levers on',
  // UAT-07: a lever is tuned in one place, the Lever studio; Build's Tune step shows the settings and links there.
  settings: 'Settings',
  start: 'Start',
  ramp: 'Ramp',
  months: (n: number) => `${String(n)} months`,
  tuneIn: 'Tune in Lever studio',
  tuneHint: 'Each lever is tuned in one place, the Lever studio. Its settings show here.',
  monthly: '2027 by month',
  perMonth: '$M / mo',
} as const;

/** Variable id prefix of a lever's controls (`lev.L10.`), spec ids verbatim. */
export const leverPrefix = (lever: string): string => `lev.${lever}.`;

/** Scenario keys shown as ghost ticks on the lever sliders. */
export const GHOSTS = ['C', 'D'] as const;
