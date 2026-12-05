import { createDb } from '@glidepath/data-access';
import type { JsonValue } from '@glidepath/domain';
import type { Db, DbHandle } from '@glidepath/data-access';
import { defaultSolverDeps } from '../jobs/solver/deps';
import type { SolverJobDeps } from '../jobs/solver/types';
import type { JobContext, JobPayload } from '../runtime';
import { warmTenant, type WarmJob, type WarmReport } from './warm';

/**
 * Warming a tenant that just became ready (a brew applied, or a bundle filled a brewing tenant): the same solver runs
 * the seed warmer files (`WARM_JOBS`: the Monte Carlo odds of C and D, the min-risk and VP-feasible plans of C, the Path
 * tornado of D), so a new tenant opens with its Cockpit tiles and Path results filled, as the seeded one does.
 */

/** Queue of the warm after a bundle import made a tenant ready (the server enqueues it; the brew warms in its own job). */
export const QUEUE_WARM = 'tenant.warm';

/** Never re-run silently; five solver runs take well under a few minutes on a seeded tenant. */
export const WARM_QUEUE_SETTINGS = { retryLimit: 0, expireInSeconds: 30 * 60 } as const;

export interface ReadyWarmOptions {
  readonly db: Db;
  readonly tenantId: string;
  /** Who the runs are filed for: the custodian (brew) or the importing owner. */
  readonly userId: string;
  readonly deps?: SolverJobDeps;
  readonly jobs?: readonly WarmJob[];
  readonly signal?: AbortSignal;
  readonly log?: (message: string) => void;
}

/**
 * Pre-runs the warm jobs for a tenant that just became ready. A failure is logged and answered as null: the tenant
 * stays ready and its tiles can still be run by hand.
 */
export async function warmReadyTenant(options: ReadyWarmOptions): Promise<WarmReport | null> {
  const log = options.log ?? (() => undefined);
  try {
    return await warmTenant({
      db: options.db,
      tenantId: options.tenantId,
      userId: options.userId,
      deps: options.deps ?? defaultSolverDeps(),
      ...(options.jobs === undefined ? {} : { jobs: options.jobs }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      log,
    });
  } catch (err) {
    log(`warm: tenant ${options.tenantId} failed: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

let handle: DbHandle | undefined;
/** The app-role database of the warm job (opened on the first job; nothing is read at import time). */
const database = (): Db => {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error('tenant.warm: DATABASE_URL is not set');
  handle ??= createDb(url, { poolMax: 2 });
  return handle.db;
};

const logLine = (msg: string): void => {
  process.stderr.write(`${JSON.stringify({ level: 'info', svc: 'worker', job: QUEUE_WARM, msg })}\n`);
};

/** Handler `tenant.warm`: the warm of a tenant a bundle import made ready. Answers the report's counts. */
export async function runWarmJob(ctx: Pick<JobContext<JobPayload>, 'tenantId' | 'userId' | 'signal'>, db: Db = database()): Promise<JsonValue> {
  const report = await warmReadyTenant({ db, tenantId: ctx.tenantId, userId: ctx.userId, signal: ctx.signal, log: logLine });
  return report === null
    ? { tenantId: ctx.tenantId, warmed: false }
    : { tenantId: ctx.tenantId, warmed: true, ran: report.ran, hits: report.hits, skipped: report.skipped, failed: report.failed };
}
