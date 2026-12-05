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
    readonly stopReason: BetaStopReason | 'pause_turn_limit' | 'max_turns' | null,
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

/**
 * Why a Claude Code CLI run (`claude -p`, provider claude-cli) failed, as far as it is not a model answer problem:
 * - `not_signed_in`: no or a refused Claude sign-in token (CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token`);
 * - `usage_limit`: the Claude plan's usage limit is reached (it resets after hours, so retrying now is pointless);
 * - `rate_limited` / `overloaded` / `server_error`: a transient API answer the CLI passed on (429, 529, 5xx);
 * - `timeout`: the step ran past CLAUDE_CLI_TIMEOUT_MS and the child was killed;
 * - `not_installed`: the `claude` executable is not on PATH;
 * - `crashed`: the child exited without a result.
 */
export type ClaudeCliErrorKind =
  | 'not_signed_in'
  | 'usage_limit'
  | 'rate_limited'
  | 'overloaded'
  | 'server_error'
  | 'timeout'
  | 'not_installed'
  | 'crashed';

const CLI_RETRYABLE: ReadonlySet<ClaudeCliErrorKind> = new Set(['rate_limited', 'overloaded', 'server_error', 'crashed']);

const CLI_MESSAGE: Readonly<Record<ClaudeCliErrorKind, string>> = {
  not_signed_in: 'Claude CLI is not signed in: run `claude setup-token` and set CLAUDE_CODE_OAUTH_TOKEN',
  usage_limit: 'Claude plan usage limit reached; try again after it resets',
  rate_limited: 'Claude CLI was rate limited',
  overloaded: 'Claude is overloaded',
  server_error: 'Claude API error',
  timeout: 'Claude CLI step timed out (CLAUDE_CLI_TIMEOUT_MS)',
  not_installed: 'Claude CLI is not installed (no `claude` on PATH)',
  crashed: 'Claude CLI exited without a result',
};

/**
 * A failed `claude -p` run (provider claude-cli). The message is fixed per kind; `detail` keeps a short, scrubbed excerpt
 * of what the CLI said (never the sign-in token). `retryable` is decided here, once, from the kind.
 */
export class ClaudeCliError extends Error {
  readonly retryable: boolean;
  constructor(
    readonly kind: ClaudeCliErrorKind,
    readonly stepId: string,
    readonly detail: string | null = null,
  ) {
    super(`step ${stepId}: ${CLI_MESSAGE[kind]}`);
    this.name = 'ClaudeCliError';
    this.retryable = CLI_RETRYABLE.has(kind);
  }
}
