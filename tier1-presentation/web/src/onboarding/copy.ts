import type { GenerateEstimate } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';

/**
 * Onboarding wording (ONB-06, ONB-07, invite page). UX copy only: the client types are the contract's
 * `ClientType` enum, every number shown comes from tier 2 or the user. No brand names (rule 9).
 */

/** The contract's label of each client type (the list itself is tier 2 / contract data, `CLIENT_TYPES`). */
export { CLIENT_TYPE_LABEL } from '@glidepath/api-contract';

/** The region chip that stands for every region: picking it replaces the individual regions (sent as typed). */
export const MULTINATIONAL = 'Multinational';

/** Region chips offered on the footprint step (labels, sent as typed). */
export const REGION_OPTIONS = [
  MULTINATIONAL,
  'North America',
  'Latin America',
  'Europe',
  'Middle East & Africa',
  'Asia Pacific',
] as const;

/** Sourcing model labels (contract: free one-line label). */
export const SOURCING_OPTIONS = ['in-house', 'hybrid', 'mostly outsourced'] as const;

export const STEP_IDS = ['client', 'company', 'industry', 'size', 'team', 'review'] as const;
export type StepId = (typeof STEP_IDS)[number];

export const STEP_LABEL: Readonly<Record<StepId, string>> = {
  client: 'Client',
  company: 'Company',
  industry: 'Industry',
  size: 'Footprint',
  team: 'Team',
  review: 'Review',
};

export const STEP_QUESTION: Readonly<Record<StepId, string>> = {
  client: 'What kind of enterprise is this?',
  company: 'What is the company called?',
  industry: 'Which industry is it in?',
  size: 'How big is its IT footprint?',
  team: 'Who should join you?',
  review: 'Ready to brew',
};

export const STEP_HINT: Readonly<Record<StepId, string>> = {
  client: 'Steers the drafted model and benchmarks.',
  company: 'We look it up to prefill the rest.',
  industry: 'Edit it if the guess is off.',
  size: 'All optional. Blanks get drafted for you.',
  team: 'Paste a list or add one at a time. Optional.',
  review: 'Click any answer to change it.',
};

export const COPY = {
  wizardLabel: 'Set up a company',
  railLabel: 'Setup steps',
  tapeLabel: 'Answers so far',
  tapeEmpty: 'Your answers gather here.',
  back: 'Back',
  next: 'Next',
  skip: 'Skip',
  create: 'Create',
  creating: 'Creating…',
  enterHint: 'Enter ↵',
  companyName: 'Company name',
  industry: 'Industry',
  detecting: 'Looking it up…',
  detected: 'Detected',
  detectedKeywords: 'matched',
  confidence: 'confidence',
  edited: 'edited',
  employees: 'Employees and contractors',
  itSpend: 'Estimated annual IT spend ($M)',
  itSpendShort: 'IT spend',
  regions: 'Regions',
  cloudShare: 'Cloud share',
  cloudUnset: 'Not set',
  clear: 'Clear',
  sourcing: 'Sourcing model',
  invites: 'Invite by e-mail',
  invitePlaceholder: 'name@company.com, …',
  add: 'Add',
  remove: (email: string) => `Remove ${email}`,
  invalidEmail: (value: string) => `${value} is not an e-mail address`,
  inviteCount: (n: number) => (n === 1 ? '1 invite' : `${n} invites`),
  noInvites: 'Just me',
  edit: (what: string) => `Change ${what}`,
  required: 'Needed to continue',
  home: 'Glidepath home',
} as const;

/** Tokens in thousands (`255k`); display only, the numbers are tier 2's. */
const tokensText = (n: number): string => `${fmt.fte(n / 1_000)}k`;
const range = (low: string, high: string): string => (low === high ? low : `${low}–${high}`);

/**
 * The brew estimate on the review step (NXT-06): tier 2's `GenerateEstimate`, worded. Informational: Create never
 * waits for it, and nothing shows when it cannot be fetched.
 */
export const ESTIMATE = {
  label: 'Estimated build',
  minutes: (e: GenerateEstimate) => (e.minutes.high <= 1 ? 'About a minute' : `About ${range(String(e.minutes.low), String(e.minutes.high))} min`),
  tokens: (e: GenerateEstimate) =>
    e.tokens.high === 0 ? 'recorded draft, no tokens' : `~${range(tokensText(e.tokens.low), tokensText(e.tokens.high))} tokens`,
  usd: (e: GenerateEstimate) =>
    e.usd.high === 0 ? null : `≈ ${range(fmt.eps(e.usd.low, { digits: 2 }), fmt.eps(e.usd.high, { digits: 2 }))} at API prices`,
  coverage: (e: GenerateEstimate) => (e.usd.high === 0 ? null : e.coveredByPlan ? 'covered by WaffleBot' : 'billed to the API account'),
  /** Under the estimate, right above Create (UAT-4): the build takes a while and needs no watching. */
  leave: 'Building takes a while. You can leave and come back: we e-mail you when it is ready.',
  basis: (e: GenerateEstimate) =>
    e.basis === 'recent'
      ? `From the last ${e.runs} brews. API prices as of ${e.prices.asOf}.`
      : e.basis === 'fixture'
        ? 'A recorded draft: no model calls.'
        : `Planning figures until real brews exist. API prices as of ${e.prices.asOf}.`,
} as const;

export const SIGN_IN = {
  title: 'Sign in to continue',
  hint: 'We e-mail you a one-time link. Your answers are kept.',
  email: 'Work e-mail',
  send: 'Send link',
  sending: 'Sending…',
  sent: 'Check your mail',
  sentHint: (email: string) => `Open the link sent to ${email}, then come back here.`,
  again: 'Use another address',
  invalid: 'Enter a valid e-mail address',
  failed: 'The link could not be sent.',
} as const;

export const BREWING = {
  label: 'Brewing',
  title: (name: string) => `Brewing ${name}`,
  titleFallback: 'Brewing your model',
  sub: 'Drafting the baseline, org, vendors, drivers and levers.',
  mail: 'We e-mail you when it is ready. You can close this tab.',
  elapsed: 'Elapsed',
  /** The brew timer (UAT-5): a count-down to tier 2's estimate, then a count-up past it. */
  timerLabel: 'Build timer',
  timerLeft: 'left, by the estimate',
  timerOver: 'running over the estimate',
  /** Tier 2's estimate of the time left (`estimatedReadyAt`), in whole minutes rounded up. */
  minutesLeft: (min: number) => `About ${min} min left`,
  underAMinute: 'Under a minute left',
  ready: 'Ready',
  opening: 'Opening the Cockpit…',
  open: 'Open the Cockpit',
  failedTitle: 'The setup stopped',
  failed: 'Failed',
  failedAt: (step: string) => `At ${step}`,
  retry: 'Retry',
  retrying: 'Retrying…',
  ownerOnly: 'An owner can retry this setup.',
  importInstead: 'Import a bundle instead',
  importTitle: 'Import a bundle',
  importBack: 'Back to the steps',
  steps: 'Steps',
  stateLabel: { pending: 'waiting', running: 'running', done: 'done', failed: 'failed' },
  notFound: 'This tenant does not exist, or you are not a member of it.',
  unreachable: 'Glidepath cannot reach its server. Retrying…',
} as const;

export const INVITE = {
  label: 'Invite',
  title: 'Joining…',
  joined: (name: string) => `You joined ${name}`,
  opening: 'Opening it now…',
  missing: 'This invite link is incomplete. Open the link from the e-mail again.',
  signIn: 'Sign in with the address the invite was sent to.',
  errors: {
    403: 'This invite is for another e-mail address. Sign in with the address it was sent to.',
    404: 'This invite does not exist. Check the link in the e-mail.',
    409: 'This invite was already used.',
    410: 'This invite has expired. Ask an owner to send a new one.',
  } as Readonly<Record<number, string>>,
  generic: 'The invite could not be accepted.',
  home: 'Go to Glidepath',
} as const;
