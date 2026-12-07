import { problemTypes } from '@glidepath/api-contract';
import { TenancyError, withUser, getCurrentUser } from '@glidepath/data-access';
import type { Db } from '@glidepath/data-access';
import type { TenantJobs } from '../../compose/tenant-jobs';
import type { Mailer } from '../../auth/mailer';
import { ApiError } from '../../app/problem';
import type { Authenticator, WithTenant } from '../../app/tenant';
import type { IndustryDetector } from './detect';
import type { BrewEstimator } from './estimate';
import type { OnboardingUploadDeps } from './uploads';

/** What the onboarding routes (ONB-03) need besides the app's own database, sign-in and tenant transaction. */
export interface OnboardingDeps {
  /** Starts `tenant.generate` (the worker's brew): `tenantJobsOverQueue(queue)` in the server. */
  jobs: TenantJobs;
  /** Outgoing mail for invites; null when none is configured (invites then answer 503). */
  mailer: Mailer | null;
  /** Industry detect for the wizard. */
  detector: IndustryDetector;
  /** PUBLIC_BASE_URL's origin; unset, invite links use the origin the request came to. */
  publicOrigin: string | null;
  /** Days an invite stays valid (INVITE_TTL_DAYS). */
  inviteTtlDays: number;
  /** Minutes a `brewing` tenant may go without progress before its owner may retry (GENERATE_STALE_MIN). */
  generateStaleMin: number;
  /**
   * Minutes a brew is estimated to take before any of its steps is done, when GENERATE_ETA_MIN is set. Unset: the
   * midpoint of `estimator`'s estimate (NXT-06), else 30.
   */
  generateEtaMin?: number;
  /** The brew estimate (NXT-06): `GET /api/onboarding/estimate` and the brewing ETA. Absent: the route answers 503. */
  estimator?: BrewEstimator;
  /** AUTH_OPEN_SIGNUP: signed-out visitors may use detect (keyword table only, rate-limited per address). */
  openSignup?: boolean;
  /** Signed-out detect requests per address and window; default 20 a minute. */
  detectLimit?: { max: number; windowMs: number };
  /**
   * Tenant creations one user may attempt per window (TEN-04: each one brews through the LLM); beyond it 429 with
   * Retry-After. Default ONBOARDING_CREATE_MAX per ONBOARDING_CREATE_WINDOW_MIN's defaults (20 a day).
   */
  createLimit?: { max: number; windowMs: number };
  /**
   * How many companies one login may create in all, any lifecycle (ONBOARDING_MAX_TENANTS_PER_USER); beyond it 403
   * `tenantLimit`, whose detail names `contactEmail` (ONBOARDING_CONTACT_EMAIL, may be empty). `exemptEmails` are the
   * platform administrators (PLATFORM_ADMIN_EMAILS, lower case). Absent: no limit (tests); the server always sets it.
   */
  tenantLimit?: { maxPerUser: number; contactEmail: string; exemptEmails: readonly string[] };
  /** UAT-03: the wizard's spreadsheet uploads (size cap IMPORT_MAX_BYTES, summarizer). Default: the Excel cap's default, `summarizeTabular`. */
  uploads?: OnboardingUploadDeps;
  /** The clock (tests). */
  now?: () => Date;
  /** Suffix of a derived slug after the numbered attempts are used up (tests). */
  randomSuffix?: () => string;
}

export interface OnboardingRoutesDeps extends OnboardingDeps {
  db: Db;
  authenticate: Authenticator;
  withTenant: WithTenant;
}

export const MS_PER_MIN = 60_000;
export const MS_PER_DAY = 24 * 60 * MS_PER_MIN;

/** The key the worker's `tenant.generate` keeps the onboarding request under (worker `REQUEST_KEY`), so a retry drafts for the same answers. */
export const GENERATE_REQUEST_KEY = 'tenant-generate/request.json';

/** The signed-in user, or 401. */
export async function requireUser(deps: Pick<OnboardingRoutesDeps, 'authenticate'>, c: Parameters<Authenticator>[0]) {
  const userId = await deps.authenticate(c);
  if (userId === null) throw ApiError.unauthenticated();
  return userId;
}

/** The user's own address and name (for the inviter line and to skip inviting oneself); 401 when the user is gone. */
export async function currentUser(db: Db, userId: string): Promise<{ id: string; email: string; name: string }> {
  const me = await withUser(db, userId, (tx) => getCurrentUser(tx));
  if (!me) throw ApiError.unauthenticated();
  return me;
}

/** Trims, drops empty and repeated addresses (case-insensitive, first spelling kept) and `skip` (the inviter's own). */
export function dedupeEmails(emails: readonly string[], skip?: string): string[] {
  const seen = new Set<string>(skip === undefined ? [] : [skip.toLowerCase()]);
  const out: string[] = [];
  for (const raw of emails) {
    const email = raw.trim();
    const key = email.toLowerCase();
    if (email === '' || seen.has(key)) continue;
    seen.add(key);
    out.push(email);
  }
  return out;
}

export const mailNotConfigured = (): ApiError =>
  new ApiError({
    status: 503,
    title: 'Service unavailable',
    detail: 'Invites are sent by e-mail and this server has no outgoing mail set up (SMTP_URL or MAIL_PROVIDER). Tell an administrator.',
  });

/** Every refusal of tenant creation, invites and acceptance as a 4xx problem (an unmapped reason would be a 500). */
export function tenancyProblem(err: unknown): unknown {
  if (!(err instanceof TenancyError)) return err;
  switch (err.reason) {
    case 'invalid':
      return ApiError.badRequest('The tenant name, address, client type or industry is not valid. Check them and try again.');
    case 'slug_taken':
      return new ApiError({ status: 409, title: 'Conflict', detail: 'That tenant address is already taken. Pick another.' });
    case 'unknown_user':
      return ApiError.unauthenticated();
    case 'no_template':
      return new ApiError({ status: 503, title: 'Service unavailable', detail: 'There is no ready tenant to copy the settings of a new one from. Tell an administrator.' });
    case 'invite_not_found':
      return ApiError.notFound('No such invite. Check the link in the e-mail.');
    case 'invite_wrong_user':
      return ApiError.forbidden('This invite is for another e-mail address. Sign in with the address it was sent to.');
    case 'invite_used':
      return new ApiError({ status: 409, title: 'Conflict', detail: 'This invite was already used.' });
    case 'invite_expired':
      return new ApiError({ status: 410, title: 'Gone', detail: 'This invite has expired. Ask a tenant owner to send a new one.' });
    default:
      return err;
  }
}

/** The 403 problem for a login that already created its share of companies. */
export function tenantLimitProblem(maxPerUser: number, contactEmail: string): ApiError {
  const noun = maxPerUser === 1 ? 'company' : 'companies';
  return new ApiError({
    status: 403,
    title: 'Company limit reached',
    detail: `You can create at most ${maxPerUser} ${noun}. If you need more, please contact the admin.`,
    type: problemTypes.tenantLimit,
    limit: maxPerUser,
    contactEmail: contactEmail === '' ? null : contactEmail,
  });
}
