import type { JobQueue } from './queue';

/** Queue names of the worker's tenant handlers (ONB-02). */
export const TENANT_QUEUES = { generate: 'tenant.generate' } as const;

/** The onboarding answers the brew drafts for (contract `OnboardingRequest`, without invites and slug). */
export interface GenerateRequestInput {
  readonly companyName?: string;
  readonly clientType?: string;
  readonly industry?: string;
  readonly answers?: Readonly<Record<string, unknown>>;
}

/** The port ONB-03's onboarding and status-retry routes use to start a brew. */
export interface TenantJobs {
  /**
   * Enqueues `tenant.generate` for a tenant created `brewing` (or set back to brewing by a retry), as its custodian.
   * `request` is the onboarding request on the first run; a retry may leave it out (the worker kept it). Resolves with
   * the pg-boss job id, or null when pg-boss dropped it.
   */
  startGenerate(
    who: { readonly tenantId: string; readonly userId: string },
    input?: { readonly jobId?: string; readonly request?: GenerateRequestInput },
  ): Promise<string | null>;
}

/** `TenantJobs` over the worker's pg-boss queue. Fire and forget: the brew takes as long as the model takes. */
export function tenantJobsOverQueue(queue: JobQueue): TenantJobs {
  return {
    startGenerate(who, input = {}) {
      return queue.enqueue(TENANT_QUEUES.generate, {
        tenantId: who.tenantId,
        userId: who.userId,
        ...(input.jobId === undefined ? {} : { jobId: input.jobId }),
        ...(input.request === undefined ? {} : { request: input.request }),
      });
    },
  };
}
