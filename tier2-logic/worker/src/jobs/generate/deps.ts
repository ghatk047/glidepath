import type { UploadSummarizer } from './uploads';
import { randomUUID } from 'node:crypto';
import { createTransport } from 'nodemailer';

/** A dead mail server must not hold the job open for nodemailer's default minutes. */
const SMTP_TIMEOUT_MS = 10_000;
import {
  AiNotConfiguredError,
  type AuditSink,
  createFixtureModelClient,
  createModelClient,
  type GenerateFixtureInput,
  type GenerateRequest,
  type ModelClient,
  type ReferenceSourcing,
  resolveAiSetup,
  selectGenerateFixture,
} from '@glidepath/ai';
import bp from '@glidepath/ai/fixtures/generate/bp.json';
import exampleEnergy from '@glidepath/ai/fixtures/generate/example-energy.json';
import unitedAirlines from '@glidepath/ai/fixtures/generate/united-airlines.json';
import { PostgresObjectStore, createDb } from '@glidepath/data-access';
import type { Db, DbHandle, ObjectStore } from '@glidepath/data-access';
import type { ModelBundle, TenantSeed } from '@glidepath/spec';
import { findTier3Data, readSeedInputs } from '../../seed/files';
import { warmReadyTenant } from '../../warm/ready';
import { REFERENCE_TENANT } from '../ai/deps';

/** What the generate job reads of the spec: the registry bundle, the reference seed (shape, presets) and its sourcing seed. */
export interface GenerateSpec {
  readonly bundle: ModelBundle;
  readonly reference: TenantSeed;
  readonly referenceSourcing: ReferenceSourcing | null;
}

/** The ready mail (the server's `Mailer.sendTenantReady`, ONB-04): the worker takes any implementation of it. */
export interface TenantReadyMailer {
  sendTenantReady(mail: { readonly to: string; readonly tenantName: string; readonly link: string }): Promise<void>;
}

/** What the model of one job is chosen for: the job, its audit sink and (for fixture selection) the request it drafts. */
export interface GenerateModelJob {
  readonly jobId: string;
  readonly audit: AuditSink;
  readonly request?: Pick<GenerateRequest, 'tenant'>;
}

/** Where the model answers come from: the configured provider, the recorded fixture, or nothing (not configured). */
export type GenerateModelSource = 'provider' | 'fixture';

export interface GenerateDeps {
  /**
   * The process environment: AI_PROVIDER, CLAUDE_CODE_OAUTH_TOKEN and CLAUDE_CLI_*, OPENROUTER_*, ANTHROPIC_API_KEY,
   * GENERATE_FIXTURE, GENERATE_STEP_DELAY_MS, PUBLIC_BASE_URL.
   */
  readonly env: Readonly<Record<string, string | undefined>>;
  spec(): Promise<GenerateSpec>;
  /**
   * The ModelClient of one job. GENERATE_FIXTURE=1 replays a recorded fixture (no key, no network, even when a key is
   * set): the one whose `match` names the request's company, else the fictional one; otherwise the configured provider
   * (`resolveAiSetup`). Throws `AiNotConfiguredError` when neither is there.
   */
  model(job: GenerateModelJob): { readonly client: ModelClient; readonly source: GenerateModelSource };
  /** The tenant's object store (ADR-025): `ai/<job-id>/` audit objects, the kept request, the review. */
  objects(who: { readonly tenantId: string; readonly userId: string }): ObjectStore;
  /** The app-role database. */
  db(): Db;
  /** The ready mail; null when no mailer is configured (the job then sends none). */
  mailer(): TenantReadyMailer | null;
  /** Delay before each step's model call (GENERATE_STEP_DELAY_MS) so the brewing screen can be watched. */
  sleep(ms: number): Promise<void>;
  now(): Date;
  newId(): string;
  /** Diagnostic lines (mail failures); never secrets. */
  log(message: string, fields?: Record<string, unknown>): void;
  /**
   * Pre-runs the seed warmer's solver jobs once the tenant is ready (`warmReadyTenant`), so its Cockpit and Path open
   * with results. Absent: nothing is warmed. A failure is logged; the tenant stays ready.
   */
  warm?(who: { readonly tenantId: string; readonly userId: string }): Promise<unknown>;
  /** UAT-03: summarises an uploaded spreadsheet for the prompts; default `summarizeTabular` (TCO-04 may replace it). */
  summarizeUpload?: UploadSummarizer;
}

/** GENERATE_FIXTURE=1 (or `true`): replay the recorded fixture instead of calling a model. */
export const fixtureEnabled = (env: Readonly<Record<string, string | undefined>>): boolean =>
  ['1', 'true', 'yes'].includes((env.GENERATE_FIXTURE ?? '').trim().toLowerCase());

/** The longest GENERATE_STEP_DELAY_MS taken (a typo must not stall a brew for days). */
export const MAX_STEP_DELAY_MS = 10 * 60 * 1000;

/** GENERATE_STEP_DELAY_MS: whole milliseconds, default 0. */
export function stepDelayMs(env: Readonly<Record<string, string | undefined>>): number {
  const raw = (env.GENERATE_STEP_DELAY_MS ?? '').trim();
  if (raw === '') return 0;
  if (!/^\d+$/.test(raw)) throw new Error('GENERATE_STEP_DELAY_MS must be a whole number of milliseconds');
  return Math.min(Number(raw), MAX_STEP_DELAY_MS);
}

/** The fallback fixture GENERATE_FIXTURE=1 replays: a fictional energy company (`ai/fixtures/generate`). */
export const GENERATE_FIXTURE: GenerateFixtureInput = exampleEnergy as unknown as GenerateFixtureInput;

/**
 * Every recorded fixture bundled into the worker (static imports: the image ships only the esbuild bundle). The
 * sample tenant drafts authored from public sources (BP, United Airlines) are picked by company; the fictional
 * Example Energy draft answers for everyone else.
 */
export const GENERATE_FIXTURES: readonly GenerateFixtureInput[] = [bp, unitedAirlines, exampleEnergy] as unknown as GenerateFixtureInput[];

/** The fixture for a request: the one whose `match` names the tenant (name, then slug), else `GENERATE_FIXTURE`. */
export const generateFixtureFor = (request: Pick<GenerateRequest, 'tenant'> | undefined): GenerateFixtureInput =>
  selectGenerateFixture(GENERATE_FIXTURES, request?.tenant) ?? GENERATE_FIXTURE;

/** The model of a generate job from the environment (see `GenerateDeps.model`); `fixture` overrides the selection. */
export function generateModelFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  job: GenerateModelJob,
  fixture?: GenerateFixtureInput,
): { client: ModelClient; source: GenerateModelSource } {
  if (fixtureEnabled(env)) return { client: createFixtureModelClient(fixture ?? generateFixtureFor(job.request)), source: 'fixture' };
  const setup = resolveAiSetup(env);
  if (!setup.aiConfigured) throw new AiNotConfiguredError(setup.provider, setup.missing);
  return { client: createModelClient({ jobId: job.jobId, config: setup.config, audit: job.audit }), source: 'provider' };
}

const logLine = (msg: string, fields: Record<string, unknown> = {}): void => {
  process.stderr.write(`${JSON.stringify({ level: 'info', svc: 'worker', job: 'tenant.generate', msg, ...fields })}\n`);
};

/**
 * The ready mail from the environment. `MAIL_PROVIDER=log` writes template, recipient and subject to the log (never
 * the link), as the server's log provider does. SMTP sending lives in the server package (nodemailer); the worker
 * has no SMTP client, so for `smtp` (the default) no mailer is configured here and the job sends nothing.
 */
export function mailerFromEnv(env: Readonly<Record<string, string | undefined>>, log = logLine): TenantReadyMailer | null {
  const provider = (env.MAIL_PROVIDER ?? '').trim() || 'smtp';
  if (provider === 'smtp') {
    const smtpUrl = (env.SMTP_URL ?? '').trim();
    if (!smtpUrl) return null;
    const base = (env.PUBLIC_BASE_URL ?? '').trim();
    const host = base ? new URL(base).hostname : 'localhost';
    const transport = createTransport({
      url: smtpUrl,
      connectionTimeout: SMTP_TIMEOUT_MS,
      greetingTimeout: SMTP_TIMEOUT_MS,
      socketTimeout: SMTP_TIMEOUT_MS,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    return {
      sendTenantReady: async (mail) => {
        await transport.sendMail({
          from: `Glidepath <no-reply@${host}>`,
          to: mail.to,
          subject: `${mail.tenantName} is ready on Glidepath`,
          text: [`${mail.tenantName} is ready.`, '', 'Open it here:', mail.link, ''].join('\n'),
        });
      },
    };
  }
  if (provider !== 'log') return null;
  return {
    sendTenantReady: (mail) => {
      log('mail (log provider)', { template: 'tenant-ready', to: mail.to, subject: `${mail.tenantName} is ready on Glidepath` });
      return Promise.resolve();
    },
  };
}

export interface DefaultGenerateDepsOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly tier3Data?: string;
  /** App-role URL; default `DATABASE_URL`. */
  readonly databaseUrl?: string;
}

/** Production wiring. Nothing is read or opened until the first job needs it. */
export function defaultGenerateDeps(options: DefaultGenerateDepsOptions = {}): GenerateDeps {
  const env = options.env ?? process.env;
  let spec: Promise<GenerateSpec> | undefined;
  let handle: DbHandle | undefined;
  const database = (): Db => {
    const url = options.databaseUrl ?? env.DATABASE_URL;
    if (!url) throw new Error('tenant.generate: DATABASE_URL is not set');
    handle ??= createDb(url);
    return handle.db;
  };
  return {
    env,
    spec: () => {
      spec ??= readSeedInputs(options.tier3Data ?? findTier3Data(env), REFERENCE_TENANT).then((s) => ({
        bundle: s.global.bundle,
        reference: s.tenant,
        referenceSourcing: s.sourcing,
      }));
      spec.catch(() => (spec = undefined));
      return spec;
    },
    model: (job) => generateModelFromEnv(env, job),
    objects: ({ tenantId, userId }) => new PostgresObjectStore(database(), tenantId, userId),
    db: database,
    mailer: () => mailerFromEnv(env),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => new Date(),
    newId: () => randomUUID(),
    log: logLine,
    warm: ({ tenantId, userId }) => warmReadyTenant({ db: database(), tenantId, userId, log: (msg) => logLine(msg, { tenantId }) }),
  };
}
