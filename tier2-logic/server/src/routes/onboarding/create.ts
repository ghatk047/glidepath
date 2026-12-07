import { randomUUID } from 'node:crypto';
import { generateStepPlan } from '@glidepath/ai';
import { IndustryDetectRequest, OnboardingRequest, OnboardingResult } from '@glidepath/api-contract';
import type { TenantId } from '@glidepath/api-contract';
import { PostgresObjectStore, TenancyError, countTenantsCreatedBy, createInvite, createTenant, getTenantLifecycle, setTenantLifecycle, withUser } from '@glidepath/data-access';
import type { CreatedInvite, TenantSummaryRecord } from '@glidepath/data-access';
import type { Hono } from 'hono';
import { provisionAccessUser } from '../../auth/store';
import type { InviteMail } from '../../auth/mailer';
import { DEFAULT_GENERATE_ETA_MIN, DEFAULT_ONBOARDING_CREATE_MAX, DEFAULT_ONBOARDING_CREATE_WINDOW_MIN } from '../../app/config';
import { ApiError, problemResponse } from '../../app/problem';
import type { AppEnv } from '../../app/tenant';
import { GENERATE_REQUEST_KEY, MS_PER_DAY, MS_PER_MIN, currentUser, dedupeEmails, mailNotConfigured, requireUser, tenancyProblem, tenantLimitProblem } from './context';
import type { OnboardingRoutesDeps } from './context';
import { detectFromKeywords } from './detect';
import { DEFAULT_INVITE_ROLE, inviteLink } from './invites';
import { DETECT_SIGNED_OUT_MAX, DETECT_SIGNED_OUT_WINDOW_MS, clientAddress, createRateLimiter } from './rate-limit';
import { SLUG_MAX, slugBase, slugCandidates } from './slug';
import { brewEtaMinutes } from './estimate';
import { statusOf } from './status';
import { checkUploads, maxRequestBytes } from './uploads';
import { DEFAULT_IMPORT_MAX_BYTES } from '../excel/limits';

/** Attempts at a free slug for a derived one before giving up (the numbered ones, then random suffixes). */
const MAX_SLUG_ATTEMPTS = 40;
const RANDOM_SUFFIX_LENGTH = 6;

const BREW_NOT_STARTED = 'The job queue did not take the setup. Retry it from the status page.';

/**
 * `POST /api/onboarding` and `POST /api/onboarding/detect`. Detect needs a session, except with open sign-up
 * (`openSignup`): a signed-out visitor from the landing page then gets the keyword table's answer only (no model
 * call without a session), at most `detectLimit` per address and window (429 with Retry-After beyond). Creating a
 * tenant is limited per user (`createLimit`, TEN-04): every valid request counts, a refused one (slug taken) too, so
 * neither unbounded tenants (each an LLM brew) nor unbounded probing of tenant addresses.
 */
export function registerCreateRoutes(app: Hono<AppEnv>, deps: OnboardingRoutesDeps): void {
  const now = deps.now ?? (() => new Date());
  const etaMin = (): Promise<number> => brewEtaMinutes(deps, DEFAULT_GENERATE_ETA_MIN);
  const randomSuffix = deps.randomSuffix ?? (() => randomUUID().replace(/-/g, '').slice(0, RANDOM_SUFFIX_LENGTH));

  // Signed-out detect (open sign-up): the keyword table only, never a model call, rate-limited per address.
  const limiter = createRateLimiter({
    max: deps.detectLimit?.max ?? DETECT_SIGNED_OUT_MAX,
    windowMs: deps.detectLimit?.windowMs ?? DETECT_SIGNED_OUT_WINDOW_MS,
    now: () => now().getTime(),
  });

  app.post('/api/onboarding/detect', async (c) => {
    const userId = await deps.authenticate(c);
    if (userId === null && deps.openSignup !== true) throw ApiError.unauthenticated();
    if (userId === null) {
      const wait = limiter.take(clientAddress(c));
      if (wait > 0) {
        return problemResponse(
          { status: 429, title: 'Too many requests', detail: 'Too many lookups from this address. Wait a minute, or type the industry yourself.' },
          c.req.path,
          { 'retry-after': String(wait) },
        );
      }
    }
    const body = IndustryDetectRequest.parse(await c.req.json());
    c.header('cache-control', 'private, no-store');
    if (userId !== null) return c.json(await deps.detector.detect(body));
    return c.json(deps.detector.detectKeywords?.(body) ?? detectFromKeywords(null, body));
  });

  // Tenant creation (TEN-04): per user, in-process.
  const creates = createRateLimiter({
    max: deps.createLimit?.max ?? DEFAULT_ONBOARDING_CREATE_MAX,
    windowMs: deps.createLimit?.windowMs ?? DEFAULT_ONBOARDING_CREATE_WINDOW_MIN * MS_PER_MIN,
    now: () => now().getTime(),
  });

  app.post('/api/onboarding', async (c) => {
    const userId = await requireUser(deps, c);
    // UAT-03: a body larger than the largest allowed upload set is refused before it is read
    const uploadCap = deps.uploads ?? { maxBytes: DEFAULT_IMPORT_MAX_BYTES };
    const declared = Number(c.req.header('content-length') ?? '');
    if (Number.isFinite(declared) && declared > maxRequestBytes(uploadCap.maxBytes)) {
      throw new ApiError({
        status: 413,
        title: 'Payload too large',
        detail: `The files are larger than the ${uploadCap.maxBytes} byte limit per file. Upload smaller files or fewer of them.`,
      });
    }
    const body = OnboardingRequest.parse(await c.req.json());
    // every uploaded file is checked before anything is created or counted (a refusal names the file)
    const uploads = checkUploads(body.uploads, uploadCap);
    const wait = creates.take(userId);
    if (wait > 0) {
      return problemResponse(
        { status: 429, title: 'Too many requests', detail: 'You have set up too many tenants for now. Try again later, or ask an administrator.' },
        c.req.path,
        { 'retry-after': String(wait) },
      );
    }
    const log = c.get('log');
    const me = await currentUser(deps.db, userId);
    // The custodian is the owner already: inviting oneself would only send a mail to a person who is in.
    const emails = dedupeEmails(body.invites, me.email);
    const mailer = deps.mailer;
    // Each login may create `maxPerUser` companies in all; the platform administrators are exempt. The count runs in the
    // creating transaction (below), so parallel requests of one user are serialised by count_tenants_created_by's lock.
    const limit = deps.tenantLimit;
    const capped = limit !== undefined && !limit.exemptEmails.includes(me.email.trim().toLowerCase());
    if (emails.length > 0 && !mailer) throw mailNotConfigured();
    // refused early, before invited addresses become users; the creating transaction below counts again under the lock
    if (capped && (await withUser(deps.db, userId, (tx) => countTenantsCreatedBy(tx))) >= limit.maxPerUser) {
      throw tenantLimitProblem(limit.maxPerUser, limit.contactEmail);
    }
    const at = now();

    // Invited addresses become users, so a magic link can sign them in to accept (before anything is created).
    for (const email of emails) await provisionAccessUser(deps.db, email);

    // 1. The tenant, brewing, with the user as owner. A taken derived slug is made unique; a wanted one that is taken is a 409.
    let tenant: TenantSummaryRecord | undefined;
    let attempts = 0;
    for (const slug of body.slug !== undefined ? [body.slug as string] : slugCandidates(slugBase(body.companyName), randomSuffix)) {
      try {
        tenant = await withUser(deps.db, userId, async (tx) => {
          if (capped && (await countTenantsCreatedBy(tx)) >= limit.maxPerUser) throw tenantLimitProblem(limit.maxPerUser, limit.contactEmail);
          return createTenant(tx, { slug, name: body.companyName, clientType: body.clientType, industry: body.industry });
        });
        break;
      } catch (err) {
        if (err instanceof TenancyError && err.reason === 'slug_taken' && body.slug === undefined && ++attempts < MAX_SLUG_ATTEMPTS) continue;
        throw err instanceof ApiError ? err : tenancyProblem(err);
      }
    }
    if (!tenant) throw new ApiError({ status: 409, title: 'Conflict', detail: `No free tenant address of at most ${SLUG_MAX} characters was found for this name. Pick one yourself.` });
    const tenantId = tenant.id;
    const jobId = randomUUID();

    // 2. The step plan (so the status shows the steps at once) and one invite per address, in one transaction.
    const expiresAt = new Date(at.getTime() + deps.inviteTtlDays * MS_PER_DAY);
    const invites: CreatedInvite[] = await deps.withTenant(tenantId as TenantId, userId, async (tx) => {
      await setTenantLifecycle(tx, { steps: generateStepPlan(), jobId, at });
      const made: CreatedInvite[] = [];
      for (const email of emails) made.push(await createInvite(tx, { email, role: DEFAULT_INVITE_ROLE, expiresAt }));
      return made;
    });

    // 3. The request the brew drafts for, kept where the worker re-reads it (a retry needs no payload), then the job.
    //    The uploaded files are kept with the tenant (`imports/onboarding/…`); the request names them for the brew,
    //    which reads and summarises them (no workbook is parsed on the request path).
    const request = {
      companyName: body.companyName,
      clientType: body.clientType,
      industry: body.industry,
      answers: body.answers,
      uploads: uploads.map((u) => u.ref),
    };
    let brewError: string | null = null;
    try {
      const store = new PostgresObjectStore(deps.db, tenantId, userId);
      for (const u of uploads) await store.put('imports', u.ref.key, u.bytes, { contentType: u.contentType });
      await store.put('ai', GENERATE_REQUEST_KEY, new TextEncoder().encode(JSON.stringify(request, null, 2)), {
        contentType: 'application/json',
      });
      const queued = await deps.jobs.startGenerate({ tenantId, userId }, { jobId, request });
      if (queued === null) brewError = BREW_NOT_STARTED;
    } catch (err) {
      log.error('tenant.generate was not started', { err, tenant: tenant.slug });
      brewError = BREW_NOT_STARTED;
    }
    // The tenant exists either way. When no job was queued it is `failed` at once, so its owner can retry without waiting.
    if (brewError !== null) {
      const message = brewError;
      await deps.withTenant(tenantId as TenantId, userId, (tx) => setTenantLifecycle(tx, { status: 'failed', error: { step: null, message }, at: now() }));
    }

    // 4. The invite mails, after the invites are committed. A mail that fails is logged; the invite stays pending.
    if (mailer) {
      const origin = deps.publicOrigin ?? new URL(c.req.url).origin;
      for (const [i, made] of invites.entries()) {
        const mail: InviteMail = {
          to: emails[i] as string,
          tenantName: body.companyName,
          inviterName: me.name,
          link: inviteLink(origin, made.token),
          ttlDays: deps.inviteTtlDays,
        };
        try {
          await mailer.sendInvite(mail);
        } catch (err) {
          log.warn('invite mail failed', { err, tenant: tenant.slug });
        }
      }
    }

    const status = await deps.withTenant(tenantId as TenantId, userId, (tx) => getTenantLifecycle(tx));
    if (!status) throw new Error('the new tenant is not visible to its owner');
    const result = OnboardingResult.parse({
      tenant: { ...tenant, lifecycle: status.status },
      status: statusOf(status, await etaMin()),
      invites: invites.map((i) => i.invite),
    });
    c.header('cache-control', 'private, no-store');
    return c.json(result, 201);
  });
}
