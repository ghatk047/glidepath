import type { JobPayload } from '../../runtime';
import type { AiJobContext } from '../ai/types';

/** Queue of ONB-02: brew a new tenant's model data (contract: job `tenant.generate`). */
export const QUEUE_GENERATE = 'tenant.generate';

/** pg-boss settings: never re-run silently (a retry is the user's, through the status retry route); a brew may take ~30 min. */
export const GENERATE_QUEUE_SETTINGS = { retryLimit: 0, expireInSeconds: 2 * 60 * 60 } as const;

/**
 * The onboarding request as the server enqueues it (contract `OnboardingRequest`, without the invites). Every field is
 * optional: the tenant row holds the name, client type and industry, and the first run keeps the request in the
 * tenant's object store so a retry needs only `tenantId` and `userId`.
 */
export interface GenerateRequestPayload {
  readonly companyName?: string;
  readonly clientType?: string;
  readonly industry?: string;
  readonly answers?: Readonly<Record<string, unknown>>;
  /** UAT-03: summaries of the wizard's uploaded spreadsheets (ai `UploadSummary`); the files stay in the `imports` bucket. */
  readonly uploads?: readonly unknown[];
}

export interface GeneratePayload extends JobPayload {
  /** The tenant to brew (lifecycle `brewing` or `failed`); the job runs in its RLS context. */
  readonly tenantId: string;
  /** The custodian (the tenant's creator and owner): changeset author, mail recipient. */
  readonly userId: string;
  /** Names the job in the tenant status and the `ai/<job-id>/` audit objects; default a new uuid. */
  readonly jobId?: string;
  readonly request?: GenerateRequestPayload;
}

/** What the handler answers. */
export interface GenerateJobResult {
  readonly jobId: string;
  readonly tenantId: string;
  readonly status: 'ready' | 'skipped';
  /** Changesets written, in apply order (the AI's tenant defaults first). */
  readonly changesets: readonly { readonly scope: string | null; readonly origin: string; readonly changesetId: string; readonly editsCount: number }[];
  readonly flags: number;
  readonly mailed: boolean;
}

export type GenerateJobContext = AiJobContext;

/** A failure with the tenant step it happened in and a reason safe to show (one line, no secrets). */
export class GenerateJobError extends Error {
  constructor(
    readonly code: string,
    readonly step: string | null,
    message: string,
  ) {
    super(message);
    this.name = 'GenerateJobError';
  }
}
