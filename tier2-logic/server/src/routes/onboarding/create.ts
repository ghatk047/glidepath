import { randomUUID } from 'node:crypto';
import { generateStepPlan } from '@glidepath/ai';
import { IndustryDetectRequest, OnboardingRequest, OnboardingResult } from '@glidepath/api-contract';
import type { TenantId } from '@glidepath/api-contract';
import { PostgresObjectStore, TenancyError, createInvite, createTenant, getTenantLifecycle, setTenantLifecycle, withUser } from '@glidepath/data-access';
import type { CreatedInvite, TenantSummaryRecord } from '@glidepath/data-access';
import type { Hono } from 'hono';
import { provisionAccessUser } from '../../auth/store';
import type { InviteMail } from '../../auth/mailer';
import { ApiError } from '../../app/problem';
import type { AppEnv } from '../../app/tenant';
import { GENERATE_REQUEST_KEY, MS_PER_DAY, currentUser, dedupeEmails, mailNotConfigured, requireUser, tenancyProblem } from './context';
import type { OnboardingRoutesDeps } from './context';
import { DEFAULT_INVITE_ROLE, inviteLink } from './invites';
import { SLUG_MAX, slugBase, slugCandidates } from './slug';

/** Attempts at a free slug for a derived one before giving up (the numbered ones, then random suffixes). */
const MAX_SLUG_ATTEMPTS = 40;
const RANDOM_SUFFIX_LENGTH = 6;

const BREW_NOT_STARTED = 'The job queue did not take the setup. Retry it from the status page.';

/** `POST /api/onboarding` and `POST /api/onboarding/detect`. */
export function registerCreateRoutes(app: Hono<AppEnv>, deps: OnboardingRoutesDeps): void {
  const now = deps.now ?? (() => new Date());
  const randomSuffix = deps.randomSuffix ?? (() => randomUUID().replace(/-/g, '').slice(0, RANDOM_SUFFIX_LENGTH));

  app.post('/api/onboarding/detect', async (c) => {
    await requireUser(deps, c);
    const body = IndustryDetectRequest.parse(await c.req.json());
    c.header('cache-control', 'private, no-store');
    return c.json(await deps.detector.detect(body));
  });

  app.post('/api/onboarding', async (c) => {
    const userId = await requireUser(deps, c);
    const body = OnboardingRequest.parse(await c.req.json());
    const log = c.get('log');
    const me = await currentUser(deps.db, userId);
    // The custodian is the owner already: inviting oneself would only send a mail to a person who is in.
    const emails = dedupeEmails(body.invites, me.email);
    const mailer = deps.mailer;
    if (emails.length > 0 && !mailer) throw mailNotConfigured();
    const at = now();

    // Invited addresses become users, so a magic link can sign them in to accept (before anything is created).
    for (const email of emails) await provisionAccessUser(deps.db, email);

    // 1. The tenant, brewing, with the user as owner. A taken derived slug is made unique; a wanted one that is taken is a 409.
    let tenant: TenantSummaryRecord | undefined;
    let attempts = 0;
    for (const slug of body.slug !== undefined ? [body.slug as string] : slugCandidates(slugBase(body.companyName), randomSuffix)) {
      try {
        tenant = await withUser(deps.db, userId, (tx) =>
          createTenant(tx, { slug, name: body.companyName, clientType: body.clientType, industry: body.industry }),
        );
        break;
      } catch (err) {
        if (err instanceof TenancyError && err.reason === 'slug_taken' && body.slug === undefined && ++attempts < MAX_SLUG_ATTEMPTS) continue;
        throw tenancyProblem(err);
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
    const request = { companyName: body.companyName, clientType: body.clientType, industry: body.industry, answers: body.answers };
    let brewError: string | null = null;
    try {
      await new PostgresObjectStore(deps.db, tenantId, userId).put('ai', GENERATE_REQUEST_KEY, new TextEncoder().encode(JSON.stringify(request, null, 2)), {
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
      status,
      invites: invites.map((i) => i.invite),
    });
    c.header('cache-control', 'private, no-store');
    return c.json(result, 201);
  });
}
