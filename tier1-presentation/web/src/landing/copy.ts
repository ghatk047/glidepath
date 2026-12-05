/**
 * Landing wording (ONB-05). Industry-neutral: no airline or brand names, no business numbers (rule 9).
 */
export const LANDING = {
  label: 'Glidepath',
  eyebrow: 'IT cost · what-if',
  title: 'Glidepath',
  pitch: 'Find the path to your IT cost target, for any enterprise.',
  start: 'Click here to create your own company',
  signIn: 'Sign in',
  open: 'Open Glidepath',
  /** Signed in with exactly one ready company: the hero's primary button. */
  openOne: (name: string) => `Open ${name}`,
  close: 'Close',
  /** Signed in: the viewer's companies under the hero (the company switcher). */
  companies: 'Your companies',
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
  signInHint: 'We e-mail you a one-time sign-in link.',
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
