import { randomUUID } from 'node:crypto';
import { listMyMemberships, listMyTenantLifecycles, withUser } from '@glidepath/data-access';
import type { DbHandle } from '@glidepath/data-access';
import type { TenantId } from '@glidepath/api-contract';
import { Hono } from 'hono';
import type { Auth } from '../auth/auth';
import { tenantWriteGuard } from '../auth/guard';
import { dbMemberships } from '../auth/memberships';
import { requestSecrets } from './logger';
import type { Logger } from './logger';
import { registerAiRoutes, registerMarketRoutes } from '../routes/ai';
import type { AiRoutesDeps } from '../routes/ai';
import { registerBenchmarkRoutes } from '../routes/benchmarks';
import { registerBuilderRoutes } from '../routes/builder';
import { registerCapacityRoutes } from '../routes/capacity';
import { registerInteractionRoutes } from '../routes/interactions';
import { registerQualityRoutes } from '../routes/quality';
import { registerExcelRoutes } from '../routes/excel';
import type { ExcelRoutesDeps } from '../routes/excel';
import { registerExplainRoutes } from '../routes/explain';
import { registerOnboardingRoutes, tenantBrewingGuard } from '../routes/onboarding';
import type { OnboardingDeps } from '../routes/onboarding';
import { registerPlanRoutes } from '../routes/plan';
import { registerReadRoutes } from '../routes/read';
import { registerSourcingRoutes } from '../routes/sourcing';
import { registerAskRoutes } from '../routes/ask';
import { registerInventoryRoutes } from '../routes/inventory';
import type { InventoryRoutesDeps } from '../routes/inventory';
import { registerStudiesRoutes } from '../routes/studies';
import type { AskRoutesDeps } from '../routes/ask';
import { registerSolverRoutes } from '../routes/solver';
import { registerTenancyRoutes } from '../routes/tenancy';
import type { TenancyRoutesDeps } from '../routes/tenancy';
import type { SolverRoutesDeps } from '../routes/solver';
import { afterCommitMiddleware, registerWriteRoutes } from '../routes/write';
import type { JournalOptions } from '../routes/write';
import type { SessionHub as CommitNotifier } from '../routes/write';
import { specBundleFromDir } from '../routes/read/spec-source';
import type { SpecBundleSource } from '../routes/read/spec-source';
import type { SessionHub } from '../session/hub';
import { errorHandler, notFoundHandler, problemResponse } from './problem';
import { bindWithTenant, noAuthentication, tenantMiddleware } from './tenant';
import type { AppEnv, Authenticator, MembershipResolver, WithTenant } from './tenant';

export const HEALTH_TIMEOUT_MS = 2_000;

export interface AppDeps {
  logger: Logger;
  /** Database handle from `createDb(DATABASE_URL)`. */
  db: DbHandle;
  /**
   * Sign-in, cookie sessions, same-origin + CSRF guard, `/api/me`, `/api/tenants` (API-02, `authFromConfig`).
   * Absent (some tests): no auth routes, and nobody is authenticated unless `authenticate` says so.
   */
  auth?: Auth;
  /** Caller identity; default: the cookie session of `auth`, else nobody. Tests may substitute their own. */
  authenticate?: Authenticator;
  /** Membership lookup; default: tenant_membership through DATA-05 `withUser` + `findMyMembership`. */
  membership?: MembershipResolver;
  /** Tenant-scoped transaction; default: local stand-in with the same signature as DATA-05's. */
  withTenant?: WithTenant;
  /** Spec bundle of a model version (bundle route); default: `SPEC_DIR`, else the repository's `docs/spec`. */
  specBundle?: SpecBundleSource;
  /** Told after each committed write; default: `sessions` (the WS session hub, API-07), else nobody. */
  hub?: CommitNotifier;
  /** Excel and file routes (API-10): the job runner and object store; absent = the routes are not mounted. */
  excel?: ExcelRoutesDeps;
  /** Solver routes (API-09): quick runs on the session model and worker jobs; absent = the routes are not mounted. */
  solver?: SolverRoutesDeps;
  /** ASK-01: ask the model. Absent: no ask routes (the server has no queue). `specBundle` is the app's own. */
  ask?: Omit<AskRoutesDeps, 'specBundle' | 'withTenant'>;
  /** INV-01: the shared data upload. Absent: no inventory routes (the server has no queue or object store). */
  inventory?: Omit<InventoryRoutesDeps, 'specBundle'>;
  /** AI reconfiguration routes (API-11): the job port and object store; absent = `/api/ai/*` is not mounted. */
  ai?: AiRoutesDeps;
  /** Onboarding, industry detect, status and invite routes (ONB-03): the job port, mailer and detector; absent = they are not mounted. */
  onboarding?: OnboardingDeps;
  /** Tenant bundle export and import (TEN-03): the import body cap (default the Excel upload cap); the warm when an import makes a tenant ready. */
  tenancy?: Pick<TenancyRoutesDeps, 'maxBundleBytes' | 'onReady'>;
  /** MUS-03: the decision journal's settings (edit-burst gap, headline nodes); default the domain's. */
  journal?: JournalOptions;
  /** Health probe timeout in ms. */
  healthTimeoutMs?: number;
  /** What-if sessions (API-06): mounts the `GET /ws/session` handshake; `listen` wires the upgrades. */
  sessions?: SessionHub;
}

async function probeDb(db: DbHandle, timeoutMs: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const query = db.pool.query('select 1');
  query.catch(() => undefined); // a late failure after the timeout must not be unhandled
  try {
    await Promise.race([
      query,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('database did not answer in time')), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The Hono app: request logging, `/healthz`, problem-JSON errors, auth (guard on `/api/*`, auth routes),
 * the tenant-scoped `/api/t/:tenant/*` mount and its role guard (state-changing requests need owner or editor).
 */
export function createApp(deps: AppDeps): Hono<AppEnv> {
  const { logger, db } = deps;
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    const requestId = randomUUID();
    c.set('requestId', requestId);
    // Per-request logger that also scrubs this request's cookie and authorization values.
    const log = logger.child({ requestId }, requestSecrets(c.req.raw.headers));
    c.set('log', log);
    const started = performance.now();
    await next();
    c.header('x-request-id', requestId);
    // Only method, path, status and timing: never headers, cookies or bodies.
    log.info('request', {
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      ms: Math.round(performance.now() - started),
    });
  });

  app.get('/healthz', async (c) => {
    try {
      await probeDb(db, deps.healthTimeoutMs ?? HEALTH_TIMEOUT_MS);
      return c.json({ status: 'ok' });
    } catch (err) {
      c.get('log').warn('health check failed', { err });
      return problemResponse(
        {
          status: 503,
          title: 'Service unavailable',
          detail: 'The database is not answering. Check DATABASE_URL and that Postgres is up.',
        },
        c.req.path,
      );
    }
  });

  if (deps.auth) {
    // Cloudflare Access (OPS-09): a verified Access JWT on a read opens the cookie session, before the guard.
    if (deps.auth.access) app.use('/api/*', deps.auth.access);
    // Before every /api route: state-changing requests must be same-origin and carry the session's CSRF token.
    app.use('/api/*', deps.auth.guard);
    app.route('/', deps.auth.routes);
  }

  // Outside the tenant transaction: write routes queue hub notices that run once it has committed.
  app.use('/api/t/:tenant/*', afterCommitMiddleware());
  // WS /ws/session: the upgrade handshake (cookie, origin, membership, scenario) before any socket opens.
  deps.sessions?.route(app);

  app.use(
    '/api/t/:tenant/*',
    tenantMiddleware({
      authenticate: deps.authenticate ?? deps.auth?.authenticate ?? noAuthentication,
      membership: deps.membership ?? deps.auth?.membership ?? dbMemberships(db.db),
      withTenant: deps.withTenant ?? bindWithTenant(db.db),
    }),
  );
  // Viewers (and advisors) are read-only: every state-changing tenant route needs owner or editor.
  app.use('/api/t/:tenant/*', tenantWriteGuard());
  // A tenant still brewing (or whose brew failed) answers 409 on every route but status, retry and invites (ONB-03).
  app.use('/api/t/:tenant/*', tenantBrewingGuard());

  const specBundle = deps.specBundle ?? specBundleFromDir();
  registerReadRoutes(app, { specBundle });
  // Committed writes reach the open sessions (API-07): the session hub, unless a test hands its own.
  const hub = deps.hub ?? deps.sessions;
  registerWriteRoutes(app, {
    specBundle,
    ...(hub ? { hub } : {}),
    ...(deps.journal ? { journal: deps.journal } : {}),
  });
  registerExplainRoutes(app, { specBundle });
  registerMarketRoutes(app, { specBundle });
  // SRC-05: sourcing and plan routers (stubs until SRC-07 / SRC-17 fill their folders).
  registerSourcingRoutes(app, { specBundle });
  registerPlanRoutes(app, { specBundle });
  // SCN-02: scenario builder preview, save and compare.
  registerBuilderRoutes(app, { specBundle, ...(hub ? { hub } : {}) });
  // BMK-03: the global market benchmarks merged with the tenant's overrides.
  registerBenchmarkRoutes(app, { specBundle });
  // SQW-01: the savings quality waterfall and the tenant's per-lever shares.
  registerQualityRoutes(app, { specBundle });
  // LIX-01: the overlap between levers on one cost pool and the tenant's dials.
  registerInteractionRoutes(app, { specBundle });
  // CAP-01: the change-capacity calendar, lever demand and load, and the tenant's edits.
  registerCapacityRoutes(app, { specBundle });
  // ASK-01: ask the model in plain English; the worker answers, the person applies the preview to their own draft.
  if (deps.ask) registerAskRoutes(app, { ...deps.ask, specBundle, withTenant: deps.withTenant ?? bindWithTenant(db.db), ...(hub ? { hub } : {}) });
  // INV-01: the shared data upload (sites, assets, licences, usage, price quotes); STU-01: the Studies home.
  if (deps.inventory) registerInventoryRoutes(app, { ...deps.inventory, specBundle, ...(hub ? { hub } : {}) });
  registerStudiesRoutes(app, { specBundle });
  // TEN-03: the tenant bundle, owners only.
  registerTenancyRoutes(app, { specBundle, ...deps.tenancy });
  if (deps.onboarding) {
    registerOnboardingRoutes(app, {
      ...deps.onboarding,
      db: db.db,
      authenticate: deps.authenticate ?? deps.auth?.authenticate ?? noAuthentication,
      withTenant: deps.withTenant ?? bindWithTenant(db.db),
    });
  }
  if (deps.excel) registerExcelRoutes(app, deps.excel);
  if (deps.ai) {
    registerAiRoutes(app, {
      ...deps.ai,
      authenticate: deps.authenticate ?? deps.auth?.authenticate ?? noAuthentication,
      withTenant: deps.withTenant ?? bindWithTenant(db.db),
      // With each tenant's lifecycle: a brewing or failed tenant hosts no AI work (TEN-04).
      memberships: (userId) =>
        withUser(db.db, userId, async (tx) => {
          const lives = await listMyTenantLifecycles(tx);
          return (await listMyMemberships(tx)).map((m) => ({
            tenantId: m.tenant.id as TenantId,
            slug: m.tenant.slug,
            currency: m.tenant.currency,
            role: m.role,
            lifecycle: lives.get(m.tenant.id)?.lifecycle ?? 'ready',
          }));
        }),
    });
  }
  if (deps.solver) registerSolverRoutes(app, { ...(hub ? { hub } : {}), ...deps.solver });

  app.onError(errorHandler());
  app.notFound(notFoundHandler);
  return app;
}
