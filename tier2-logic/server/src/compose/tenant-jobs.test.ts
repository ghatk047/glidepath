import { describe, expect, it } from 'vitest';
import type { JobQueue } from './queue';
import { TENANT_QUEUES, tenantJobsOverQueue } from './tenant-jobs';

describe('tenantJobsOverQueue (ONB-02)', () => {
  it('enqueues tenant.generate with the tenant, the custodian and the onboarding request; a retry sends no request', async () => {
    const sent: { queue: string; payload: Record<string, unknown> }[] = [];
    const queue: JobQueue = {
      enqueue: (q, p) => {
        sent.push({ queue: q, payload: p });
        return Promise.resolve(`job-${sent.length}`);
      },
      run: () => Promise.reject(new Error('not used')),
      close: () => Promise.resolve(),
    };
    const jobs = tenantJobsOverQueue(queue);
    const who = { tenantId: 't', userId: 'u' };
    const request = { companyName: 'Example Energy', clientType: 'other', industry: 'Integrated energy', answers: { employees: 16000 } };
    expect(await jobs.startGenerate(who, { jobId: 'j1', request })).toBe('job-1');
    expect(await jobs.startGenerate(who)).toBe('job-2');
    expect(TENANT_QUEUES.generate).toBe('tenant.generate');
    expect(sent).toEqual([
      { queue: 'tenant.generate', payload: { tenantId: 't', userId: 'u', jobId: 'j1', request } },
      { queue: 'tenant.generate', payload: { tenantId: 't', userId: 'u' } },
    ]);
  });

  it('enqueues tenant.warm with the tenant and the user when an import made a tenant ready', async () => {
    const sent: { queue: string; payload: Record<string, unknown> }[] = [];
    const queue: JobQueue = {
      enqueue: (q, p) => {
        sent.push({ queue: q, payload: p });
        return Promise.resolve('job-w');
      },
      run: () => Promise.reject(new Error('not used')),
      close: () => Promise.resolve(),
    };
    expect(await tenantJobsOverQueue(queue).startWarm({ tenantId: 't', userId: 'u' })).toBe('job-w');
    expect(TENANT_QUEUES.warm).toBe('tenant.warm');
    expect(sent).toEqual([{ queue: 'tenant.warm', payload: { tenantId: 't', userId: 'u' } }]);
  });
});
