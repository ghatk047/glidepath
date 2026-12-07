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

/** Wording of the usage page (UAT telemetry): who looked at which page, and for how long. */
export const USAGE = {
  label: 'Usage',
  title: 'Who used what',
  hint: 'Page views of signed-in people, by app page, with the time the tab was visible on each. Visits to this page are not recorded.',
  tabs: 'Usage views',
  usersTab: 'People',
  pagesTab: 'Pages',
  pathsTab: 'Click paths',
  window: 'Period',
  windowChoice: (days: number) => (days === 1 ? 'Last day' : `Last ${days} days`),
  nowTitle: (n: number | null) => (n === null ? 'On a page now' : `On a page now · ${n}`),
  nowNobody: 'Nobody has been active in the last couple of minutes.',
  nowSince: 'since',
  name: 'Name',
  email: 'E-mail',
  lastSeen: 'Last seen (UTC)',
  sessions: 'Sessions',
  views: 'Views',
  users: 'People',
  total: 'Total time',
  average: 'Average',
  page: 'Page',
  company: 'Company',
  empty: 'No page views in this period yet.',
  pathsHint: 'The latest sessions, oldest page first. Each step is a page, the company and the time spent.',
  session: 'Session',
  back: 'Back',
  refreshing: 'Refreshes every 30 seconds.',
  forbidden: 'Only a platform administrator can see this.',
  signedOut: 'Sign in to see this page.',
  unreachable: 'Glidepath cannot reach its server. Reload to try again.',
} as const;

/** The period choices of the usage page, in days (tier 2 allows 1 to 90). */
export const USAGE_DAYS = [1, 7, 14, 30, 90] as const;
/** The usage page asks tier 2 again this often while it is open. */
export const USAGE_REFRESH_MS = 30_000;

/** `95` → `1m 35s`, `3725` → `1h 2m`, `42` → `42s`. */
export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}
