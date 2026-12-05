import type { BetaStopReason } from '@anthropic-ai/sdk/resources/beta/messages/messages';

/** Base class for step failures that are not SDK errors. Messages never carry secrets. */
export class ModelStepError extends Error {
  constructor(
    readonly stepId: string,
    message: string,
  ) {
    super(`step ${stepId}: ${message}`);
    this.name = 'ModelStepError';
  }
}

/** The model (and the server-side fallback chain) declined: `stop_reason: "refusal"`. */
export class ModelRefusalError extends ModelStepError {
  constructor(
    stepId: string,
    readonly category: string | null,
    readonly explanation: string | null,
    readonly model: string,
  ) {
    super(stepId, `declined by ${model}${category ? ` (${category})` : ''}`);
    this.name = 'ModelRefusalError';
  }
}

/** The reply stopped before it was complete (`max_tokens`, context window, too many pause_turns). */
export class ModelIncompleteError extends ModelStepError {
  constructor(
    stepId: string,
    readonly stopReason: BetaStopReason | 'pause_turn_limit' | null,
  ) {
    super(stepId, `incomplete reply (${stopReason ?? 'no stop_reason'})`);
    this.name = 'ModelIncompleteError';
  }
}

/** The reply ended in a way this pipeline never asks for (e.g. `tool_use` with no client tools). */
export class ModelProtocolError extends ModelStepError {
  constructor(
    stepId: string,
    readonly stopReason: BetaStopReason | OpenRouterFinishReason | null,
  ) {
    super(stepId, `unexpected stop_reason ${stopReason ?? 'null'}`);
    this.name = 'ModelProtocolError';
  }
}

/** The reply was not valid JSON for the step's zod schema. */
export class ModelOutputError extends ModelStepError {
  constructor(
    stepId: string,
    readonly issues: readonly { path: readonly PropertyKey[]; message: string }[],
  ) {
    super(stepId, `output does not match the schema (${issues.length} issue(s))`);
    this.name = 'ModelOutputError';
  }
}

/** OpenRouter's normalised `finish_reason` values (chat completions). */
export type OpenRouterFinishReason = 'stop' | 'length' | 'content_filter' | 'tool_calls' | 'error';

const RETRYABLE_STATUS = new Set([408, 409, 429]);
const HTTP_SERVER_ERROR = 500;
const HTTP_NOT_IMPLEMENTED = 501;

/** Same policy as the Claude client: 408, 409, 429 and 5xx except 501. Decided by status, never by message. */
export const isRetryableStatus = (status: number): boolean =>
  RETRYABLE_STATUS.has(status) || (status >= HTTP_SERVER_ERROR && status !== HTTP_NOT_IMPLEMENTED);

/**
 * An OpenRouter API error: a non-2xx status, or an `error` object in a 200 body or choice (OpenRouter reports
 * provider failures after the first byte that way). The message names the status and error code only; the
 * upstream text is kept in `detail`, scrubbed of the API key by the client.
 */
export class OpenRouterApiError extends Error {
  readonly retryable: boolean;
  constructor(
    readonly status: number,
    readonly code: number | string | null,
    readonly detail: string | null,
    readonly headers: Headers | null,
  ) {
    super(`OpenRouter API error ${status}${code !== null && code !== status ? ` (${code})` : ''}`);
    this.name = 'OpenRouterApiError';
    this.retryable = isRetryableStatus(status);
  }
}

/** The request never got an HTTP response (connection reset, DNS, TLS). Retryable. */
export class OpenRouterConnectionError extends Error {
  constructor() {
    super('OpenRouter connection failed');
    this.name = 'OpenRouterConnectionError';
  }
}
