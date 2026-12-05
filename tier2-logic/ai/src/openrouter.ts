import { assertJobId, assertStepId, auditKey, type AuditSink, writeAudit } from './audit';
import { outputFormat, parseOutput, type Transport } from './client';
import type { OpenRouterConfig } from './config';
import {
  ModelIncompleteError,
  ModelProtocolError,
  ModelRefusalError,
  OpenRouterApiError,
  OpenRouterConnectionError,
  type OpenRouterFinishReason,
} from './errors';
import { type RetryDeps, withRetry } from './retry';
import { SourceCollector, type UrlCitationAnnotation } from './sources';
import type { ModelClient, Step, StepRun, StepUsage } from './step';

/**
 * ModelClient on OpenRouter's chat completions API (ONB-01), bound to one job; steps run unchanged.
 *
 * Request: the step's stable system blocks as one system message (the last part carries `cache_control`, which
 * OpenRouter passes to providers that cache explicitly), the per-job prompt last, structured output as
 * `response_format: {type: 'json_schema', json_schema: {name, strict: true, schema}}` from the step's zod schema,
 * `provider.require_parameters` so only endpoints that honour the schema are routed to, the step's effort as
 * `reasoning.effort`, and the `web` plugin when the step enables web search. Not streamed.
 *
 * Reply: transport and HTTP errors (and an `error` inside a 200) are typed and retried by `withRetry`;
 * `finish_reason` is checked before content is read; `url_citation` annotations go to the source list; each
 * response and the source list are written to the AuditSink. The API key travels in the Authorization header
 * only: it is never part of an audit object, an error message or an error detail.
 */

export interface OpenRouterModelClientOptions {
  /** The job this client works for; audit files go to `ai/<job-id>/`. */
  jobId: string;
  config: OpenRouterConfig;
  audit: AuditSink;
  /** `fetch`-compatible; tests pass a fake that replays recorded fixtures. Defaults to the global `fetch`. */
  transport?: Transport;
  sleep?: RetryDeps['sleep'];
  random?: RetryDeps['random'];
  now?: () => Date;
  onRetry?: RetryDeps['onRetry'];
}

type TextPart = { type: 'text'; text: string; cache_control?: { type: 'ephemeral' } };

export interface OpenRouterWebPlugin {
  id: 'web';
  include_domains?: string[];
  exclude_domains?: string[];
}

export interface OpenRouterRequest {
  model: string;
  max_tokens: number;
  reasoning: { effort: Step<unknown, unknown>['effort'] };
  response_format: {
    type: 'json_schema';
    json_schema: { name: string; strict: true; schema: Record<string, unknown> };
  };
  provider: { require_parameters: true };
  plugins?: OpenRouterWebPlugin[];
  stream: false;
  messages: [{ role: 'system'; content: TextPart[] }, { role: 'user'; content: string }];
}

interface OpenRouterErrorBody {
  code?: number | string;
  message?: string;
  metadata?: unknown;
}

interface OpenRouterChoice {
  finish_reason?: string | null;
  native_finish_reason?: string | null;
  message?: {
    content?: string | { type: string; text?: string }[] | null;
    refusal?: string | null;
    annotations?: UrlCitationAnnotation[] | null;
  };
  error?: OpenRouterErrorBody;
}

interface OpenRouterUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number } | null;
}

export interface OpenRouterCompletion {
  id?: string;
  model?: string;
  choices?: OpenRouterChoice[];
  usage?: OpenRouterUsage;
  error?: OpenRouterErrorBody;
}

/** The `web` plugin for a step that enables web search; web fetch has no OpenRouter counterpart (the plugin returns page content). */
export function webPlugins(step: Step<unknown, unknown>): OpenRouterWebPlugin[] {
  for (const tool of step.tools ?? []) {
    if (tool.type !== 'web_search_20260209') continue;
    const plugin: OpenRouterWebPlugin = { id: 'web' };
    if (tool.allowed_domains?.length) plugin.include_domains = [...tool.allowed_domains];
    if (tool.blocked_domains?.length) plugin.exclude_domains = [...tool.blocked_domains];
    return [plugin];
  }
  return [];
}

/** Stable prefix first (cache_control on its last part), per-job prompt last. */
export function buildOpenRouterRequest<I, O>(
  step: Step<I, O>,
  input: I,
  config: OpenRouterConfig,
): OpenRouterRequest {
  if (step.system.length === 0) throw new Error(`step ${step.id}: system prefix must not be empty`);
  const last = step.system.length - 1;
  const system: TextPart[] = step.system.map((text, i) =>
    i === last
      ? { type: 'text', text, cache_control: { type: 'ephemeral' } }
      : { type: 'text', text },
  );
  const plugins = webPlugins(step as Step<unknown, unknown>);
  return {
    model: config.models[step.model ?? 'primary'],
    max_tokens: config.maxOutputTokens,
    reasoning: { effort: step.effort },
    response_format: {
      type: 'json_schema',
      json_schema: { name: step.id, strict: true, schema: outputFormat(step.output).schema },
    },
    provider: { require_parameters: true },
    ...(plugins.length > 0 ? { plugins } : {}),
    stream: false,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: step.prompt(input) },
    ],
  };
}

/** The reply text: a string, or the text parts of a content array. */
export function completionText(choice: OpenRouterChoice): string {
  const c = choice.message?.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((p) => (p.type === 'text' ? (p.text ?? '') : '')).join('');
  return '';
}

const toUsage = (u: OpenRouterUsage | undefined): StepUsage => {
  const prompt = u?.prompt_tokens ?? 0;
  const cacheRead = u?.prompt_tokens_details?.cached_tokens ?? 0;
  const cacheWrite = u?.prompt_tokens_details?.cache_write_tokens ?? 0;
  return {
    // OpenAI-format prompt_tokens include cached tokens; split them out so nothing is counted twice.
    inputTokens: Math.max(0, prompt - cacheRead - cacheWrite),
    outputTokens: u?.completion_tokens ?? 0,
    cacheCreationInputTokens: cacheWrite,
    cacheReadInputTokens: cacheRead,
  };
};

/** Upstream error text is cut short and never carries the key. */
const DETAIL_MAX = 500;
/** HTTP status used when a 200 body or choice carries an error without a numeric code. */
const BAD_GATEWAY = 502;

export function createOpenRouterModelClient(opts: OpenRouterModelClientOptions): ModelClient {
  assertJobId(opts.jobId);
  const { config, audit, jobId } = opts;
  const now = opts.now ?? (() => new Date());
  const transport: Transport = opts.transport ?? ((input, init) => fetch(input, init));
  const retryDeps: RetryDeps = {
    sleep: opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    random: opts.random ?? Math.random,
    now: () => now().getTime(),
    onRetry: opts.onRetry,
  };
  const endpoint = `${config.baseURL.replace(/\/+$/, '')}/chat/completions`;
  const headers: Record<string, string> = {
    authorization: `Bearer ${config.apiKey}`,
    'content-type': 'application/json',
    'x-title': config.app.title,
    ...(config.app.url ? { 'http-referer': config.app.url } : {}),
  };
  let seq = 0;

  const scrub = (text: string): string =>
    config.apiKey.length > 0 ? text.split(config.apiKey).join('[redacted]') : text;

  function apiError(
    status: number,
    body: OpenRouterErrorBody | undefined,
    responseHeaders: Headers | null,
  ): OpenRouterApiError {
    const raw = typeof body?.message === 'string' ? body.message : null;
    const detail = raw === null ? null : scrub(raw).slice(0, DETAIL_MAX);
    return new OpenRouterApiError(status, body?.code ?? null, detail, responseHeaders);
  }

  async function send(request: OpenRouterRequest): Promise<OpenRouterCompletion> {
    let res: Response;
    let text: string;
    try {
      res = await transport(endpoint, { method: 'POST', headers, body: JSON.stringify(request) });
      text = await res.text();
    } catch (e) {
      // fetch reports network failures as TypeError; anything else (aborts, test guards) propagates as is.
      if (e instanceof TypeError) throw new OpenRouterConnectionError();
      throw e;
    }
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    const body = json !== null && typeof json === 'object' ? (json as OpenRouterCompletion) : null;
    if (!res.ok) throw apiError(res.status, body?.error, res.headers);
    if (body === null) throw apiError(BAD_GATEWAY, undefined, res.headers);
    // A 200 can carry the error of a provider that failed after the request was accepted.
    if (body.error) {
      const status = typeof body.error.code === 'number' ? body.error.code : BAD_GATEWAY;
      throw apiError(status, body.error, res.headers);
    }
    const choiceError = body.choices?.[0]?.error;
    if (choiceError) {
      const status = typeof choiceError.code === 'number' ? choiceError.code : BAD_GATEWAY;
      throw apiError(status, choiceError, res.headers);
    }
    return body;
  }

  return {
    async run<I, O>(step: Step<I, O>, input: I): Promise<StepRun<O>> {
      assertStepId(step.id);
      const request = buildOpenRouterRequest(step, input, config);
      const sources = new SourceCollector();
      const written: string[] = [];
      const stepSeq = ++seq;

      const response = await withRetry(config.retry, retryDeps, () => send(request));
      written.push(
        await writeAudit(audit, auditKey(jobId, stepSeq, step.id, 'response-1'), {
          jobId,
          step: step.id,
          turn: 1,
          provider: 'openrouter',
          recordedAt: now().toISOString(),
          request,
          response,
        }),
      );
      const choice = response.choices?.[0];
      sources.addUrlCitations(choice?.message?.annotations);
      written.push(
        await writeAudit(audit, auditKey(jobId, stepSeq, step.id, 'sources'), {
          jobId,
          step: step.id,
          recordedAt: now().toISOString(),
          sources: sources.list(),
        }),
      );

      const model = response.model ?? request.model;
      if (!choice) throw new ModelProtocolError(step.id, null);
      // finish_reason first; content is read only once the reply is known to be complete.
      const finish = (choice.finish_reason ?? null) as OpenRouterFinishReason | null;
      const refusal = choice.message?.refusal ?? null;
      if (finish === 'content_filter' || (refusal !== null && refusal !== '')) {
        throw new ModelRefusalError(
          step.id,
          finish === 'content_filter' ? 'content_filter' : 'refusal',
          refusal || (choice.native_finish_reason ?? null),
          model,
        );
      }
      if (finish === 'length') throw new ModelIncompleteError(step.id, 'max_tokens');
      if (finish !== 'stop') throw new ModelProtocolError(step.id, finish);

      const output = parseOutput(step.id, step.output, completionText(choice));
      return {
        output,
        sources: sources.list(),
        model,
        fallback: false,
        usage: toUsage(response.usage),
        audit: written,
      };
    },
  };
}
