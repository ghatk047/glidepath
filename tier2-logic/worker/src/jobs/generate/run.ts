import {
  AiNotConfiguredError,
  ClaudeCliError,
  DEFAULT_AI_PROVIDER,
  generateModelSetting,
  generateRunTotals,
  type AuditSink,
  GENERATE_STEP_KEYS,
  generateStepPlan,
  generateTenant,
  type GeneratedTenant,
  GenerateRequest,
  generateWorkedExample,
  type GenerateStepKey,
  type UploadSummary,
  validateDraft,
} from '@glidepath/ai';
import { getTenantLifecycle, schema, setTenantLifecycle, sql, type GenerateRunRecord, type TenantTx } from '@glidepath/data-access';
import { redact, secretsOf } from '../ai/redact';
import { applyGenerated } from './apply';
import { type GenerateDeps, stepDelayMs } from './deps';
import { summarizeUploads } from './uploads';
import { type GenerateJobContext, GenerateJobError, type GenerateJobResult, type GeneratePayload, type GenerateRequestPayload } from './types';

/** Object keys in the tenant's `ai` bucket: the request a retry re-reads, and each job's review (flags, facts, validation). */
export const REQUEST_KEY = 'tenant-generate/request.json';
export const generateReviewKey = (jobId: string): string => `${jobId}/generate-review.json`;

/** The provider a brew ran on, for its run record (never throws: a malformed setting failed the job earlier). */
function providerOf(env: Readonly<Record<string, string | undefined>>): string {
  try {
    return generateModelSetting(env).provider;
  } catch {
    return DEFAULT_AI_PROVIDER;
  }
}

/** What a finished brew took (NXT-06): kept on the tenant for the onboarding estimate's recent actuals. */
export function generateRunRecord(
  generated: Pick<GeneratedTenant, 'calls'>,
  o: { provider: string; source: 'provider' | 'fixture'; startedAt: Date; finishedAt: Date },
): GenerateRunRecord {
  const totals = generateRunTotals(generated.calls);
  return {
    provider: o.provider,
    source: o.source,
    model: generated.calls[0]?.model ?? null,
    calls: totals.calls,
    tokens: totals.tokens,
    usd: totals.usd,
    durationMs: Math.max(0, o.finishedAt.getTime() - o.startedAt.getTime()),
    finishedAt: o.finishedAt.toISOString(),
  };
}

/** The longest failure reason kept on the tenant (one line). */
const MAX_REASON = 300;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** One line, no secrets, bounded: what `setTenantLifecycle` keeps as the failure reason. */
export function safeReason(text: string, secrets: readonly string[]): string {
  const line = redact(text, secrets).replace(/\s+/g, ' ').trim();
  const cut = line.length > MAX_REASON ? `${line.slice(0, MAX_REASON - 1)}…` : line;
  return cut === '' ? 'failed' : cut;
}

/** An error as `code` and a one-line safe reason. Never a stack. */
function describe(err: unknown, secrets: readonly string[]): { code: string; reason: string } {
  if (err instanceof AiNotConfiguredError) {
    // claude-cli: "Claude CLI is not signed in: run `claude setup-token` and set CLAUDE_CODE_OAUTH_TOKEN"
    const text = err.provider === 'claude-cli' ? err.hint : `ai_not_configured: set ${err.variable} or GENERATE_FIXTURE=1`;
    return { code: 'ai_not_configured', reason: safeReason(text, secrets) };
  }
  // The Claude Code CLI's failures (not signed in, plan usage limit, timeout, ...): the fixed message of the kind.
  if (err instanceof ClaudeCliError) return { code: `claude_cli_${err.kind}`, reason: safeReason(err.message.replace(/^step [^:]+: /, ''), secrets) };
  if (err instanceof GenerateJobError) return { code: err.code, reason: safeReason(err.message, secrets) };
  const text = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return { code: 'failed', reason: safeReason(text, secrets) };
}

/** `describe`, for tests: the code and the one-line reason a failure is recorded with. */
export const describeFailure = describe;

interface TenantRow {
  slug: string;
  name: string;
  clientType: string | null;
  industry: string | null;
  createdBy: string | null;
}

/** The request the brew drafts for: the tenant row (slug, name, client type, industry) with the onboarding answers. */
function requestOf(
  row: TenantRow,
  kept: GenerateRequestPayload | null,
  payload: GenerateRequestPayload | undefined,
  uploads: readonly UploadSummary[],
): GenerateRequest {
  const given = payload ?? kept ?? {};
  const parsed = GenerateRequest.safeParse({
    tenant: { slug: row.slug, name: row.name },
    clientType: row.clientType ?? given.clientType ?? 'other',
    industry: row.industry ?? given.industry ?? given.clientType ?? row.clientType ?? 'Unspecified',
    answers: given.answers ?? {},
    uploads,
  });
  if (!parsed.success)
    throw new GenerateJobError('bad_payload', 'profile', `The onboarding request is not valid: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}.`);
  return parsed.data;
}

/**
 * Handler `tenant.generate` (ONB-02): brews a tenant created `brewing` (or retried after `failed`).
 *
 * 1. Declares the step plan on the tenant (`setTenantLifecycle`: brewing, the steps of contract `TenantStep`, the job
 *    id), each write its own committed transaction so the status route sees progress as it happens.
 * 2. Runs the model steps (`generateTenant` of `@glidepath/ai`: profile → baseline → org → vendors → drivers → levers),
 *    marking each running then done. The model is the configured provider, or with GENERATE_FIXTURE=1 the recorded
 *    fixture matching the company (else the fictional one); with neither the job fails fast (`ai_not_configured`).
 * 3. `validate`: VR01-VR10, member integrity and an engine evaluation of the defaults and every preset
 *    (`validateDraft`); any error fails the job.
 * 4. `apply`: in ONE transaction, the tenant record, the presets, the AI's tenant defaults as one `ai_reconfig`
 *    changeset (then the copied presets as the seed loader writes them), and lifecycle `ready` (status → active).
 * 5. After the commit, the custodian gets the ready mail when a mailer is configured (a mail failure is logged, the
 *    tenant stays ready).
 * 6. Then the seed warmer's solver runs (`deps.warm`: Monte Carlo odds, the fastest path, the Path tornado), so the new
 *    tenant's Cockpit opens with its tiles filled. A warm failure is logged; the tenant stays ready.
 *
 * A failure marks the tenant `failed` with the step and a one-line reason with no secrets, in a fresh transaction, and
 * is rethrown (scrubbed). Nothing of a failed brew is applied, so a retry starts clean. A tenant already `ready` is
 * left alone.
 *
 * TEN-04: an owner may fill a brewing (or failed) tenant by importing a bundle, which makes it `ready` while this job
 * may be running. Every lifecycle write here reads the lifecycle first under the tenant row lock (the import takes the
 * same lock) and leaves a ready tenant as it is: the job stops at its next step (`skipped`), and its apply (which locks
 * the row and refuses a ready tenant) never writes over one.
 */
export async function runGenerate(ctx: GenerateJobContext, payload: GeneratePayload, deps: GenerateDeps): Promise<GenerateJobResult> {
  const jobId = payload.jobId ?? deps.newId();
  const secrets = secretsOf(deps.env);
  const at = (): Date => deps.now();
  const lifecycle = (tx: TenantTx, update: Parameters<typeof setTenantLifecycle>[1]) => setTenantLifecycle(tx, { at: at(), ...update });
  const skipped = (): GenerateJobResult => ({ jobId, tenantId: ctx.tenantId, status: 'skipped', changesets: [], flags: 0, mailed: false });
  /** Writes `update` unless the tenant is ready meanwhile (read under the row lock): true when it was ready, nothing written. */
  const progress = (update: Parameters<typeof setTenantLifecycle>[1]): Promise<boolean> =>
    ctx.withTenant(async (tx) => {
      const now = await getTenantLifecycle(tx, { forUpdate: true });
      if (now?.status === 'ready') return true;
      await lifecycle(tx, update);
      return false;
    });
  const filledMeanwhile = (key: GenerateStepKey | null): GenerateJobError =>
    new GenerateJobError('superseded', key, 'The tenant was made ready meanwhile (a bundle import): this brew stops.');

  const current = await ctx.withTenant((tx) => getTenantLifecycle(tx));
  if (current === null) throw new GenerateJobError('not_found', null, 'The tenant does not exist or is not visible to the job.');
  if (current.status === 'ready') return skipped();

  let step: GenerateStepKey = 'profile';
  const enter = async (key: GenerateStepKey): Promise<void> => {
    if (ctx.signal.aborted) throw new GenerateJobError('cancelled', key, 'The job was cancelled.');
    step = key;
    if (await progress({ step: { key, state: 'running' } })) throw filledMeanwhile(key);
  };
  const done = async (key: GenerateStepKey): Promise<void> => {
    if (await progress({ step: { key, state: 'done' } })) throw filledMeanwhile(key);
  };

  try {
    // A new brew: every step pending, the job id recorded (from `failed` this also clears the old error).
    const brewStart = at();
    if (await progress({ status: 'brewing', steps: generateStepPlan(), jobId, at: brewStart })) return skipped();
    const delay = stepDelayMs(deps.env);

    const objects = deps.objects({ tenantId: ctx.tenantId, userId: ctx.userId });
    const audit: AuditSink = { put: (bucket, key, body, options) => objects.put(bucket, key, body, options) };
    const row = await ctx.withTenant(async (tx): Promise<TenantRow | null> => {
      const [r] = await tx
        .select({ slug: schema.tenant.slug, name: schema.tenant.name, clientType: schema.tenant.client_type, industry: schema.tenant.industry, createdBy: schema.tenant.created_by })
        .from(schema.tenant)
        .where(sql`${schema.tenant.id} = ${ctx.tenantId}`);
      return r ?? null;
    });
    if (row === null) throw new GenerateJobError('not_found', 'profile', 'The tenant does not exist or is not visible to the job.');

    // The request: kept on the first run so a retry (tenantId + userId only) drafts for the same answers.
    const keptObject = await objects.get('ai', REQUEST_KEY);
    const kept = keptObject === null ? null : (JSON.parse(decoder.decode(keptObject.bytes)) as GenerateRequestPayload);
    // UAT-03: the wizard's uploads are read from the tenant's `imports` bucket and summarised here, off the request path
    const uploads = await summarizeUploads(
      (payload.request ?? kept ?? {}).uploads,
      async (key) => (await objects.get('imports', key))?.bytes ?? null,
      deps.summarizeUpload,
    );
    const request = requestOf(row, kept, payload.request, uploads);
    if (payload.request !== undefined || kept === null)
      await objects.put('ai', REQUEST_KEY, encoder.encode(JSON.stringify({ ...payload.request, answers: request.answers }, null, 2)), { contentType: 'application/json' });

    // Fail fast when no model can answer (before any step runs).
    const { client, source } = deps.model({ jobId, audit, request });
    const spec = await deps.spec();

    const generated: GeneratedTenant = await generateTenant(
      client,
      {
        request,
        bundle: spec.bundle,
        reference: spec.reference,
        referenceSourcing: spec.referenceSourcing,
        today: at().toISOString().slice(0, 10),
        workedExample: generateWorkedExample(spec.reference, spec.bundle, spec.referenceSourcing),
      },
      {
        enter: async (key) => {
          await enter(key);
          if (delay > 0) await deps.sleep(delay);
        },
        done: async (key) => {
          await done(key);
        },
      },
    );

    // validate
    await enter('validate');
    if (delay > 0) await deps.sleep(delay);
    const validation = validateDraft(generated.seed, spec.bundle);
    await objects.put(
      'ai',
      generateReviewKey(jobId),
      encoder.encode(
        JSON.stringify(
          { jobId, source, request, flags: generated.flags, openQuestions: generated.openQuestions, facts: generated.facts, tuning: generated.tuning, validation, calls: generated.calls },
          null,
          2,
        ),
      ),
      { contentType: 'application/json' },
    );
    if (!validation.ok) {
      const errors = validation.entries.filter((e) => e.severity === 'error');
      const first = errors[0]!;
      throw new GenerateJobError('invalid_draft', 'validate', `The draft fails validation (${errors.length} error${errors.length === 1 ? '' : 's'}); first: ${first.check} ${first.message}`);
    }
    await done('validate');

    // apply + ready, one transaction
    await enter('apply');
    if (delay > 0) await deps.sleep(delay);
    // applyGenerated locks the tenant row and refuses a ready tenant (TEN-04: one an import filled meanwhile; the catch
    // below then answers `skipped`).
    const applied = await ctx.withTenant(async (tx) => {
      const result = await applyGenerated(tx, {
        tenantId: ctx.tenantId,
        actor: ctx.userId,
        bundle: spec.bundle,
        generated,
        newId: () => deps.newId(),
        now: at,
      });
      const finishedAt = at();
      const run = generateRunRecord(generated, { provider: providerOf(deps.env), source, startedAt: brewStart, finishedAt });
      await lifecycle(tx, { status: 'ready', step: { key: 'apply', state: 'done' }, run, at: finishedAt });
      return result;
    });

    // the ready mail, after the commit
    let mailed = false;
    const mailer = deps.mailer();
    if (mailer !== null && row.createdBy !== null) {
      try {
        const [user] = await ctx.withTenant((tx) =>
          tx.select({ email: schema.app_user.email }).from(schema.app_user).where(sql`${schema.app_user.id} = ${row.createdBy}`),
        );
        if (user) {
          const origin = (deps.env.PUBLIC_BASE_URL ?? '').trim().replace(/\/+$/, '') || 'https://localhost';
          // The web app's tenant route is /$tenant/$scenario: open the default preset (it redirects to the cockpit).
          const scenario = applied.presets[generated.seed.scenarios.default_scenario];
          const path = scenario === undefined ? '/' : `/${encodeURIComponent(row.slug)}/${encodeURIComponent(scenario)}`;
          await mailer.sendTenantReady({ to: user.email, tenantName: row.name, link: `${origin}${path}` });
          mailed = true;
        }
      } catch (err) {
        deps.log('tenant ready mail failed', { tenantId: ctx.tenantId, error: describe(err, secrets).reason });
      }
    }
    // the warm, after the commit and the mail: never fails the brew (the tenant is ready already)
    if (deps.warm) {
      try {
        await deps.warm({ tenantId: ctx.tenantId, userId: ctx.userId });
      } catch (err) {
        deps.log('tenant warm failed', { tenantId: ctx.tenantId, error: describe(err, secrets).reason });
      }
    }
    return { jobId, tenantId: ctx.tenantId, status: 'ready', changesets: applied.changesets, flags: generated.flags.length, mailed };
  } catch (err) {
    // An overlapping run, or a bundle import (TEN-04), may have made the tenant ready meanwhile: leave it as it is.
    const now = await ctx.withTenant((tx) => getTenantLifecycle(tx)).catch(() => null);
    if (now?.status === 'ready') return skipped();
    const failedStep = err instanceof GenerateJobError && err.step !== null && (GENERATE_STEP_KEYS as readonly string[]).includes(err.step) ? (err.step as GenerateStepKey) : step;
    const { code, reason } = describe(err, secrets);
    if (await progress({ status: 'failed', step: { key: failedStep, state: 'failed' }, error: { step: failedStep, message: reason } })) return skipped();
    // pg-boss records what is thrown: the scrubbed reason, never the original (it may carry a secret).
    throw new GenerateJobError(code, failedStep, reason);
  }
}
