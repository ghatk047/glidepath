import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { isUuid, iso } from './repos/rows';
import { tenant, tenant_invite, tenant_membership, tenant_membership_role } from './schema';
import { tenantScope, userScope } from './scope';
import type { Db } from './db';
import type { TenantTx, UserTx } from './tenant';

/**
 * Tenant lifecycle, creation and invitations (TEN-02). Records mirror the API contract field for field
 * (`Tenant`, `TenantStatusResponse`, `Invite`, `InviteAcceptResult` of `@glidepath/api-contract`; ids are plain
 * strings here, the server brands them). Every function runs on the transaction of a live `withTenant` or
 * `withUser` and RLS applies to every statement. The two steps that start outside any tenant go through the
 * SECURITY DEFINER functions of manual migration 0008: `create_tenant` (tenant + owner membership, settings
 * copied from the seeded tenant) and `accept_invite` (lookup by token hash, single use, expiring, only for the
 * invited address). The custodian, inviter and accepting user always come from the scope, never an argument.
 */

export type TenantLifecycle = 'brewing' | 'ready' | 'failed';
export type TenantStepState = 'pending' | 'running' | 'done' | 'failed';
export type InviteState = 'pending' | 'accepted' | 'expired';
type Role = (typeof tenant_membership_role.enumValues)[number];

const LIFECYCLES: readonly string[] = ['brewing', 'ready', 'failed'] satisfies TenantLifecycle[];
const STEP_STATES: readonly string[] = ['pending', 'running', 'done', 'failed'] satisfies TenantStepState[];
const ROLES: readonly string[] = tenant_membership_role.enumValues;

/** One step of tenant.generate (contract `TenantStep`). */
export interface TenantStepRecord {
  readonly key: string;
  readonly label: string;
  readonly state: TenantStepState;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
}

/** Why a brew failed (contract `TenantStatusError`). */
export interface TenantLifecycleError {
  readonly step: string | null;
  readonly message: string;
}

/** The current tenant's lifecycle and step progress (contract `TenantStatusResponse`, from tenant.lifecycle_detail). */
export interface TenantLifecycleRecord {
  /** The tenant's slug. */
  readonly tenant: string;
  readonly status: TenantLifecycle;
  readonly steps: TenantStepRecord[];
  /** Set while `status` is `failed` (when a reason was recorded), else null. */
  readonly error: TenantLifecycleError | null;
  readonly jobId: string | null;
  readonly startedAt: string | null;
  /** Last lifecycle write; the tenant's created_at when none was recorded (tenants that predate onboarding). */
  readonly updatedAt: string;
}

/** A tenant as `/api/tenants` lists it, with the caller's role (contract `Tenant`). */
export interface TenantSummaryRecord {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly currency: string;
  readonly baseYear: number;
  readonly targetYear: number;
  readonly fiscalCalendar: string;
  readonly ticker: string | null;
  readonly status: 'setup' | 'active' | 'archived';
  readonly modelVersionId: string;
  readonly role: Role;
  readonly lifecycle: TenantLifecycle;
  readonly clientType: string | null;
  readonly industry: string | null;
}

/** A tenant_invite row as tier 1 may see it: the token hash never leaves data-access (contract `Invite`). */
export interface InviteRecord {
  readonly id: string;
  readonly email: string;
  readonly role: Role;
  readonly state: InviteState;
  readonly invitedBy: string | null;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly acceptedAt: string | null;
}

/** What createInvite returns: the invite and its raw token, handed out this once (only its sha256 is stored). */
export interface CreatedInvite {
  readonly invite: InviteRecord;
  readonly token: string;
}

/** contract `InviteAcceptResult`. */
export interface InviteAcceptRecord {
  readonly membership: { readonly tenantId: string; readonly tenantSlug: string; readonly tenantName: string; readonly role: Role };
  /** True when the user already belonged to the tenant; the invite is consumed either way, the role kept. */
  readonly alreadyMember: boolean;
}

export interface NewTenant {
  /** 2-32 of a-z, 0-9 and -, not starting or ending with - (checked by create_tenant). */
  readonly slug: string;
  readonly name: string;
  /** Contract `ClientType` (the server validates the value; the database checks its form). */
  readonly clientType?: string | null;
  readonly industry?: string | null;
}

export interface NewInvite {
  readonly email: string;
  readonly role: Role;
  /** When the invite stops working; must be in the future. The caller's configuration decides the lifetime. */
  readonly expiresAt: Date;
}

/** A step of the plan, as `setTenantLifecycle({ steps })` declares it. */
export interface TenantStepPlan {
  readonly key: string;
  readonly label: string;
}

export interface TenantLifecycleUpdate {
  /**
   * New lifecycle. Turning `brewing` from another state starts a new brew: `startedAt` is set, the error is
   * cleared and every step goes back to `pending`. A tenant created brewing gets `startedAt` at its first write.
   * `ready` also moves the spec status `setup` to `active`.
   */
  readonly status?: TenantLifecycle;
  /** Replaces the step list with this plan, every step `pending`. */
  readonly steps?: readonly TenantStepPlan[];
  /**
   * One step's progress: `running` stamps startedAt, `done` / `failed` stamp finishedAt, `pending` clears both.
   * A key not in the list is appended (label = key unless given).
   */
  readonly step?: { readonly key: string; readonly state: TenantStepState; readonly label?: string };
  /** The failure reason, kept while the lifecycle is `failed` (cleared otherwise). */
  readonly error?: TenantLifecycleError | null;
  readonly jobId?: string | null;
  /**
   * What the brew took (NXT-06), kept in lifecycle_detail.run for the onboarding estimate (`generateRunActuals`); not
   * part of the status answer. A new brew clears it; `null` clears it too.
   */
  readonly run?: GenerateRunRecord | null;
  /** The clock (default: now). */
  readonly at?: Date;
}

/** One finished tenant.generate run, as `generate_run_actuals` (manual migration 0012) reads it. */
export interface GenerateRunRecord {
  /** AI_PROVIDER of the run, e.g. `claude-cli`. */
  readonly provider: string;
  /** `provider`: real model calls; `fixture`: a recorded draft (never counted as an actual). */
  readonly source: 'provider' | 'fixture';
  readonly model: string | null;
  readonly calls: number;
  /** Every token of every call (input, output, cache reads and writes). */
  readonly tokens: number;
  /** API-equivalent USD (on a Claude plan it is not billed). */
  readonly usd: number;
  /** From the brew's start to ready. */
  readonly durationMs: number;
  readonly finishedAt: string;
}

/** `generate_run_actuals`: the recent real brews of one provider, as percentiles; `runs` 0 when there are none. */
export interface GenerateRunActuals {
  readonly runs: number;
  readonly tokens: { readonly p25: number; readonly p50: number; readonly p75: number };
  readonly usd: { readonly p25: number; readonly p50: number; readonly p75: number };
  readonly durationMs: { readonly p25: number; readonly p50: number; readonly p75: number };
}

export type TenancyErrorReason =
  | 'invalid'
  | 'unknown_user'
  | 'slug_taken'
  | 'no_template'
  | 'invite_not_found'
  | 'invite_wrong_user'
  | 'invite_used'
  | 'invite_expired'
  | 'protected';

/** A refused tenant creation, invite or acceptance. `cause` is the Postgres error when the database refused it. */
export class TenancyError extends Error {
  readonly code = 'TENANCY';
  constructor(
    readonly reason: TenancyErrorReason,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(`data-access: ${message}`, options);
    this.name = 'TenancyError';
  }
}

// ---------------------------------------------------------------------------------------------------- helpers

const ONE_LINE = /^[^\r\n]+$/;
const EMAIL = /^[^@\s]+@[^@\s]+$/;
const invalid = (message: string): TenancyError => new TenancyError('invalid', message);

/** sha256 hex of an invite token: what tenant_invite.token_hash holds. */
const tokenHash = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');

const oneLine = (v: unknown, what: string): string => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s || !ONE_LINE.test(s)) throw invalid(`${what} must be one non-empty line`);
  return s;
};

interface PgError {
  code: string;
  message: string;
  detail?: string;
}

/** The node-postgres error under drizzle's wrapper (DrizzleQueryError keeps it as `cause`). */
function pgErrorOf(e: unknown): PgError | null {
  let x: unknown = e;
  for (let i = 0; i < 5 && x && typeof x === 'object'; i++) {
    const code = (x as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return x as PgError;
    x = (x as { cause?: unknown }).cause;
  }
  return null;
}

const CREATE_REASONS: Record<string, [TenancyErrorReason, string]> = {
  '22023': ['invalid', 'the slug, name, client type or industry is not valid'],
  '23503': ['unknown_user', 'the custodian is not a user'],
  '23505': ['slug_taken', 'the slug is taken'],
  '55000': ['no_template', 'no ready tenant to copy the settings of a new tenant from'],
};
const ACCEPT_REASONS: Record<string, [TenancyErrorReason, string]> = {
  '22023': ['invite_not_found', 'no such invite'],
  '23503': ['unknown_user', 'the accepting user is not a user'],
  P0002: ['invite_not_found', 'no such invite'],
  '42501': ['invite_wrong_user', 'the invite is for another address'],
};

/** Runs a call of a definer function; the errors that function raises itself become TenancyErrors. */
async function definer<T>(fn: 'create_tenant' | 'accept_invite', run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    const pg = pgErrorOf(e);
    if (!pg || typeof pg.message !== 'string' || !pg.message.startsWith(`${fn}:`)) throw e;
    let hit = (fn === 'create_tenant' ? CREATE_REASONS : ACCEPT_REASONS)[pg.code];
    if (fn === 'accept_invite' && pg.code === '55000') {
      hit = pg.detail === 'expired' ? ['invite_expired', 'the invite has expired'] : ['invite_used', 'the invite was already used'];
    }
    if (!hit) throw e;
    throw new TenancyError(hit[0], hit[1], { cause: pg });
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isoOrNull = (v: unknown): string | null => {
  if (typeof v !== 'string' && !(v instanceof Date)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

function parseStep(v: unknown): TenantStepRecord[] {
  if (!isObject(v) || typeof v.key !== 'string' || v.key === '' || typeof v.state !== 'string' || !STEP_STATES.includes(v.state)) return [];
  const label = typeof v.label === 'string' && ONE_LINE.test(v.label.trim()) ? v.label.trim() : v.key;
  return [{ key: v.key, label, state: v.state as TenantStepState, startedAt: isoOrNull(v.startedAt), finishedAt: isoOrNull(v.finishedAt) }];
}

function parseError(v: unknown): TenantLifecycleError | null {
  if (!isObject(v) || typeof v.message !== 'string' || !ONE_LINE.test(v.message.trim())) return null;
  return { step: typeof v.step === 'string' && v.step !== '' ? v.step : null, message: v.message.trim() };
}

interface LifecycleRow {
  slug: string;
  lifecycle: string;
  lifecycle_detail: unknown;
  created_at: Date;
}

/** tenant.lifecycle_detail as the contract shows it; a missing or malformed field reads as its empty value. */
function lifecycleRecord(r: LifecycleRow): TenantLifecycleRecord {
  const d = isObject(r.lifecycle_detail) ? r.lifecycle_detail : {};
  const status = r.lifecycle as TenantLifecycle;
  return {
    tenant: r.slug,
    status,
    steps: Array.isArray(d.steps) ? d.steps.flatMap(parseStep) : [],
    error: status === 'failed' ? parseError(d.error) : null,
    jobId: typeof d.jobId === 'string' && d.jobId !== '' ? d.jobId : null,
    startedAt: isoOrNull(d.startedAt),
    updatedAt: isoOrNull(d.updatedAt) ?? iso(r.created_at),
  };
}

const lifecycleColumns = {
  slug: tenant.slug,
  lifecycle: tenant.lifecycle,
  lifecycle_detail: tenant.lifecycle_detail,
  created_at: tenant.created_at,
  status: tenant.status,
};

const inviteColumns = {
  id: tenant_invite.id,
  email: tenant_invite.email,
  role: tenant_invite.role,
  invited_by: tenant_invite.invited_by,
  created_at: tenant_invite.created_at,
  expires_at: tenant_invite.expires_at,
  accepted_at: tenant_invite.accepted_at,
  // the database clock decides, as accept_invite does
  expired: sql<boolean>`${tenant_invite.expires_at} <= now()`,
};

type InviteRow = {
  id: string;
  email: string;
  role: Role;
  invited_by: string | null;
  created_at: Date;
  expires_at: Date;
  accepted_at: Date | null;
  expired: boolean;
};

const inviteRecord = (r: InviteRow): InviteRecord => ({
  id: r.id,
  email: r.email,
  role: r.role,
  state: r.accepted_at !== null ? 'accepted' : r.expired ? 'expired' : 'pending',
  invitedBy: r.invited_by,
  createdAt: iso(r.created_at),
  expiresAt: iso(r.expires_at),
  acceptedAt: r.accepted_at === null ? null : iso(r.accepted_at),
});

// ---------------------------------------------------------------------------------------------------- tenants

/**
 * Creates a tenant for the user of `withUser` (its custodian and owner) through `create_tenant`: lifecycle
 * `brewing`, spec status `setup`, currency, years, fiscal calendar and model version copied from the seeded
 * tenant, no ticker. Returns it as `/api/tenants` lists it (role `owner`). TenancyError `slug_taken`,
 * `invalid`, `unknown_user` or `no_template` when refused (the transaction is then aborted).
 */
export async function createTenant(tx: UserTx, input: NewTenant): Promise<TenantSummaryRecord> {
  const { userId } = userScope(tx, 'createTenant');
  if (!isUuid(userId)) throw new TenancyError('unknown_user', 'the custodian is not a user');
  if (typeof input?.slug !== 'string' || typeof input.name !== 'string') throw invalid('slug and name must be strings');
  const clientType = input.clientType ?? null;
  const industry = input.industry ?? null;
  if ((clientType !== null && typeof clientType !== 'string') || (industry !== null && typeof industry !== 'string')) {
    throw invalid('client type and industry must be strings or null');
  }
  const created = await definer('create_tenant', () =>
    tx.execute<{ id: string }>(
      sql`select create_tenant(${input.slug}::text, ${input.name}::text, ${clientType}::text, ${industry}::text, ${userId}::uuid) as id`,
    ),
  );
  const id = created.rows[0]?.id;
  if (!id) throw new Error('data-access: create_tenant returned no id');
  // no tenant is set in withUser: own_tenants / own_memberships show the new tenant to its owner
  const [r] = await tx
    .select({ t: tenant, role: tenant_membership.role })
    .from(tenant_membership)
    .innerJoin(tenant, eq(tenant.id, tenant_membership.tenant_id))
    .where(and(eq(tenant_membership.tenant_id, id), eq(tenant_membership.user_id, userId)));
  if (!r) throw new Error('data-access: the new tenant is not visible to its owner');
  const t = r.t;
  return {
    id: t.id,
    slug: t.slug,
    name: t.name,
    currency: t.currency,
    baseYear: t.base_year,
    targetYear: t.target_year,
    fiscalCalendar: t.fiscal_calendar,
    ticker: t.ticker,
    status: t.status,
    modelVersionId: t.model_version_id,
    role: r.role,
    lifecycle: t.lifecycle as TenantLifecycle,
    clientType: t.client_type,
    industry: t.industry,
  };
}

/**
 * How many tenants the user of `withUser` created, in any lifecycle (a brewing or failed one burned a brew too),
 * through `count_tenants_created_by` (manual migration 0020: the one cross-tenant read, which also takes a
 * transaction-scoped advisory lock per user). Call it in the same transaction as `createTenant` so that two parallel
 * creations by one user are serialised and the second sees the first.
 */
export async function countTenantsCreatedBy(tx: UserTx): Promise<number> {
  const { userId } = userScope(tx, 'countTenantsCreatedBy');
  if (!isUuid(userId)) return 0;
  const r = await tx.execute<{ n: number }>(sql`select count_tenants_created_by(${userId}::uuid) as n`);
  return Number(r.rows[0]?.n ?? 0);
}

/** A tenant's lifecycle, client type and industry as `/api/tenants` and the tenant guard need them (not on `TenantRow`). */
export interface TenantLifecycleInfo {
  readonly lifecycle: TenantLifecycle;
  readonly clientType: string | null;
  readonly industry: string | null;
}

/**
 * Lifecycle, client type and industry of the tenants the user of `withUser` belongs to, by tenant id (or just the one
 * with `slug`). Runs before a tenant is chosen, like `listMyMemberships` (RLS own_memberships, own_tenants).
 */
export async function listMyTenantLifecycles(tx: UserTx, slug?: string): Promise<Map<string, TenantLifecycleInfo>> {
  const { userId } = userScope(tx, 'listMyTenantLifecycles');
  const out = new Map<string, TenantLifecycleInfo>();
  if (!isUuid(userId)) return out;
  const rows = await tx
    .select({ id: tenant.id, lifecycle: tenant.lifecycle, clientType: tenant.client_type, industry: tenant.industry })
    .from(tenant_membership)
    .innerJoin(tenant, eq(tenant.id, tenant_membership.tenant_id))
    .where(and(eq(tenant_membership.user_id, userId), slug === undefined ? undefined : eq(tenant.slug, slug)));
  for (const r of rows) out.set(r.id, { lifecycle: r.lifecycle as TenantLifecycle, clientType: r.clientType, industry: r.industry });
  return out;
}

/**
 * The current tenant's lifecycle and step progress, or null (no such tenant visible). `forUpdate` locks the tenant row
 * until the transaction ends (TEN-04: a bundle import and the generate job each decide on the lifecycle they read under
 * this lock, so one of them fills a brewing tenant and the other sees it ready). The lock is FOR NO KEY UPDATE: it
 * serializes those decisions (and waits for setTenantLifecycle's and the generate apply's FOR UPDATE) without blocking
 * the inserts of other transactions whose foreign keys reference the tenant (they take KEY SHARE).
 */
export async function getTenantLifecycle(tx: TenantTx, options: { readonly forUpdate?: boolean } = {}): Promise<TenantLifecycleRecord | null> {
  const { tenantId } = tenantScope(tx, 'getTenantLifecycle');
  const query = tx.select(lifecycleColumns).from(tenant).where(eq(tenant.id, tenantId));
  const [r] = options.forUpdate === true ? await query.for('no key update') : await query;
  return r ? lifecycleRecord(r) : null;
}

function stamped(s: TenantStepRecord, state: TenantStepState, at: string): TenantStepRecord {
  switch (state) {
    case 'pending':
      return { ...s, state, startedAt: null, finishedAt: null };
    case 'running':
      return { ...s, state, startedAt: s.state === 'running' && s.startedAt ? s.startedAt : at, finishedAt: null };
    default:
      return { ...s, state, startedAt: s.startedAt ?? at, finishedAt: at };
  }
}

const finite = (v: unknown, what: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw invalid(`the run's ${what} must be a number >= 0`);
  return v;
};

function runRecord(r: GenerateRunRecord): GenerateRunRecord {
  if (!isObject(r)) throw invalid('not a run record');
  if (typeof r.provider !== 'string' || !/^[a-z][a-z-]{0,31}$/.test(r.provider)) throw invalid('not a provider');
  if (r.source !== 'provider' && r.source !== 'fixture') throw invalid('not a run source');
  const at = new Date(r.finishedAt);
  if (Number.isNaN(at.getTime())) throw invalid('not a time');
  return {
    provider: r.provider,
    source: r.source,
    model: typeof r.model === 'string' && ONE_LINE.test(r.model) ? r.model : null,
    calls: finite(r.calls, 'calls'),
    tokens: finite(r.tokens, 'tokens'),
    usd: finite(r.usd, 'usd'),
    durationMs: finite(r.durationMs, 'duration'),
    finishedAt: at.toISOString(),
  };
}

/**
 * The p_limit most recent real brews of `provider` across every tenant, as percentiles (SECURITY DEFINER
 * `generate_run_actuals`, manual migration 0012: aggregates only, no tenant leaves it). Outside any tenant scope.
 */
export async function generateRunActuals(db: Db, provider: string, limit: number): Promise<GenerateRunActuals> {
  const res = await db.execute<Record<string, number | null>>(sql`select * from generate_run_actuals(${provider}, ${limit}::integer)`);
  const r = res.rows[0] ?? {};
  const n = (k: string): number => Number(r[k] ?? 0) || 0;
  return {
    runs: n('runs'),
    tokens: { p25: n('tokens_p25'), p50: n('tokens_p50'), p75: n('tokens_p75') },
    usd: { p25: n('usd_p25'), p50: n('usd_p50'), p75: n('usd_p75') },
    durationMs: { p25: n('duration_ms_p25'), p50: n('duration_ms_p50'), p75: n('duration_ms_p75') },
  };
}

/**
 * Records lifecycle and step progress of the current tenant (the tenant.generate job writes it as it goes):
 * see TenantLifecycleUpdate. The row is locked for the read-modify-write. Returns the new state, or null
 * when no tenant is visible (nothing written).
 */
export async function setTenantLifecycle(tx: TenantTx, update: TenantLifecycleUpdate): Promise<TenantLifecycleRecord | null> {
  const { tenantId } = tenantScope(tx, 'setTenantLifecycle');
  const u = update ?? {};
  if (u.status !== undefined && !LIFECYCLES.includes(u.status)) throw invalid('not a tenant lifecycle');
  const plan = u.steps?.map((s) => ({ key: oneLine(s?.key, 'a step key'), label: oneLine(s?.label, 'a step label') }));
  if (plan && new Set(plan.map((s) => s.key)).size !== plan.length) throw invalid('step keys must be unique');
  const step = u.step === undefined ? undefined : {
    key: oneLine(u.step?.key, 'a step key'),
    state: u.step.state,
    label: u.step.label === undefined ? undefined : oneLine(u.step.label, 'a step label'),
  };
  if (step && !STEP_STATES.includes(step.state)) throw invalid('not a step state');
  const error = u.error === undefined || u.error === null ? u.error : {
    step: u.error.step === null || u.error.step === undefined ? null : oneLine(u.error.step, 'the failed step'),
    message: oneLine(u.error.message, 'the failure message'),
  };
  if (u.jobId !== undefined && u.jobId !== null && (typeof u.jobId !== 'string' || u.jobId === '')) throw invalid('not a job id');
  const run = u.run === undefined || u.run === null ? u.run : runRecord(u.run);
  const atDate = u.at ?? new Date();
  if (!(atDate instanceof Date) || Number.isNaN(atDate.getTime())) throw invalid('not a time');
  const at = atDate.toISOString();

  const [row] = await tx.select(lifecycleColumns).from(tenant).where(eq(tenant.id, tenantId)).for('update');
  if (!row) return null;
  const cur = lifecycleRecord(row);
  const raw = isObject(row.lifecycle_detail) ? row.lifecycle_detail : {};
  const lifecycle = u.status ?? cur.status;
  const newBrew = u.status === 'brewing' && cur.status !== 'brewing';

  let steps: TenantStepRecord[] = plan
    ? plan.map((s) => ({ ...s, state: 'pending', startedAt: null, finishedAt: null }))
    : newBrew
      ? cur.steps.map((s) => stamped(s, 'pending', at))
      : cur.steps;
  if (step) {
    const found = steps.some((s) => s.key === step.key);
    if (!found) steps = [...steps, { key: step.key, label: step.label ?? step.key, state: 'pending', startedAt: null, finishedAt: null }];
    steps = steps.map((s) => (s.key === step.key ? stamped(step.label ? { ...s, label: step.label } : s, step.state, at) : s));
  }
  const keptError = error !== undefined ? error : newBrew ? null : parseError(raw.error);
  const detail = {
    steps,
    error: lifecycle === 'failed' ? keptError : null,
    jobId: u.jobId !== undefined ? u.jobId : cur.jobId,
    // a new brew restarts the clock; the first brew (create_tenant inserts `brewing`) starts it at its first write
    startedAt: newBrew ? at : (cur.startedAt ?? (lifecycle === 'brewing' ? at : null)),
    updatedAt: at,
    ...(run === null || (run === undefined && (newBrew || !isObject(raw.run))) ? {} : { run: run ?? raw.run }),
  };
  const [saved] = await tx
    .update(tenant)
    .set({
      lifecycle,
      lifecycle_detail: detail,
      // the spec status follows the first time the model data is ready
      status: lifecycle === 'ready' && row.status === 'setup' ? 'active' : row.status,
    })
    .where(eq(tenant.id, tenantId))
    .returning(lifecycleColumns);
  return saved ? lifecycleRecord(saved) : null;
}

// ---------------------------------------------------------------------------------------------------- invites

/**
 * Invites `email` to the current tenant with `role`, invited by the user of `withTenant`. The token is 32
 * random bytes (base64url) and is returned once; the row keeps only its sha256. Who may invite is the route's
 * guard.
 */
export async function createInvite(tx: TenantTx, input: NewInvite): Promise<CreatedInvite> {
  const { tenantId, userId } = tenantScope(tx, 'createInvite');
  const email = typeof input?.email === 'string' ? input.email.trim() : '';
  if (!EMAIL.test(email) || email.length > 254) throw invalid('not an e-mail address');
  if (!ROLES.includes(input.role)) throw invalid('not a membership role');
  if (!(input.expiresAt instanceof Date) || Number.isNaN(input.expiresAt.getTime()) || input.expiresAt.getTime() <= Date.now()) {
    throw invalid('expiresAt must be a time in the future');
  }
  const token = randomBytes(32).toString('base64url');
  const [row] = await tx
    .insert(tenant_invite)
    .values({
      tenant_id: tenantId,
      email,
      role: input.role,
      token_hash: tokenHash(token),
      invited_by: isUuid(userId) ? userId : null,
      expires_at: input.expiresAt,
    })
    .returning(inviteColumns);
  if (!row) throw new Error('data-access: tenant_invite insert returned no row');
  return { invite: inviteRecord(row), token };
}

/** The current tenant's invites, newest first, with their state (pending, accepted, expired). */
export async function listInvites(tx: TenantTx): Promise<InviteRecord[]> {
  const { tenantId } = tenantScope(tx, 'listInvites');
  const rows = await tx
    .select(inviteColumns)
    .from(tenant_invite)
    .where(eq(tenant_invite.tenant_id, tenantId))
    .orderBy(desc(tenant_invite.created_at), desc(tenant_invite.id));
  return rows.map(inviteRecord);
}

/**
 * The user of `withUser` accepts the invite of `token` through `accept_invite`: single use, before it expires,
 * only when signed in with the invited address. Joins the tenant with the invite's role, or keeps the role
 * already held (`alreadyMember`). TenancyError `invite_not_found`, `invite_wrong_user`, `invite_used`,
 * `invite_expired` or `unknown_user` when refused (the transaction is then aborted).
 */
export async function acceptInvite(tx: UserTx, token: string): Promise<InviteAcceptRecord> {
  const { userId } = userScope(tx, 'acceptInvite');
  if (!isUuid(userId)) throw new TenancyError('unknown_user', 'the accepting user is not a user');
  if (typeof token !== 'string' || token === '') throw new TenancyError('invite_not_found', 'no such invite');
  const accepted = await definer('accept_invite', () =>
    tx.execute<{ tenant_id: string; already_member: boolean }>(
      sql`select tenant_id, already_member from accept_invite(${tokenHash(token)}::text, ${userId}::uuid)`,
    ),
  );
  const a = accepted.rows[0];
  if (!a) throw new Error('data-access: accept_invite returned no row');
  // no tenant is set in withUser: own_tenants / own_memberships show the tenant just joined
  const [m] = await tx
    .select({ tenantId: tenant.id, tenantSlug: tenant.slug, tenantName: tenant.name, role: tenant_membership.role })
    .from(tenant_membership)
    .innerJoin(tenant, eq(tenant.id, tenant_membership.tenant_id))
    .where(and(eq(tenant_membership.tenant_id, a.tenant_id), eq(tenant_membership.user_id, userId)));
  if (!m) throw new Error('data-access: the joined tenant is not visible to its new member');
  return { membership: m, alreadyMember: a.already_member };
}

// ---------------------------------------------------------------------------------------------------- deletion

/** What the delete confirmation names: the company and the address of the person who created it (null: no record). */
export async function getTenantCreator(tx: TenantTx): Promise<{ name: string; createdByEmail: string | null } | null> {
  const { tenantId } = tenantScope(tx, 'getTenantCreator');
  const r = await tx.execute<{ name: string; email: string | null }>(
    sql`select t.name, u.email::text as email from tenant t left join app_user u on u.id = t.created_by where t.id = ${tenantId}::uuid`,
  );
  const row = r.rows[0];
  return row ? { name: row.name, createdByEmail: row.email } : null;
}

/**
 * Removes the current tenant and every row of it through `delete_tenant` (manual migration 0022), in this transaction.
 * The database refuses a protected company (TenancyError `protected`) and a caller who is not a member.
 */
export async function deleteTenant(tx: TenantTx): Promise<void> {
  const { tenantId, userId } = tenantScope(tx, 'deleteTenant');
  try {
    await tx.execute(sql`select delete_tenant(${tenantId}::uuid, ${userId}::uuid)`);
  } catch (e) {
    const pg = pgErrorOf(e);
    if (pg?.code === '42501') throw new TenancyError('protected', 'this company is protected and cannot be deleted', { cause: pg });
    if (pg?.code === 'P0002') throw new TenancyError('unknown_user', 'no such tenant, or you are not a member of it', { cause: pg });
    throw e;
  }
}
