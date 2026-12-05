import { AdminUser, ProfileRequest } from '@glidepath/api-contract';
import type { AdminUsersResponse, MeResponse } from '@glidepath/api-contract';
import type { Db } from '@glidepath/data-access';
import type { Logger } from '../app/logger';
import type { AuthSettings } from './settings';
import { findRegistration, listUsersForAdmin, registerUser, touchUser } from './store';
import type { AdminUserRow, Executor, RegistrationRow } from './store';

/**
 * Passwordless self-registration and the people list (NXT-05, manual migration 0011).
 *
 * Sign-in needs no password: Cloudflare Access (a one-time PIN) or an e-mail link. A user that sign-in created gets
 * their address as their name (access_provision_user). Such a user is not registered until they give a name on the
 * register page (`PUT /api/me/profile`, register_user sets registered_at); `GET /api/me` says `registered: false`
 * until then. A user an owner or a seed created with a real name counts as registered (they never see the page).
 *
 * last_seen_at is touched on an Access sign-in and on a signed-in `GET /api/me`, at most once per
 * {@link TOUCH_INTERVAL_MS} per session (and the SQL function itself skips a write inside the interval).
 */

/** Operational limit, not a business number: at most one last-seen write per session per 15 minutes. */
export const TOUCH_INTERVAL_MS = 15 * 60_000;
/** Bound on the per-process session -> last touch memo. */
const TOUCH_MEMO_MAX = 1_000;

/** True when the user gave a name: registered on the register page, or created with a name that is not their address. */
export function isRegistered(u: RegistrationRow): boolean {
  if (u.registeredAt !== null) return true;
  return u.name.trim().toLowerCase() !== u.email.trim().toLowerCase();
}

/** The labels a viewer needs: those of their own tenants, plus `*` and `-` (no other tenant's slug is sent). */
export function labelsFor(labels: Readonly<Record<string, string>>, slugs: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of [...slugs, '*', '-']) if (labels[key] !== undefined) out[key] = labels[key];
  return out;
}

/**
 * The extra fields of `GET /api/me`: `registered: false` only for a user who still has to register (absent means
 * registered, so every other answer is unchanged), and the feedback form with the tenant labels of the viewer's own
 * tenants when set up.
 */
export async function meExtras(
  ex: Executor,
  settings: Pick<AuthSettings, 'feedbackUrl' | 'feedbackTenantLabels'>,
  userId: string,
  tenantSlugs: readonly string[],
): Promise<Pick<MeResponse, 'registered' | 'feedbackUrl' | 'feedbackTenantLabels'>> {
  const reg = await findRegistration(ex, userId);
  const labels = labelsFor(settings.feedbackTenantLabels, tenantSlugs);
  return {
    ...(reg && !isRegistered(reg) ? { registered: false } : {}),
    ...(settings.feedbackUrl ? { feedbackUrl: settings.feedbackUrl } : {}),
    ...(settings.feedbackUrl && Object.keys(labels).length > 0 ? { feedbackTenantLabels: labels } : {}),
  };
}

/** `PUT /api/me/profile`: validates the body (422 through the contract's ProfileRequest) and registers the user. */
export async function saveProfile(db: Db, userId: string, body: unknown, log: Logger): Promise<void> {
  const { name } = ProfileRequest.parse(body);
  const first = await registerUser(db, userId, name);
  if (first) log.info('registration: a user registered');
}

/**
 * Touches last_seen_at at most once per {@link TOUCH_INTERVAL_MS} per session. A failure is logged, never thrown:
 * tracking must not break sign-in.
 */
export function createToucher(db: Db, now: () => Date): (sessionId: string, userId: string, log: Logger) => Promise<void> {
  const last = new Map<string, number>();
  return async (sessionId, userId, log) => {
    const at = now().getTime();
    const prev = last.get(sessionId);
    if (prev !== undefined && at - prev < TOUCH_INTERVAL_MS) return;
    if (last.size >= TOUCH_MEMO_MAX) last.clear();
    last.set(sessionId, at);
    try {
      await touchUser(db, userId, TOUCH_INTERVAL_MS);
    } catch (err) {
      log.warn('last-seen update failed', { err });
    }
  };
}

const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());

const toAdminUser = (r: AdminUserRow): AdminUser =>
  AdminUser.parse({
    email: r.email,
    name: r.name,
    registered: isRegistered({ email: r.email, name: r.name, registeredAt: r.registeredAt }),
    registeredAt: iso(r.registeredAt),
    lastSeenAt: iso(r.lastSeenAt),
    createdAt: iso(r.createdAt),
    companies: r.memberships,
  });

/** `GET /api/admin/users`: everyone, most recently seen first. */
export async function listPeople(db: Db): Promise<AdminUsersResponse> {
  return { users: (await listUsersForAdmin(db)).map(toAdminUser) };
}
