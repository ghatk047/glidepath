import type { TenantId, UserId } from '@glidepath/api-contract';
import { createAskJob, updateAskJob } from '@glidepath/data-access';
import type { AskJobRecord } from '@glidepath/data-access';
import type { Logger } from '../../app/logger';
import type { WithTenant } from '../../app/tenant';
import { QueueUnavailableError } from '../../compose/queue';

/** The pg-boss queue of the ask job; the worker's `QUEUE_ASK`. */
export const ASK_QUEUE = 'ai.ask';

export type AskEnqueue = (queue: string, payload: { tenantId: string; userId: string; askId: string }) => Promise<string | null>;

export interface AskStartInput {
  readonly tenantId: TenantId;
  readonly userId: UserId;
  readonly scenarioId: string;
  readonly scenarioVersion: number;
  readonly question: string;
}

/**
 * Starts an ask: the `ask_job` row is committed first (the worker must find it), then `ai.ask` is sent. A queue that is
 * down ends the row `failed` with a plain message and the error reaches the caller (503), so no ask sits `queued` for ever.
 */
export function createAskStarter(deps: { readonly withTenant: WithTenant; readonly enqueue: AskEnqueue; readonly logger?: Logger }): (input: AskStartInput) => Promise<AskJobRecord> {
  return async (input) => {
    const { tenantId, userId } = input;
    const job = await deps.withTenant(tenantId, userId, (tx) =>
      createAskJob(tx, { scenario_id: input.scenarioId, scenario_version: input.scenarioVersion, question: input.question }),
    );
    try {
      const id = await deps.enqueue(ASK_QUEUE, { tenantId, userId, askId: job.id });
      if (id === null) throw new QueueUnavailableError('The ask was not accepted by the job queue. Try again in a moment.');
      return job;
    } catch (err) {
      await deps
        .withTenant(tenantId, userId, (tx) =>
          updateAskJob(tx, job.id, { status: 'failed', error: { title: 'Ask could not be queued', detail: 'The job queue is not available. Try again in a moment.' }, result: { stage: 'failed', code: 'queue' } }),
        )
        .catch((e: unknown) => deps.logger?.warn('queue failure could not be recorded', { err: e, ask: job.id }));
      throw err;
    }
  };
}
