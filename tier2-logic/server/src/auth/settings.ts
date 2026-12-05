import { DEFAULT_AUTH_LINK_MAX_PER_IP, DEFAULT_AUTH_LINK_WINDOW_MIN } from '../app/config';
import type { Config } from '../app/config';

/**
 * Auth settings, all from env through the app config (CLAUDE.md rule 10). No secret has a default.
 *
 * - `AUTH_SECRET` keys the cookie signature, the CSRF tokens and the stored hashes (crypto.ts).
 * - `PUBLIC_BASE_URL` is the one origin the app is served from: magic links point there and
 *   state-changing requests must carry it as `Origin`. Its scheme decides the cookies' Secure
 *   attribute: `https:` (or unset) sets it; `http:` (a local plain-http run, e.g.
 *   `PUBLIC_BASE_URL=http://localhost:5173`) leaves it off, since browsers drop Secure cookies there.
 * - `PUBLIC_BASE_URL` also names the passkey relying party (API-03): its host name is the RP id and its
 *   origin the only origin a passkey ceremony may come from.
 * - `AUTH_LINK_TTL_MIN`: minutes a magic link stays valid.
 * - `SMTP_URL`: where links are mailed (mailpit locally, ADR-014).
 * - `AUTH_OPEN_SIGNUP`: a link may be requested for an address with no account; following it creates the account.
 * - `PLATFORM_ADMIN_EMAILS`: the platform administrators (the e-mail domain access rules, auth/admin.ts).
 * - `FEEDBACK_FORM_URL`, `FEEDBACK_TENANT_LABELS`: the Feedback link `GET /api/me` hands the SPA (NXT-05).
 */
export interface AuthSettings {
  readonly secret: string;
  /** Origin of PUBLIC_BASE_URL (`https://host[:port]`), or null when unset. */
  readonly publicOrigin: string | null;
  /** WebAuthn relying-party id: the host name of PUBLIC_BASE_URL (API-03), or null when unset. */
  readonly rpId: string | null;
  readonly cookieSecure: boolean;
  readonly linkTtlMin: number;
  /** Lifetime of a session from sign-in (absolute; the user signs in again after it). */
  readonly sessionTtlMs: number;
  readonly smtpUrl: string | null;
  /** AUTH_OPEN_SIGNUP: new visitors may sign up by magic link (the account is created when the link is followed). */
  readonly openSignup: boolean;
  /**
   * Sign-in links one client address may request per window (AUTH_LINK_MAX_PER_IP, AUTH_LINK_WINDOW_MIN; TEN-04): a
   * flood of link mails, to one address or many, stops at 429. Absent: the defaults (30 per 10 minutes).
   */
  readonly linkLimit?: { readonly max: number; readonly windowMs: number };
  /** PLATFORM_ADMIN_EMAILS, lower case: the users who may edit the e-mail domain access rules. Empty: nobody. */
  readonly adminEmails: readonly string[];
  /** FEEDBACK_FORM_URL: the feedback form, or null (no Feedback button). */
  readonly feedbackUrl: string | null;
  /** FEEDBACK_TENANT_LABELS: the form's tenant label per slug, `*` and `-`; empty: none. */
  readonly feedbackTenantLabels: Readonly<Record<string, string>>;
}

/**
 * Hours a sign-in lasts. An operational limit like the health-check timeout, not a business number;
 * make it an env setting (ADR-022 style) if it ever needs tuning per deployment.
 */
export const SESSION_TTL_HOURS = 12;
const MS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;

export function authSettingsFrom(
  config: Pick<Config, 'AUTH_SECRET' | 'PUBLIC_BASE_URL' | 'AUTH_LINK_TTL_MIN' | 'SMTP_URL'> &
    Partial<
      Pick<
        Config,
        | 'AUTH_OPEN_SIGNUP'
        | 'AUTH_LINK_MAX_PER_IP'
        | 'AUTH_LINK_WINDOW_MIN'
        | 'PLATFORM_ADMIN_EMAILS'
        | 'FEEDBACK_FORM_URL'
        | 'FEEDBACK_TENANT_LABELS'
      >
    >,
): AuthSettings {
  const base = config.PUBLIC_BASE_URL ? new URL(config.PUBLIC_BASE_URL) : null;
  return {
    secret: config.AUTH_SECRET,
    publicOrigin: base ? base.origin : null,
    rpId: base ? base.hostname : null,
    cookieSecure: base?.protocol !== 'http:',
    linkTtlMin: config.AUTH_LINK_TTL_MIN,
    sessionTtlMs: SESSION_TTL_HOURS * MINUTES_PER_HOUR * MS_PER_MINUTE,
    smtpUrl: config.SMTP_URL ?? null,
    openSignup: config.AUTH_OPEN_SIGNUP === true,
    linkLimit: {
      max: config.AUTH_LINK_MAX_PER_IP ?? DEFAULT_AUTH_LINK_MAX_PER_IP,
      windowMs: (config.AUTH_LINK_WINDOW_MIN ?? DEFAULT_AUTH_LINK_WINDOW_MIN) * MS_PER_MINUTE,
    },
    adminEmails: (config.PLATFORM_ADMIN_EMAILS ?? []).map((e) => e.toLowerCase()),
    feedbackUrl: config.FEEDBACK_FORM_URL ?? null,
    feedbackTenantLabels: config.FEEDBACK_TENANT_LABELS ?? {},
  };
}

export const minutesToMs = (min: number): number => min * MS_PER_MINUTE;
