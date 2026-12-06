import type { JobPayload } from '../../runtime';

/** Queue of ASK-01: read one plain-English question, validate and preview what it proposes (contract: job `ai.ask`). */
export const QUEUE_ASK = 'ai.ask';

/** pg-boss settings: never re-run silently (the person asks again); one ask is short, the CLI is killed at 90 s. */
export const ASK_QUEUE_SETTINGS = { retryLimit: 0, expireInSeconds: 5 * 60 } as const;

export interface AskPayload extends JobPayload {
  /** `ask_job.id`; the route creates the row (status `queued`, committed) before it sends the job. */
  readonly askId: string;
}

/** The stages `result.stage` shows while the job runs. */
export const ASK_STAGES = ['context', 'model', 'validate', 'preview'] as const;
export type AskStage = (typeof ASK_STAGES)[number];

/** A failure with the title and detail the person is shown (one line each, no secrets). */
export class AskJobError extends Error {
  override readonly name = 'AskJobError';
  constructor(
    readonly code: string,
    readonly title: string,
    readonly detail: string,
  ) {
    super(detail);
  }
}
