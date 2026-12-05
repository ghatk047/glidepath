/**
 * Wording of the platform administrators' access page. Industry-neutral, no brand names (rule 9).
 */
export const ACCESS = {
  label: 'Access',
  title: 'Who sees which companies',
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
