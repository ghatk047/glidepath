/**
 * Landing wording (ONB-05). Industry-neutral: no airline or brand names, no business numbers (rule 9).
 */
export const LANDING = {
  label: 'Glidepath',
  eyebrow: 'IT cost · what-if',
  title: 'Glidepath',
  /** The beta badge beside the title: a work-in-progress version. */
  beta: 'beta',
  version: 'v1.1',
  betaLabel: 'Beta, version 1.1',
  pitch: 'Find the path to your IT cost target, for any enterprise.',
  start: 'Create your own company',
  signIn: 'Sign in with your email',
  /** Signed in: the two ways forward. */
  choose: 'Welcome. What would you like to do?',
  /** Signed in with exactly one ready company: the hero's primary button. */
  openOne: (name: string) => `Open ${name}`,
  close: 'Close',
  /** Signed in (UAT-03): the viewer's companies as a vertical list (the company switcher). */
  companies: 'Pick an existing company',
  companiesCount: (n: number) => (n === 1 ? '1 company' : `${n} companies`),
  noCompanies: 'No companies yet. Build your own to start.',
  /** TEN-05: deleting a company. */
  delete: (name: string) => `Delete ${name}`,
  deleteTitle: (name: string) => `Delete ${name}?`,
  deleteWarning: 'This removes the company for everyone, with its scenarios, data, uploads and history. It cannot be undone.',
  deleteCreator: (email: string) => `Warning: this company was created by ${email}.`,
  unknownCreator: 'unknown',
  deleteLoading: 'Checking who created it…',
  deleteConfirm: 'Delete company',
  deleting: 'Deleting…',
  deleteFailed: 'The company was not deleted. Try again.',
  cancel: 'Cancel',
  open: 'Open',
  stopped: 'Setup stopped',
  /** The separate, prominent way to start the wizard (UAT-03). */
  buildOwn: 'Build your own',
  buildOwnLine: 'Answer a few questions and Glidepath drafts the IT cost model of any company.',
  /** The hands-on tutorial PDF the web tier serves (UAT-03); opens in a new tab. */
  tutorial: 'Read the tutorial first',
  tutorialHref: '/docs/glidepath-tutorial.pdf',
  tutorialNote: 'Hands-on tutorial (PDF, opens in a new tab)',
  brewing: 'Brewing',
  /** A brewing company's card (UAT-5): what is happening and the live timer, from tier 2's status. */
  beingBuilt: 'Being built',
  brewLeft: (clock: string) => `${clock} left`,
  brewOver: (clock: string) => `+${clock} over the estimate`,
  brewElapsed: (clock: string) => `${clock} so far`,
  create: 'Create your own',
  createLine: 'Set up another company',
  /** Platform administrators: the access rules page. */
  admin: 'Access',
  /** Platform administrators: the usage page (UAT telemetry). */
  adminUsage: 'Usage',
  signInHint: 'Enter your email to sign in.',
  visual: 'A cost line gliding down to its target',
  visualLevers: ['Cloud', 'Vendors', 'Labor', 'Apps'],
  visualTarget: 'target',
  features: [
    {
      id: 'cockpit',
      title: 'What-if cockpit',
      line: 'Move a lever, watch every number follow.',
      icon: '<path d="M4 16a8 8 0 1 1 16 0"/><path d="M12 16l4.5-5"/><circle cx="12" cy="16" r="1.2"/>',
    },
    {
      id: 'paths',
      title: 'Solver paths',
      line: 'Let the solver find the mix that reaches the bar.',
      icon: '<path d="M4 18h4v-4h4v-4h4V6h4"/><circle cx="4" cy="18" r="1.4"/><circle cx="20" cy="6" r="1.4"/>',
    },
    {
      id: 'benchmarks',
      title: 'Benchmarks',
      line: 'See where you stand against peers.',
      icon: '<path d="M5 20V11M12 20V5M19 20v-7"/><path d="M3 20h18"/>',
    },
  ],
} as const;
