import { sql } from '@glidepath/data-access';
import type { Db } from '@glidepath/data-access';

/**
 * SQL for the global auth tables (tier3-data/migrations/manual/0002_auth_tables.sql: auth_token,
 * auth_session, passkey; DATA-11) and the app_user lookups. These tables have no tenant_id and no RLS
 * (a user signs in before choosing a tenant); the app role's grants are the whole access rule, so
 * these statements run on the app's `Db` outside withTenant / withUser.
 *
 * Every statement is a data-access `sql` template: values travel as bind parameters only. Only hashes
 * are written: `token_hash` (crypto.hashLinkToken) and the session id (crypto.sessionIdFor).
 * Timestamps come from the caller's clock so expiry is testable; `created_at` keeps the DB default.
 */

/** Anything that runs a statement: the app `Db` or one of its transactions. */
export type Executor = Pick<Db, 'execute'>;

export interface UserRef {
  readonly id: string;
  readonly email: string;
}

export interface ConsumedToken {
  readonly id: string;
  readonly email: string;
  readonly userId: string | null;
}

export interface SessionRow {
  readonly userId: string;
  readonly expiresAt: Date;
}

/** app_user by e-mail (citext: case-insensitive). */
export async function findUserByEmail(ex: Executor, email: string): Promise<UserRef | null> {
  const r = await ex.execute<{ id: string; email: string }>(
    sql`select id, email::text as email from app_user where email = ${email}`,
  );
  return r.rows[0] ?? null;
}

/**
 * Serialises link requests for one address until the end of the transaction (transaction-scoped
 * advisory lock: pooler safe), so the live-link limit holds under concurrent requests.
 */
export async function lockAddress(ex: Executor, email: string): Promise<void> {
  await ex.execute(sql`select pg_advisory_xact_lock(hashtextextended(lower(${email}), 0))`);
}

/** Drops the address's tokens that can no longer be used (consumed or expired). */
export async function pruneTokens(ex: Executor, email: string, now: Date): Promise<void> {
  await ex.execute(
    sql`delete from auth_token where email = ${email} and (consumed_at is not null or expires_at <= ${now})`,
  );
}

/** Unconsumed, unexpired links of the address. */
export async function countLiveTokens(ex: Executor, email: string, now: Date): Promise<number> {
  const r = await ex.execute<{ n: number }>(
    sql`select count(*)::int as n from auth_token where email = ${email} and consumed_at is null and expires_at > ${now}`,
  );
  return r.rows[0]?.n ?? 0;
}

export async function insertToken(
  ex: Executor,
  t: { tokenHash: string; email: string; userId: string | null; expiresAt: Date },
): Promise<void> {
  await ex.execute(
    sql`insert into auth_token (token_hash, email, user_id, expires_at) values (${t.tokenHash}, ${t.email}, ${t.userId}, ${t.expiresAt})`,
  );
}

export async function deleteToken(ex: Executor, tokenHash: string): Promise<void> {
  await ex.execute(sql`delete from auth_token where token_hash = ${tokenHash}`);
}

/**
 * Single use: marks the token consumed if it is unconsumed and unexpired, in one statement, and
 * returns it; otherwise null. Two concurrent callbacks with one token cannot both succeed.
 */
export async function consumeToken(
  ex: Executor,
  tokenHash: string,
  now: Date,
): Promise<ConsumedToken | null> {
  const r = await ex.execute<{ id: string; email: string; user_id: string | null }>(
    sql`update auth_token set consumed_at = ${now}
        where token_hash = ${tokenHash} and consumed_at is null and expires_at > ${now}
        returning id, email::text as email, user_id`,
  );
  const row = r.rows[0];
  return row ? { id: row.id, email: row.email, userId: row.user_id } : null;
}

/** After a sign-in: the address's other links are void. */
export async function deleteOtherTokens(
  ex: Executor,
  email: string,
  keepId: string,
): Promise<void> {
  await ex.execute(sql`delete from auth_token where email = ${email} and id <> ${keepId}`);
}

export async function insertSession(
  ex: Executor,
  s: { id: string; userId: string; expiresAt: Date },
): Promise<void> {
  await ex.execute(
    sql`insert into auth_session (id, user_id, expires_at) values (${s.id}, ${s.userId}, ${s.expiresAt})`,
  );
}

/** The unexpired session with this id, or null. */
export async function findSession(ex: Executor, id: string, now: Date): Promise<SessionRow | null> {
  const r = await ex.execute<{ user_id: string; expires_at: Date }>(
    sql`select user_id, expires_at from auth_session where id = ${id} and expires_at > ${now}`,
  );
  const row = r.rows[0];
  return row ? { userId: row.user_id, expiresAt: new Date(row.expires_at) } : null;
}

export async function deleteSession(ex: Executor, id: string): Promise<void> {
  await ex.execute(sql`delete from auth_session where id = ${id}`);
}

/** Drops the user's expired sessions (housekeeping at sign-in). */
export async function pruneSessions(ex: Executor, userId: string, now: Date): Promise<void> {
  await ex.execute(
    sql`delete from auth_session where user_id = ${userId} and expires_at <= ${now}`,
  );
}

// ---- passkey (API-03) -------------------------------------------------------------------------

export interface UserProfile extends UserRef {
  readonly name: string;
}

export interface PasskeyRow {
  /** base64url credential id, as the browser reports it. */
  readonly credentialId: string;
  readonly userId: string;
  /** COSE public key. */
  readonly publicKey: Uint8Array<ArrayBuffer>;
  readonly signCount: number;
  readonly transports: string[] | null;
}

/** app_user by id. */
export async function findUserById(ex: Executor, id: string): Promise<UserProfile | null> {
  const r = await ex.execute<{ id: string; email: string; name: string }>(
    sql`select id, email::text as email, name from app_user where id = ${id}`,
  );
  return r.rows[0] ?? null;
}

/** Credential ids of the user's passkeys (excluded when registering another). */
export async function listPasskeys(
  ex: Executor,
  userId: string,
): Promise<{ credentialId: string; transports: string[] | null }[]> {
  const r = await ex.execute<{ credential_id: string; transports: string[] | null }>(
    sql`select credential_id, transports from passkey where user_id = ${userId} order by created_at`,
  );
  return r.rows.map((x) => ({ credentialId: x.credential_id, transports: x.transports }));
}

export async function findPasskey(ex: Executor, credentialId: string): Promise<PasskeyRow | null> {
  const r = await ex.execute<{
    credential_id: string;
    user_id: string;
    public_key: Buffer;
    sign_count: string | number;
    transports: string[] | null;
  }>(
    sql`select credential_id, user_id, public_key, sign_count, transports from passkey where credential_id = ${credentialId}`,
  );
  const row = r.rows[0];
  return row
    ? {
        credentialId: row.credential_id,
        userId: row.user_id,
        publicKey: new Uint8Array(row.public_key),
        signCount: Number(row.sign_count),
        transports: row.transports,
      }
    : null;
}

/** Stores a verified credential; false when the credential id is already registered. */
export async function insertPasskey(
  ex: Executor,
  p: {
    credentialId: string;
    userId: string;
    publicKey: Uint8Array;
    signCount: number;
    transports: string[] | null;
    label: string | null;
    createdAt: Date;
  },
): Promise<boolean> {
  const r = await ex.execute<{ credential_id: string }>(
    sql`insert into passkey (credential_id, user_id, public_key, sign_count, transports, label, created_at)
        values (${p.credentialId}, ${p.userId}, ${Buffer.from(p.publicKey)}, ${p.signCount},
                ${sql.param(p.transports)}::text[], ${p.label}, ${p.createdAt})
        on conflict (credential_id) do nothing
        returning credential_id`,
  );
  return r.rows.length === 1;
}

/**
 * Records a verified use: the new signature counter and the time, only if the stored counter is still
 * the one the assertion was checked against (two concurrent uses cannot both pass). Returns the owner.
 */
export async function usePasskey(
  ex: Executor,
  u: { credentialId: string; expectedCount: number; newCount: number; at: Date },
): Promise<string | null> {
  const r = await ex.execute<{ user_id: string }>(
    sql`update passkey set sign_count = ${u.newCount}, last_used_at = ${u.at}
        where credential_id = ${u.credentialId} and sign_count = ${u.expectedCount}
        returning user_id`,
  );
  return r.rows[0]?.user_id ?? null;
}

// ---- Cloudflare Access (OPS-09) -----------------------------------------------------------------

/**
 * The app_user of an address Cloudflare Access verified, created when new (name = the address). Goes through the
 * SECURITY DEFINER function of manual migration 0006: the app role has no INSERT on app_user.
 */
export async function provisionAccessUser(ex: Executor, email: string): Promise<string> {
  const r = await ex.execute<{ id: string }>(
    sql`select access_provision_user(${email}::citext, ${email}) as id`,
  );
  const id = r.rows[0]?.id;
  if (!id) throw new Error('access_provision_user returned no id');
  return id;
}

/** What {@link joinTenant} did: joined (or was a member already), or why it left the tenant alone. */
export type JoinOutcome = 'joined' | 'missing' | 'not_ready' | 'onboarded';

/**
 * Inside `withTenant` (RLS: only the tenant of `app.tenant_id` is visible or writable): adds the user to that
 * tenant with `role` unless they are a member already. Refused, with the reason, when the tenant row is not there
 * or has another slug (`missing`), when its model data is not `ready` (`not_ready`: brewing or failed), or when a
 * user created it (`onboarded`: onboarding or an AI new-tenant seed sets `created_by`). TEN-04: a sign-in through
 * Cloudflare Access only ever joins a tenant the operator seeded and named in ACCESS_AUTO_TENANTS, never one a
 * user made, even under a slug the operator listed.
 */
export async function joinTenant(
  ex: Executor,
  m: { slug: string; userId: string; role: string },
): Promise<JoinOutcome> {
  const t = await ex.execute<{ slug: string; lifecycle: string; created_by: string | null }>(
    sql`select slug, lifecycle, created_by from tenant`,
  );
  const row = t.rows.length === 1 ? t.rows[0]! : undefined;
  if (row === undefined || row.slug !== m.slug) return 'missing';
  if (row.created_by !== null) return 'onboarded';
  if (row.lifecycle !== 'ready') return 'not_ready';
  await ex.execute(
    sql`insert into tenant_membership (tenant_id, user_id, role)
        values (nullif(current_setting('app.tenant_id', true), '')::uuid, ${m.userId}, ${m.role}::tenant_membership_role)
        on conflict (tenant_id, user_id) do nothing`,
  );
  return 'joined';
}

// ---- e-mail domain access rules (manual migration 0010) ---------------------------------------------------------

/** A rule as tier 2 reads it: the domain, a tenant slug or `*`, the role it grants (never owner). */
export interface DomainRuleRow {
  readonly domain: string;
  readonly tenant: string;
  readonly role: string;
}

/** Every rule, by domain then tenant (`*` first). access_domain_rule is global and SELECT-only for the app role. */
export async function listDomainRules(ex: Executor): Promise<DomainRuleRow[]> {
  const r = await ex.execute<{ domain: string; tenant_slug: string; role: string }>(
    sql`select domain::text as domain, tenant_slug, role::text as role from access_domain_rule order by domain, tenant_slug`,
  );
  return r.rows.map((x) => ({ domain: x.domain, tenant: x.tenant_slug, role: x.role }));
}

/** True when at least one rule names `domain` (lower case). */
export async function domainHasRule(ex: Executor, domain: string): Promise<boolean> {
  const r = await ex.execute<{ ok: boolean }>(
    sql`select exists (select 1 from access_domain_rule where domain = ${domain}::citext) as ok`,
  );
  return r.rows[0]?.ok === true;
}

/** Adds the rule or changes its role (SECURITY DEFINER access_domain_rule_put; the app role cannot write the table). */
export async function putDomainRule(ex: Executor, rule: DomainRuleRow, actor: string): Promise<void> {
  await ex.execute(
    sql`select access_domain_rule_put(${rule.domain}, ${rule.tenant}, ${rule.role}::tenant_membership_role, ${actor}::uuid)`,
  );
}

/** Removes the rule; false when there was none. Memberships it granted stay (access_domain_rule_delete). */
export async function deleteDomainRule(ex: Executor, key: { domain: string; tenant: string }): Promise<boolean> {
  const r = await ex.execute<{ ok: boolean }>(sql`select access_domain_rule_delete(${key.domain}, ${key.tenant}) as ok`);
  return r.rows[0]?.ok === true;
}

/**
 * Adds the memberships the rules of the user's address domain grant on ready tenants, never changing an existing one
 * (SECURITY DEFINER access_domain_sync). Returns how many were added.
 */
export async function syncAccessDomain(ex: Executor, userId: string): Promise<number> {
  const r = await ex.execute<{ n: number }>(sql`select access_domain_sync(${userId}::uuid) as n`);
  return r.rows[0]?.n ?? 0;
}

// ---- registration and the people list (manual migration 0011, NXT-05) ----------------------------------------

/** What tier 2 reads to decide whether a user has registered (people.ts `isRegistered`). */
export interface RegistrationRow {
  readonly email: string;
  readonly name: string;
  readonly registeredAt: Date | null;
}

/** The user's address, name and registration time; null when there is no such user. */
export async function findRegistration(ex: Executor, userId: string): Promise<RegistrationRow | null> {
  const r = await ex.execute<{ email: string; name: string; registered_at: Date | null }>(
    sql`select email::text as email, name, registered_at from app_user where id = ${userId}`,
  );
  const row = r.rows[0];
  return row ? { email: row.email, name: row.name, registeredAt: row.registered_at ? new Date(row.registered_at) : null } : null;
}

/**
 * Gives the user a name (SECURITY DEFINER register_user: the app role cannot write app_user). True on the first
 * registration (registered_at set), false for a later rename. Postgres 22023 for a bad name, 23503 for no such user.
 */
export async function registerUser(ex: Executor, userId: string, name: string): Promise<boolean> {
  const r = await ex.execute<{ first: boolean }>(sql`select register_user(${userId}::uuid, ${name}) as first`);
  return r.rows[0]?.first === true;
}

const MS_PER_SECOND = 1_000;

/** Sets last_seen_at unless it is newer than `minIntervalMs` (SECURITY DEFINER touch_user). True when it wrote. */
export async function touchUser(ex: Executor, userId: string, minIntervalMs: number): Promise<boolean> {
  const r = await ex.execute<{ touched: boolean }>(
    sql`select touch_user(${userId}::uuid, make_interval(secs => ${minIntervalMs / MS_PER_SECOND})) as touched`,
  );
  return r.rows[0]?.touched === true;
}

/** A person as list_users_for_admin returns them. */
export interface AdminUserRow {
  readonly email: string;
  readonly name: string;
  readonly registeredAt: Date | null;
  readonly lastSeenAt: Date | null;
  readonly createdAt: Date | null;
  readonly memberships: number;
}

const dateOrNull = (v: Date | string | null): Date | null => (v === null ? null : new Date(v));

/** Every user with their membership count, most recently seen first (SECURITY DEFINER list_users_for_admin). */
export async function listUsersForAdmin(ex: Executor): Promise<AdminUserRow[]> {
  const r = await ex.execute<{
    email: string;
    name: string;
    registered_at: Date | null;
    last_seen_at: Date | null;
    created_at: Date | null;
    memberships: number;
  }>(sql`select email, name, registered_at, last_seen_at, created_at, memberships from list_users_for_admin()`);
  return r.rows.map((x) => ({
    email: x.email,
    name: x.name,
    registeredAt: dateOrNull(x.registered_at),
    lastSeenAt: dateOrNull(x.last_seen_at),
    createdAt: dateOrNull(x.created_at),
    memberships: Number(x.memberships),
  }));
}
