import { randomUUID } from 'node:crypto';
import { serve } from '@hono/node-server';
import type { ServerType } from '@hono/node-server';
import type { Hono } from 'hono';
import { PostgresObjectStore, createDb, dbOptionsFromEnv, generateRunActuals } from '@glidepath/data-access';
import { authFromConfig } from '../auth/auth';
import { allowedOrigin } from '../auth/guard';
import type { Mailer } from '../auth/mailer';
import { createModelClient, resolveAiSetup } from '@glidepath/ai';
import type { AiSetup, AuditSink } from '@glidepath/ai';
import { aiJobsOverQueue } from '../compose/ai-jobs';
import { excelJobsOverQueue } from '../compose/excel-jobs';
import { createJobQueue } from '../compose/queue';
import { tenantJobsOverQueue } from '../compose/tenant-jobs';
import type { JobQueue } from '../compose/queue';
import { createAskStarter } from '../routes/ask';
import { createJobRelay, createSolverSubmitter, dbJobSource, jobRelayPollMs } from '../jobs';
import { importMaxBytes } from '../routes/excel';
import { createBrewEstimator, createIndustryDetector, loadKeywordTable } from '../routes/onboarding';
import type { KeywordTable } from '../routes/onboarding';
import { specBundleFromDir } from '../routes/read/spec-source';
import { authorOf } from '../routes/write/support';
import { createSessionHub, dbScenarioLoader } from '../session';
import type { SessionHub } from '../session';
import { createApp } from './app';
import type { AppDeps } from './app';
import { loadConfig } from './config';
import type { Config } from './config';
import { createLogger, secretsFrom } from './logger';
import type { Logger } from './logger';
import { bindWithTenant } from './tenant';
import type { AppEnv } from './tenant';

export interface RunningServer {
  config: Config;
  logger: Logger;
  /** Port actually bound (differs from `config.PORT` when that is 0). */
  port: number;
  /** The what-if sessions open on `WS /ws/session`. */
  sessions: SessionHub;
  /** The composed app: its router (`app.routes`) is the server's route list (the QA-03 leak test reads it). */
  app: Hono<AppEnv>;
  close(): Promise<void>;
}

const MS_PER_MIN = 60_000;

/** Industry detect has no tenant yet, so its model calls leave no audit files. */
const noAudit: AuditSink = { put: () => Promise.resolve() };

/** The configured model provider, or null: no key (the app starts, detect answers from the keyword table) or a malformed setting (logged). */
function aiSetupOrNull(env: Record<string, string | undefined>, logger: Logger): Extract<AiSetup, { aiConfigured: true }> | null {
  try {
    const setup = resolveAiSetup(env);
    return setup.aiConfigured ? setup : null;
  } catch (err) {
    logger.warn('AI setting is not valid: industry detect uses the keyword table', { err });
    return null;
  }
}

export type StartOverrides = Pick<AppDeps, 'authenticate' | 'membership' | 'withTenant'> & {
  write?: (line: string) => void;
  /** Replaces the SMTP_URL transport (tests). */
  mailer?: Mailer | null;
  /** Replaces the pg-boss client (tests): job sends and awaited jobs go here. */
  queue?: JobQueue;
};

/**
 * Loads config (throws `ConfigError` naming every missing variable), opens the pool from DATABASE_URL,
 * and listens on PORT. DB tuning (`DB_POOL_MAX`, `DB_PREPARED_STATEMENTS`) is optional.
 */
export async function startServer(
  env: Record<string, string | undefined> = process.env,
  overrides: StartOverrides = {},
): Promise<RunningServer> {
  const config = loadConfig(env);
  const logger = createLogger({
    level: config.LOG_LEVEL,
    secrets: secretsFrom(config),
    base: { service: 'logic' },
    ...(overrides.write ? { write: overrides.write } : {}),
  });
  const db = createDb(config.DATABASE_URL, dbOptionsFromEnv(env));
  const { write: _write, mailer, queue: queueOverride, ...deps } = overrides;
  void _write;
  const auth = authFromConfig(config, { db: db.db, log: (msg, fields) => logger.info(msg, fields), ...(mailer !== undefined ? { mailer } : {}) });
  // One spec source for the bundle route and the sessions' compiled models.
  const specBundle = specBundleFromDir();
  const withTenant = deps.withTenant ?? bindWithTenant(db.db);
  // One loader (and its ModelCache) for the WebSocket sessions and the quick solver runs: same compiled models.
  const loader = dbScenarioLoader({ withTenant, specBundle });
  const sessions = createSessionHub({
    logger,
    authenticate: deps.authenticate ?? auth.authenticate,
    membership: deps.membership ?? auth.membership,
    allowedOrigin: (url) => allowedOrigin(auth.settings, url),
    loader,
    idleMs: config.SESSION_IDLE_MIN * MS_PER_MIN,
    presenceEditingMs: config.PRESENCE_EDITING_SEC * 1000,
    presenceDebounceMs: config.PRESENCE_DEBOUNCE_MS,
    userName: async (tenantId, userId) => (await withTenant(tenantId, userId, (tx) => authorOf(tx, userId)))?.name ?? null,
  });
  // The job queue (pg-boss, direct DATABASE_URL, connects on first job): solver jobs and the Excel jobs go through it.
  const queue = queueOverride ?? createJobQueue({ databaseUrl: config.DATABASE_URL, schema: config.JOB_QUEUE_SCHEMA, logger });
  // Onboarding (ONB-03): brews go to the worker's queue, invites through the auth mailer, detect through the light model when configured.
  const ai = aiSetupOrNull(env, logger);
  let keywords: KeywordTable | null = null;
  const tenantJobs = tenantJobsOverQueue(queue);
  const onboarding = {
    jobs: tenantJobs,
    mailer: auth.mailer,
    detector: createIndustryDetector({
      keywords: () => (keywords ??= loadKeywordTable(env)),
      model: ai ? () => createModelClient({ jobId: `detect-${randomUUID()}`, config: ai.config, audit: noAudit }) : null,
      log: (msg, fields) => logger.info(msg, fields),
    }),
    publicOrigin: auth.settings.publicOrigin,
    inviteTtlDays: config.INVITE_TTL_DAYS,
    openSignup: config.AUTH_OPEN_SIGNUP,
    generateStaleMin: config.GENERATE_STALE_MIN,
    // UAT-03: the wizard's spreadsheet uploads share the Excel upload cap (IMPORT_MAX_BYTES).
    uploads: { maxBytes: importMaxBytes(env) },
    // GENERATE_ETA_MIN only when it is set; otherwise the brewing ETA is the brew estimate's midpoint (NXT-06).
    ...((env.GENERATE_ETA_MIN ?? '').trim() === '' ? {} : { generateEtaMin: config.GENERATE_ETA_MIN }),
    estimator: createBrewEstimator({
      env,
      actuals: (provider, limit) => generateRunActuals(db.db, provider, limit),
      log: (msg, fields) => logger.warn(msg, fields),
    }),
    // one company per login (ONBOARDING_MAX_TENANTS_PER_USER); the platform administrators are exempt
    tenantLimit: {
      maxPerUser: config.ONBOARDING_MAX_TENANTS_PER_USER,
      contactEmail: config.ONBOARDING_CONTACT_EMAIL,
      exemptEmails: auth.settings.adminEmails,
    },
    createLimit: { max: config.ONBOARDING_CREATE_MAX, windowMs: config.ONBOARDING_CREATE_WINDOW_MIN * MS_PER_MIN },
  };
  // Job progress reaches the open sessions as WS `job` messages, by polling solver_run (ADR-024).
  const relay = createJobRelay({
    targets: () => sessions.sessions,
    source: dbJobSource(withTenant),
    intervalMs: jobRelayPollMs(env),
    logger,
  });
  // `sessions` is also the write routes' hub: committed changesets reach every open session (API-07).
  const journalOptions = {
    burstGapMs: config.JOURNAL_BURST_GAP_MIN * MS_PER_MIN,
    ...(config.JOURNAL_HEADLINE_NODES.length === 0 ? {} : { headlineNodes: config.JOURNAL_HEADLINE_NODES }),
  };
  const submitSolver = createSolverSubmitter({ withTenant, enqueue: queue.enqueue, logger });
  const app = createApp({
    logger,
    db,
    auth,
    specBundle,
    sessions,
    onboarding,
    excel: {
      jobs: excelJobsOverQueue(queue, logger),
      objects: (who) => new PostgresObjectStore(db.db, who.tenantId, who.userId),
      maxUploadBytes: importMaxBytes(env),
    },
    ai: {
      jobs: aiJobsOverQueue(queue),
      objects: (who) => new PostgresObjectStore(db.db, who.tenantId, who.userId),
    },
    journal: journalOptions,
    tenancy: { maxBundleBytes: importMaxBytes(env), onReady: (who) => tenantJobs.startWarm(who) },
    solver: { loader, specBundle, submit: submitSolver, journal: journalOptions },
    inventory: { objects: (who) => new PostgresObjectStore(db.db, who.tenantId, who.userId), enqueue: queue.enqueue, maxUploadBytes: importMaxBytes(env) },
    ask: { env, start: createAskStarter({ withTenant, enqueue: queue.enqueue, logger }), submit: submitSolver },
    ...deps,
  });

  const server = await new Promise<ServerType>((resolve, reject) => {
    const s = serve({ fetch: app.fetch, port: config.PORT }, () => resolve(s));
    s.once('error', reject);
  }).catch(async (err: unknown) => {
    await queue.close();
    await sessions.close();
    await auth.close();
    await db.close();
    throw err;
  });
  sessions.listen(server, app.fetch);
  relay.start();
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : config.PORT;
  logger.info('listening', { port });

  return {
    config,
    logger,
    port,
    sessions,
    app,
    async close() {
      await relay.stop();
      await sessions.close();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        if ('closeAllConnections' in server) (server as { closeAllConnections(): void }).closeAllConnections();
      });
      await queue.close();
      await auth.close();
      await db.close();
    },
  };
}
