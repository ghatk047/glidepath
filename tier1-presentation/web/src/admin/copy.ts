/**
 * Wording of the platform administrators' access page. Industry-neutral, no brand names (rule 9).
 */
export const ACCESS = {
  label: 'Access',
  title: 'Who sees which companies',
  /** NXT-05: the page's two tabs. */
  tabs: 'Administration',
  rulesTab: 'Access rules',
  peopleTab: 'People',
  hint: 'People who sign in with an address at a domain see the companies its rules name. Removing a rule keeps access already given.',
  domain: 'E-mail domain',
  domainPlaceholder: 'example.com',
  company: 'Company',
  role: 'Role',
  all: 'All companies',
  add: 'Add',
  remove: 'Remove',
  removeLabel: (domain: string, company: string) => `Remove ${domain} → ${company}`,
  empty: 'No rules yet.',
  rules: 'Rules',
  back: 'Back',
  forbidden: 'Only a platform administrator can change this.',
  signedOut: 'Sign in to see this page.',
  unreachable: 'Glidepath cannot reach its server. Reload to try again.',
  roles: { editor: 'Editor', viewer: 'Viewer', advisor: 'Advisor' },
} as const;

/** Wording of the People tab (NXT-05): everyone with an account. */
export const PEOPLE = {
  title: (n: number | null) => (n === null ? 'People' : `People · ${n}`),
  hint: 'Everyone who has signed in or was added, newest visit first.',
  name: 'Name',
  email: 'E-mail',
  registered: 'Registered (UTC)',
  lastSeen: 'Last seen (UTC)',
  companies: 'Companies',
  never: '—',
  yes: 'Yes',
  notYet: 'Not yet',
  empty: 'No one yet.',
  forbidden: 'Only a platform administrator can see this.',
  signedOut: 'Sign in to see this page.',
  unreachable: 'Glidepath cannot reach its server. Reload to try again.',
} as const;
