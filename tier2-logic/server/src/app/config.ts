import { MembershipRole } from '@glidepath/api-contract';
import { z } from 'zod';
import { MAIL_PROVIDERS } from '../auth/mailer';
import { DEFAULT_IMPORT_MAX_BYTES } from '../routes/excel/limits';

/**
 * Configuration comes from environment variables only (CLAUDE.md rule 10, 12-factor, doc 11 §4).
 * The database is configured by DATABASE_URL alone (ADR-015): host, role, database and TLS are in the URL.
 * SESSION_IDLE_MIN and AI_MAX_TOKENS_PER_JOB are operational limits with defaults here (ADR-022).
 * SMTP_URL and AUTH_LINK_TTL_MIN configure magic-link sign-in (ADR-014, API-02); PUBLIC_BASE_URL is the
 * origin users open the app on: magic links point there, state-changing requests must come from it, and
 * an `http:` value turns the cookies' Secure attribute off for local plain-http runs.
 * CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD (both or neither) turn on sign-in by Cloudflare Access JWT (OPS-09);
 * ACCESS_AUTO_TENANTS, ACCESS_AUTO_ROLE and ACCESS_ALLOWED_DOMAINS shape the accounts it creates (auth/access.ts).
 * PLATFORM_ADMIN_EMAILS names the users who may edit the e-mail domain access rules (auth/admin.ts).
 * FEEDBACK_FORM_URL and FEEDBACK_TENANT_LABELS shape the Feedback link `GET /api/me` hands the SPA (NXT-05).
 */

const intFromEnv = (name: string, def: number, min = 1) =>
  z.preprocess(
    (v) => (v === undefined || v === '' ? def : typeof v === 'string' && /^-?\d+$/.test(v.trim()) ? Number(v) : v),
    z
      .number({ error: `${name} must be an integer` })
      .int(`${name} must be an integer`)
      .min(min, `${name} must be at least ${min}`),
  );

export const MIN_AUTH_SECRET_LENGTH = 16;
export const DEFAULT_PORT = 8080;
export const DEFAULT_SESSION_IDLE_MIN = 30;
/** MUS-01: how long a person shows as editing after their last edit, and how long presence changes are collected. */
export const DEFAULT_PRESENCE_EDITING_SEC = 60;
export const DEFAULT_PRESENCE_DEBOUNCE_MS = 250;
/** MUS-03: minutes of quiet that end an edit burst (one automatic journal run per person per scenario per burst). */
export const DEFAULT_JOURNAL_BURST_GAP_MIN = 5;
export const DEFAULT_AI_MAX_TOKENS_PER_JOB = 200_000;
export const DEFAULT_AUTH_LINK_TTL_MIN = 15;
/** Days a tenant invite stays valid (ONB-03). */
export const DEFAULT_INVITE_TTL_DAYS = 7;
export const MAX_INVITE_TTL_DAYS = 90;
/** Minutes a brewing tenant may go without a lifecycle write before its owner may retry the brew (a killed worker). */
export const DEFAULT_GENERATE_STALE_MIN = 45;
/** Minutes a brew is expected to take before any step has finished (the brewing screen's first estimate). */
export const DEFAULT_GENERATE_ETA_MIN = 30;
/** A sign-in link is a bearer credential in a mailbox: never valid for more than a day. */
export const MAX_AUTH_LINK_TTL_MIN = 24 * 60;
/**
 * TEN-04 abuse limits, in-process (one window per server process): tenants one user may try to create per window
 * (each starts an LLM brew), and sign-in links one client address may request per window (each sends a mail).
 */
export const DEFAULT_ONBOARDING_CREATE_MAX = 20;
export const DEFAULT_ONBOARDING_CREATE_WINDOW_MIN = 24 * 60;
/** Companies one login may create over its lifetime (platform administrators are exempt). */
export const DEFAULT_ONBOARDING_MAX_TENANTS_PER_USER = 1;
export const DEFAULT_AUTH_LINK_MAX_PER_IP = 30;
export const DEFAULT_AUTH_LINK_WINDOW_MIN = 10;

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** An on/off switch: `1`, `true`, `yes` or `on` (any case) is on; unset or empty is `def`; anything else is an error. */
const flagFromEnv = (name: string, def = false) =>
  z.preprocess(
    (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? def : typeof v === 'string' ? v.trim().toLowerCase() : v),
    z.union([z.boolean(), z.enum(['1', 'true', 'yes', 'on', '0', 'false', 'no', 'off'], { error: `${name} must be on or off (1/0, true/false, yes/no)` })])
      .transform((v) => v === true || v === '1' || v === 'true' || v === 'yes' || v === 'on'),
  );

const optionalText = z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().trim().optional());

/** A comma-separated list: trimmed, lower case, empty entries dropped. */
const csv = (name: string, item: RegExp, def: string) =>
  z.preprocess(
    (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? def : v),
    z
      .string()
      .transform((v) => v.split(',').map((x) => x.trim().toLowerCase()).filter((x) => x !== ''))
      .refine((xs) => xs.every((x) => item.test(x)), `${name} must be a comma-separated list of ${item.source}`),
  );

/** `icy-recipe-ffdf.cloudflareaccess.com`, optionally with `https://` and a trailing slash. */
const TEAM_DOMAIN = /^(?:https:\/\/)?([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)\/?$/i;
const SLUG = /^[a-z0-9][a-z0-9_-]*$/;
const DOMAIN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const EMAIL_ADDRESS = /^[^@\s,]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
/** ACCESS_AUTO_TENANTS default: the first tenant (CLAUDE.md: AA is the first tenant). `none` turns auto-membership off. */
export const DEFAULT_ACCESS_AUTO_TENANTS = 'aa';
export const DEFAULT_ACCESS_AUTO_ROLE: MembershipRole = 'editor';

/** A tenant slug, `*` (any other tenant) or `-` (no tenant): the keys of FEEDBACK_TENANT_LABELS. */
const FEEDBACK_LABEL_KEY = /^(?:[a-z0-9][a-z0-9-]{0,62}|\*|-)$/;
const FEEDBACK_LABEL_MAX = 200;

/**
 * FEEDBACK_TENANT_LABELS: `key=label` pairs, comma-separated (`aa=AA (American),*=Other,-=Landing page`). A label is
 * the text after the first `=`, trimmed (no comma); keys are lower-cased. Empty: no labels (the tenant's name is sent).
 */
const feedbackLabels = z.preprocess(
  (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? '' : v),
  z.string().transform((v, ctx) => {
    const out: Record<string, string> = {};
    for (const part of v.split(',')) {
      if (part.trim() === '') continue;
      const at = part.indexOf('=');
      const key = (at < 0 ? '' : part.slice(0, at)).trim().toLowerCase();
      const label = at < 0 ? '' : part.slice(at + 1).trim();
      if (!FEEDBACK_LABEL_KEY.test(key) || label === '' || label.length > FEEDBACK_LABEL_MAX || key in out) {
        ctx.addIssue({
          code: 'custom',
          message: 'FEEDBACK_TENANT_LABELS must be comma-separated key=label pairs (key: a tenant slug, * or -; each key once)',
        });
        return z.NEVER;
      }
      out[key] = label;
    }
    return out;
  }),
);

const required = (name: string) => z.string({ error: `${name} is required` }).trim().min(1, `${name} is required`);

export const ConfigSchema = z.object({
  DATABASE_URL: required('DATABASE_URL').refine((v) => {
    try {
      const p = new URL(v).protocol;
      return p === 'postgres:' || p === 'postgresql:';
    } catch {
      return false;
    }
  }, 'DATABASE_URL must be a postgres:// or postgresql:// URL'),
  AUTH_SECRET: required('AUTH_SECRET').min(
    MIN_AUTH_SECRET_LENGTH,
    `AUTH_SECRET must be at least ${MIN_AUTH_SECRET_LENGTH} characters`,
  ),
  PORT: intFromEnv('PORT', DEFAULT_PORT, 0).pipe(z.number().max(65535, 'PORT must be at most 65535')),
  LOG_LEVEL: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(LOG_LEVELS, { error: `LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')}` }).default('info'),
  ),
  PUBLIC_BASE_URL: z.preprocess((v) => (v === '' ? undefined : v), z.url('PUBLIC_BASE_URL must be a URL').optional()),
  SESSION_IDLE_MIN: intFromEnv('SESSION_IDLE_MIN', DEFAULT_SESSION_IDLE_MIN),
  PRESENCE_EDITING_SEC: intFromEnv('PRESENCE_EDITING_SEC', DEFAULT_PRESENCE_EDITING_SEC),
  PRESENCE_DEBOUNCE_MS: intFromEnv('PRESENCE_DEBOUNCE_MS', DEFAULT_PRESENCE_DEBOUNCE_MS),
  JOURNAL_BURST_GAP_MIN: intFromEnv('JOURNAL_BURST_GAP_MIN', DEFAULT_JOURNAL_BURST_GAP_MIN),
  /** MUS-03: output node ids that make a journal run's headline, comma-separated, in display order. Empty: the domain's default list. */
  JOURNAL_HEADLINE_NODES: csv('JOURNAL_HEADLINE_NODES', /^[a-z][a-z0-9_.]*$/, ''),
  AI_MAX_TOKENS_PER_JOB: intFromEnv('AI_MAX_TOKENS_PER_JOB', DEFAULT_AI_MAX_TOKENS_PER_JOB),
  /** Mail provider: `smtp` (SMTP_URL, default), `log` (subject and recipient to the log) or `memory` (tests). */
  MAIL_PROVIDER: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.enum(MAIL_PROVIDERS, { error: `MAIL_PROVIDER must be one of ${MAIL_PROVIDERS.join(', ')}` }).default('smtp'),
  ),
  /** Outgoing mail for magic links (`smtp://mail:1025` is mailpit). Unset: sign-in links cannot be sent (503). */
  SMTP_URL: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z
      .string()
      .refine((v) => {
        try {
          const p = new URL(v).protocol;
          return p === 'smtp:' || p === 'smtps:';
        } catch {
          return false;
        }
      }, 'SMTP_URL must be an smtp:// or smtps:// URL')
      .optional(),
  ),
  /** Largest workbook `POST imports` takes, in bytes (ADR-022); `importMaxBytes()` clamps it to the object store's own cap. */
  IMPORT_MAX_BYTES: intFromEnv('IMPORT_MAX_BYTES', DEFAULT_IMPORT_MAX_BYTES),
  /** pg-boss schema of the job queue (the worker's `JOB_QUEUE_SCHEMA`): the server sends jobs to it. */
  JOB_QUEUE_SCHEMA: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z
      .string()
      .regex(/^[a-z_][a-z0-9_]*$/, 'JOB_QUEUE_SCHEMA must be a lower-case SQL identifier')
      .default('pgboss'),
  ),
  AUTH_LINK_TTL_MIN: intFromEnv('AUTH_LINK_TTL_MIN', DEFAULT_AUTH_LINK_TTL_MIN).pipe(
    z.number().max(MAX_AUTH_LINK_TTL_MIN, `AUTH_LINK_TTL_MIN must be at most ${MAX_AUTH_LINK_TTL_MIN}`),
  ),
  /**
   * Open sign-up (TEN-03): when on, a magic link may be requested for an address with no account; following it
   * creates the account (never the request, so a typo creates nobody). Off by default: only known users sign in.
   */
  AUTH_OPEN_SIGNUP: flagFromEnv('AUTH_OPEN_SIGNUP'),
  /** Days an invite to a tenant stays valid (ONB-03). */
  INVITE_TTL_DAYS: intFromEnv('INVITE_TTL_DAYS', DEFAULT_INVITE_TTL_DAYS).pipe(
    z.number().max(MAX_INVITE_TTL_DAYS, `INVITE_TTL_DAYS must be at most ${MAX_INVITE_TTL_DAYS}`),
  ),
  /** Minutes without progress after which a `brewing` tenant counts as stalled and its owner may retry the brew. */
  GENERATE_STALE_MIN: intFromEnv('GENERATE_STALE_MIN', DEFAULT_GENERATE_STALE_MIN),
  /** Minutes a brew is estimated to take before any of its steps has finished (`estimatedReadyAt` of the status). */
  GENERATE_ETA_MIN: intFromEnv('GENERATE_ETA_MIN', DEFAULT_GENERATE_ETA_MIN),
  /** Tenant creations (`POST /api/onboarding`) one user may attempt per ONBOARDING_CREATE_WINDOW_MIN; then 429. */
  ONBOARDING_CREATE_MAX: intFromEnv('ONBOARDING_CREATE_MAX', DEFAULT_ONBOARDING_CREATE_MAX),
  ONBOARDING_CREATE_WINDOW_MIN: intFromEnv('ONBOARDING_CREATE_WINDOW_MIN', DEFAULT_ONBOARDING_CREATE_WINDOW_MIN),
  /**
   * Companies one login may create in all (any lifecycle; `POST /api/onboarding` answers 403 `tenantLimit` beyond it).
   * Platform administrators (PLATFORM_ADMIN_EMAILS) are exempt.
   */
  ONBOARDING_MAX_TENANTS_PER_USER: intFromEnv('ONBOARDING_MAX_TENANTS_PER_USER', DEFAULT_ONBOARDING_MAX_TENANTS_PER_USER),
  /** Where the limit message tells a person to ask for more companies (mailto link in the SPA). Empty: no address shown. */
  ONBOARDING_CONTACT_EMAIL: z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().toLowerCase() : v),
    z.union([z.literal(''), z.string().regex(EMAIL_ADDRESS, 'ONBOARDING_CONTACT_EMAIL must be one e-mail address')]),
  ).default(''),
  /** Sign-in links (`POST /api/auth/magic-link`) one client address may request per AUTH_LINK_WINDOW_MIN; then 429. */
  AUTH_LINK_MAX_PER_IP: intFromEnv('AUTH_LINK_MAX_PER_IP', DEFAULT_AUTH_LINK_MAX_PER_IP),
  AUTH_LINK_WINDOW_MIN: intFromEnv('AUTH_LINK_WINDOW_MIN', DEFAULT_AUTH_LINK_WINDOW_MIN),
  /**
   * Cloudflare Access team domain (`<team>.cloudflareaccess.com`): the JWT issuer, and where its signing keys are
   * (`https://<team>/cdn-cgi/access/certs`). Normalised to `https://<host>`. Unset: no Access sign-in.
   */
  CF_ACCESS_TEAM_DOMAIN: optionalText.pipe(
    z
      .string()
      .regex(TEAM_DOMAIN, 'CF_ACCESS_TEAM_DOMAIN must be a host name such as <team>.cloudflareaccess.com')
      .transform((v) => `https://${TEAM_DOMAIN.exec(v)![1]!.toLowerCase()}`)
      .optional(),
  ),
  /** Application Audience (AUD) tag of the Access application: the JWT's `aud` must contain it. */
  CF_ACCESS_AUD: optionalText,
  /** Tenant slugs an Access-verified user with no membership joins (`none`: none). */
  ACCESS_AUTO_TENANTS: csv('ACCESS_AUTO_TENANTS', SLUG, DEFAULT_ACCESS_AUTO_TENANTS).transform((xs) =>
    xs.length === 1 && xs[0] === 'none' ? [] : xs,
  ),
  /** Role of those memberships. */
  ACCESS_AUTO_ROLE: z.preprocess(
    (v) => (v === undefined || v === '' ? DEFAULT_ACCESS_AUTO_ROLE : v),
    z.enum(MembershipRole.options, { error: `ACCESS_AUTO_ROLE must be one of ${MembershipRole.options.join(', ')}` }),
  ),
  /** Optional re-check of the address domain after Access (which enforces its own policy); empty: no re-check. */
  ACCESS_ALLOWED_DOMAINS: csv('ACCESS_ALLOWED_DOMAINS', DOMAIN, ''),
  /**
   * Addresses of the platform administrators (lower case): they may edit the e-mail domain -> tenant access rules
   * (`/api/admin/domain-access`, `/admin/access`). Empty: nobody.
   */
  PLATFORM_ADMIN_EMAILS: csv('PLATFORM_ADMIN_EMAILS', EMAIL_ADDRESS, ''),
  /**
   * The feedback form (an https URL, e.g. a Tally form) the SPA's Feedback button opens with the viewer's name, address,
   * tenant and page as query parameters (`GET /api/me` `feedbackUrl`). Empty: no Feedback button.
   */
  FEEDBACK_FORM_URL: optionalText.pipe(
    z
      .string()
      .refine((v) => {
        try {
          return new URL(v).protocol === 'https:';
        } catch {
          return false;
        }
      }, 'FEEDBACK_FORM_URL must be an https:// URL')
      .optional(),
  ),
  /** What the feedback form's `tenant` field says per tenant slug (`*` any other, `-` none); see `feedbackLabels`. */
  FEEDBACK_TENANT_LABELS: feedbackLabels,
});

export type Config = z.infer<typeof ConfigSchema>;

/** Names of the variables the loader reads, in the order they are listed in errors. */
export const CONFIG_VARS = Object.keys(ConfigSchema.shape) as (keyof Config)[];

/**
 * Startup failure. `missing` lists variables that are unset or empty, `invalid` those that are set but
 * wrong. Messages never contain the values (they may be secrets).
 */
export class ConfigError extends Error {
  readonly missing: string[];
  readonly invalid: { name: string; message: string }[];

  constructor(missing: string[], invalid: { name: string; message: string }[]) {
    const parts: string[] = [];
    if (missing.length > 0) parts.push(`missing environment variables: ${missing.join(', ')}`);
    if (invalid.length > 0) {
      parts.push(`invalid environment variables: ${invalid.map((i) => `${i.name} (${i.message})`).join('; ')}`);
    }
    super(`Invalid configuration: ${parts.join('; ')}`);
    this.name = 'ConfigError';
    this.missing = missing;
    this.invalid = invalid;
  }
}

/** Reads and validates the environment. Throws {@link ConfigError} listing every problem at once. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const picked: Record<string, string | undefined> = {};
  for (const name of CONFIG_VARS) picked[name] = env[name];
  const result = ConfigSchema.safeParse(picked);
  if (result.success) {
    // Access sign-in needs both the issuer and the audience: one without the other is a half-done setup.
    const { CF_ACCESS_TEAM_DOMAIN: team, CF_ACCESS_AUD: aud } = result.data;
    if (team && !aud) throw new ConfigError(['CF_ACCESS_AUD'], []);
    if (aud && !team) throw new ConfigError(['CF_ACCESS_TEAM_DOMAIN'], []);
    return result.data;
  }

  const missing = new Set<string>();
  const invalid = new Map<string, string>();
  for (const issue of result.error.issues) {
    const name = String(issue.path[0] ?? '');
    const raw = env[name];
    if (raw === undefined || raw.trim() === '') missing.add(name);
    else if (!invalid.has(name)) invalid.set(name, issue.message);
  }
  throw new ConfigError(
    [...missing],
    [...invalid].map(([name, message]) => ({ name, message })),
  );
}
