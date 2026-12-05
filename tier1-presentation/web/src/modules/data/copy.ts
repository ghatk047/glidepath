import type { InviteState, MembershipRole, TenantLifecycle } from '@glidepath/api-contract';

/** Data module wording (TEN-05). UX copy only; every value shown comes from tier 2. */
export const COPY = {
  screen: 'Tenant data',
  identity: 'Identity',
  isolation: 'Isolation',
  team: 'Team',
  bundle: 'Bundle',
  name: 'Name',
  client: 'Client type',
  industry: 'Industry',
  lifecycle: 'Lifecycle',
  model: 'Model version',
  none: '–',
  monogram: (slug: string) => `Tenant ${slug}`,
  isolated: 'Isolated',
  isolationLine: 'Data is row-level isolated per tenant.',
  exportLine: 'Exports hold no user data.',
  invites: 'Invites',
  noInvites: 'No invites yet.',
  loadingInvites: 'Loading…',
  invitesFailed: 'The invites could not be loaded.',
  inviteLabel: 'Invite by e-mail',
  role: 'Role',
  send: 'Send invites',
  sending: 'Sending…',
  inviteFailed: 'The invites could not be sent.',
  export: 'Export bundle',
  exporting: 'Exporting…',
  exportFailed: 'The bundle could not be exported.',
  ownerOnly: 'Only an owner can export or import a bundle.',
} as const;

export const LIFECYCLE_LABEL: Readonly<Record<TenantLifecycle, string>> = {
  brewing: 'Brewing',
  ready: 'Ready',
  failed: 'Failed',
};

export const INVITE_STATE_LABEL: Readonly<Record<InviteState, string>> = {
  pending: 'Pending',
  accepted: 'Accepted',
  expired: 'Expired',
};

/** Roles an owner can invite as (tier 2 defaults to editor). */
export const INVITE_ROLES: readonly MembershipRole[] = ['editor', 'viewer', 'advisor'];

export const ROLE_LABEL: Readonly<Record<MembershipRole, string>> = {
  owner: 'Owner',
  editor: 'Editor',
  viewer: 'Viewer',
  advisor: 'Advisor',
};
