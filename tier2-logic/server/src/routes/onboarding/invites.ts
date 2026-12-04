import { InviteAcceptRequest, InviteRequest } from '@glidepath/api-contract';
import { acceptInvite, createInvite, getCurrentUser, getTenant, listInvites, withUser } from '@glidepath/data-access';
import type { Hono } from 'hono';
import { provisionAccessUser } from '../../auth/store';
import { requireRole } from '../../auth/guard';
import type { InviteMail } from '../../auth/mailer';
import { ApiError } from '../../app/problem';
import type { AppEnv } from '../../app/tenant';
import { afterCommit } from '../write/hub';
import { MS_PER_DAY, dedupeEmails, mailNotConfigured, requireUser, tenancyProblem } from './context';
import type { OnboardingRoutesDeps } from './context';

/** Role of an invite that names none. */
export const DEFAULT_INVITE_ROLE = 'editor';

/** The link in the invite mail: the SPA's invite page, which posts the token to `/api/invites/accept`. */
export const inviteLink = (origin: string, token: string): string => `${origin}/invite?token=${encodeURIComponent(token)}`;

/**
 * `GET/POST /api/t/:tenant/invites` (members list, owners invite) and `POST /api/invites/accept` (any signed-in user).
 * An invite is created for an address that may not have signed in yet: it is provisioned as a user (the Access path), and
 * the invite joins them to the tenant when they accept it signed in with that address.
 */
export function registerInviteRoutes(app: Hono<AppEnv>, deps: OnboardingRoutesDeps): void {
  const now = deps.now ?? (() => new Date());

  app.get('/api/t/:tenant/invites', async (c) => {
    c.header('cache-control', 'private, no-store');
    return c.json({ invites: await listInvites(c.get('tenant').tx) });
  });

  app.post('/api/t/:tenant/invites', requireRole('owner'), async (c) => {
    const body = InviteRequest.parse(await c.req.json());
    const { tx, userId } = c.get('tenant');
    const mailer = deps.mailer;
    if (!mailer) throw mailNotConfigured();
    const me = await getCurrentUser(tx);
    const tenant = await getTenant(tx);
    if (!me || !tenant) throw ApiError.notFound('No such tenant, or you are not a member of it.');
    const emails = dedupeEmails(body.emails);
    const role = body.role ?? DEFAULT_INVITE_ROLE;
    const expiresAt = new Date(now().getTime() + deps.inviteTtlDays * MS_PER_DAY);
    const origin = deps.publicOrigin ?? new URL(c.req.url).origin;

    const mails: InviteMail[] = [];
    for (const email of emails) {
      await provisionAccessUser(deps.db, email);
      let created;
      try {
        created = await createInvite(tx, { email, role, expiresAt });
      } catch (err) {
        throw tenancyProblem(err);
      }
      mails.push({ to: email, tenantName: tenant.name, inviterName: me.name, link: inviteLink(origin, created.token), ttlDays: deps.inviteTtlDays });
    }
    // After the commit, so the link never points at an invite that was rolled back. A mail that fails is logged; the
    // invite stays listed as pending.
    const log = c.get('log');
    afterCommit(c, async () => {
      for (const mail of mails) {
        try {
          await mailer.sendInvite(mail);
        } catch (err) {
          log.warn('invite mail failed', { err, tenant: tenant.slug, user: userId });
        }
      }
    });
    c.header('cache-control', 'private, no-store');
    return c.json({ invites: await listInvites(tx) }, 201);
  });

  app.post('/api/invites/accept', async (c) => {
    const userId = await requireUser(deps, c);
    const { token } = InviteAcceptRequest.parse(await c.req.json());
    try {
      const result = await withUser(deps.db, userId, (tx) => acceptInvite(tx, token));
      c.header('cache-control', 'private, no-store');
      return c.json(result);
    } catch (err) {
      throw tenancyProblem(err);
    }
  });
}
