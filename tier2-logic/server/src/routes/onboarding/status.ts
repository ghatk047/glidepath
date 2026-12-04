import { randomUUID } from 'node:crypto';
import { generateStepPlan } from '@glidepath/ai';
import type { TenantStatusResponse } from '@glidepath/api-contract';
import { getTenantLifecycle, setTenantLifecycle } from '@glidepath/data-access';
import type { TenantLifecycleRecord } from '@glidepath/data-access';
import type { Hono } from 'hono';
import { requireRole } from '../../auth/guard';
import { ApiError } from '../../app/problem';
import type { AppEnv } from '../../app/tenant';
import { MS_PER_MIN } from './context';
import type { OnboardingRoutesDeps } from './context';

/** The contract answer of a lifecycle record (the shapes are the same field for field). */
export const statusOf = (r: TenantLifecycleRecord): TenantStatusResponse => r as unknown as TenantStatusResponse;

/**
 * Whether the owner may restart the brew: it failed, or it is `brewing` but nothing was written for longer than
 * `staleMin` (the worker was killed, or the job was lost). A tenant that is ready, or brewing with recent progress, may not.
 */
export function retryRefusal(r: TenantLifecycleRecord, now: Date, staleMin: number): string | null {
  if (r.status === 'failed') return null;
  if (r.status === 'ready') return 'This tenant is ready: there is nothing to retry.';
  const idleMin = (now.getTime() - new Date(r.updatedAt).getTime()) / MS_PER_MIN;
  if (idleMin > staleMin) return null;
  return `This tenant is still being set up. A retry is possible when it fails, or after ${staleMin} minutes without progress.`;
}

/** `GET /api/t/:tenant/status` (any member) and `POST /api/t/:tenant/status/retry` (owner). */
export function registerStatusRoutes(app: Hono<AppEnv>, deps: OnboardingRoutesDeps): void {
  const now = deps.now ?? (() => new Date());

  app.get('/api/t/:tenant/status', async (c) => {
    const record = await getTenantLifecycle(c.get('tenant').tx);
    if (!record) throw ApiError.notFound('No such tenant, or you are not a member of it.');
    c.header('cache-control', 'private, no-store');
    return c.json(statusOf(record));
  });

  app.post('/api/t/:tenant/status/retry', requireRole('owner'), async (c) => {
    const { tx, tenantId, userId } = c.get('tenant');
    const record = await getTenantLifecycle(tx);
    if (!record) throw ApiError.notFound('No such tenant, or you are not a member of it.');
    const at = now();
    const refusal = retryRefusal(record, at, deps.generateStaleMin);
    if (refusal) throw new ApiError({ status: 409, title: 'Conflict', detail: refusal });

    // A new brew: every step pending, a new job id, the old error cleared. Enqueued last, inside the request: when the
    // queue refuses, the error rolls the lifecycle write back and the tenant stays as it was (still retryable).
    const jobId = randomUUID();
    const next = await setTenantLifecycle(tx, { status: 'brewing', steps: generateStepPlan(), jobId, error: null, at });
    if (!next) throw ApiError.notFound('No such tenant, or you are not a member of it.');
    const queued = await deps.jobs.startGenerate({ tenantId, userId }, { jobId });
    if (queued === null) {
      throw new ApiError({ status: 503, title: 'Service unavailable', detail: 'The job queue did not take the retry. Try again in a moment.' });
    }
    c.header('cache-control', 'private, no-store');
    return c.json(statusOf(next));
  });
}
