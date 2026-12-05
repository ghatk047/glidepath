import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MemoryAuditSink } from './audit';
import { outputFormat } from './client';
import {
  ModelIncompleteError,
  ModelOutputError,
  ModelProtocolError,
  ModelRefusalError,
  OpenRouterApiError,
  OpenRouterConnectionError,
} from './errors';
import { createModelClient } from './factory';
import { isRetryable } from './retry';
import { fakeTransport } from './testing/fake-transport';
import { forbidNetwork, PlanSchema, researchStep, scopeStep, SPEC_EXCERPT, SYSTEM_PROMPT, testConfig } from './testing/harness';
import {
  loadOpenRouterError,
  loadOpenRouterExchanges,
  openRouterHarness,
  openRouterTestConfig,
  TEST_OPENROUTER_KEY,
} from './testing/openrouter-harness';

forbidNetwork();

const allAudit = (audit: MemoryAuditSink): string =>
  audit
    .paths()
    .map((p) => JSON.stringify(audit.json(p)))
    .join('\n');

describe('ONB-01 request shape (OpenRouter chat completions)', () => {
  it('posts to <base>/chat/completions with bearer auth and attribution headers', async () => {
    const h = openRouterHarness(loadOpenRouterExchanges('scope-stop'), {
      env: { OPENROUTER_APP_URL: 'https://glidepath.example.test/' },
    });
    await h.client.run(scopeStep, { request: 'set up Example Air' });
    expect(h.requests).toHaveLength(1);
    const r = h.requests[0]!;
    expect(r.url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(r.method).toBe('POST');
    expect(r.headers.authorization).toBe(`Bearer ${TEST_OPENROUTER_KEY}`);
    expect(r.headers['content-type']).toBe('application/json');
    expect(r.headers['x-title']).toBe('Glidepath');
    expect(r.headers['http-referer']).toBe('https://glidepath.example.test/');
  });

  it('sends the stable prefix as one system message (cache_control on its last part), the prompt last, and json_schema from zod', async () => {
    const h = openRouterHarness(loadOpenRouterExchanges('scope-stop'));
    await h.client.run(scopeStep, { request: 'set up Example Air' });
    const body = h.requests[0]!.body;
    expect(body.model).toBe('anthropic/claude-sonnet-5.5');
    expect(body.max_tokens).toBe(64_000);
    expect(body.stream).toBe(false);
    expect(body.reasoning).toEqual({ effort: 'medium' });
    expect(body.provider).toEqual({ require_parameters: true });
    expect(body.response_format).toEqual({
      type: 'json_schema',
      json_schema: { name: 'scope', strict: true, schema: outputFormat(PlanSchema).schema },
    });
    expect(body.response_format.json_schema.schema.additionalProperties).toBe(false);
    expect(body.messages).toEqual([
      {
        role: 'system',
        content: [
          { type: 'text', text: SYSTEM_PROMPT },
          { type: 'text', text: SPEC_EXCERPT, cache_control: { type: 'ephemeral' } },
        ],
      },
      { role: 'user', content: '<prompt_bar>set up Example Air</prompt_bar>' },
    ]);
    expect(body).not.toHaveProperty('plugins');
    expect(body).not.toHaveProperty('tools');
    // The per-job text sits after the cached prefix.
    expect(Object.keys(body).at(-1)).toBe('messages');
  });

  it('uses the light model for light steps and honours OPENROUTER_BASE_URL', async () => {
    const h = openRouterHarness(loadOpenRouterExchanges('scope-stop'), {
      env: { OPENROUTER_BASE_URL: 'https://gateway.internal.example/api/v1/', OPENROUTER_MODEL_LIGHT: 'openai/gpt-6-luna' },
    });
    await h.client.run({ ...scopeStep, model: 'light' }, { request: 'x' });
    expect(h.requests[0]!.url).toBe('https://gateway.internal.example/api/v1/chat/completions');
    expect(h.requests[0]!.body.model).toBe('openai/gpt-6-luna');
  });

  it('turns a web-search step into the web plugin and never forwards the Anthropic tool objects', async () => {
    const h = openRouterHarness(loadOpenRouterExchanges('research-citations'));
    await h.client.run(researchStep, { tenant: 'Example Air' });
    const body = h.requests[0]!.body;
    expect(body.plugins).toEqual([{ id: 'web' }]);
    expect(body).not.toHaveProperty('tools');
    expect(JSON.stringify(body)).not.toContain('web_search_20260209');
    expect(body.reasoning).toEqual({ effort: 'high' });
  });

  it('maps allowed/blocked domains of the search tool to include/exclude domains', async () => {
    const h = openRouterHarness(loadOpenRouterExchanges('research-citations'));
    await h.client.run(
      {
        ...researchStep,
        tools: [
          { type: 'web_search_20260209', name: 'web_search', allowed_domains: ['example.com'], blocked_domains: null },
        ],
      },
      { tenant: 'Example Air' },
    );
    expect(h.requests[0]!.body.plugins).toEqual([{ id: 'web', include_domains: ['example.com'] }]);
  });
});

describe('ONB-01 structured output parsed with the step zod schema', () => {
  it('returns the typed output, model and usage (cached tokens split out of prompt_tokens)', async () => {
    const h = openRouterHarness(loadOpenRouterExchanges('scope-stop'));
    const run = await h.client.run(scopeStep, { request: 'x' });
    expect(run.output).toEqual({
      tenant: { name: 'Example Air', iata: 'ZZ' },
      baseYear: 2025,
      targetYear: 2028,
      produce: ['seed', 'lever_tuning'],
    });
    expect(run.model).toBe('anthropic/claude-sonnet-5.5');
    expect(run.fallback).toBe(false);
    expect(run.usage).toEqual({
      inputTokens: 312,
      outputTokens: 187,
      cacheCreationInputTokens: 2048,
      cacheReadInputTokens: 0,
    });

    const cached = await openRouterHarness(loadOpenRouterExchanges('scope-cached')).client.run(scopeStep, {
      request: 'x',
    });
    expect(cached.usage).toEqual({
      inputTokens: 312,
      outputTokens: 150,
      cacheCreationInputTokens: 0,
      cacheReadInputTokens: 2048,
    });
  });

  it('invalid JSON is a ModelOutputError', async () => {
    const h = openRouterHarness(loadOpenRouterExchanges('bad-json'));
    await expect(h.client.run(scopeStep, { request: 'x' })).rejects.toBeInstanceOf(ModelOutputError);
    // The reply is still audited.
    expect(h.audit.paths()).toContain('ai/job-0001/001-scope-response-1.json');
  });

  it('JSON that misses the schema is a ModelOutputError carrying the zod issues', async () => {
    const h = openRouterHarness(loadOpenRouterExchanges('schema-mismatch'));
    const err = await h.client.run(scopeStep, { request: 'x' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ModelOutputError);
    expect((err as ModelOutputError).issues.length).toBeGreaterThan(0);
  });

  it('finish_reason length is ModelIncompleteError(max_tokens)', async () => {
    const h = openRouterHarness(loadOpenRouterExchanges('length'));
    await expect(h.client.run(scopeStep, { request: 'x' })).rejects.toMatchObject({
      name: 'ModelIncompleteError',
      stopReason: 'max_tokens',
    });
    await expect(
      openRouterHarness(loadOpenRouterExchanges('length')).client.run(scopeStep, { request: 'x' }),
    ).rejects.toBeInstanceOf(ModelIncompleteError);
  });

  it('content_filter and message.refusal are ModelRefusalError', async () => {
    const cf = openRouterHarness(loadOpenRouterExchanges('content-filter'));
    await expect(cf.client.run(scopeStep, { request: 'x' })).rejects.toMatchObject({
      name: 'ModelRefusalError',
      category: 'content_filter',
      model: 'anthropic/claude-sonnet-5.5',
    });
    const ref = openRouterHarness(loadOpenRouterExchanges('refusal'));
    const err = await ref.client.run(scopeStep, { request: 'x' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ModelRefusalError);
    expect((err as ModelRefusalError).category).toBe('refusal');
    expect((err as ModelRefusalError).explanation).toMatch(/can't help/);
  });

  it('finish_reason tool_calls is a ModelProtocolError', async () => {
    const h = openRouterHarness(loadOpenRouterExchanges('tool-calls'));
    await expect(h.client.run(scopeStep, { request: 'x' })).rejects.toMatchObject({
      name: 'ModelProtocolError',
      stopReason: 'tool_calls',
    });
    await expect(
      openRouterHarness(loadOpenRouterExchanges('tool-calls')).client.run(scopeStep, { request: 'x' }),
    ).rejects.toBeInstanceOf(ModelProtocolError);
  });
});

describe('ONB-01 retries on 429/5xx/network via withRetry', () => {
  it('retries 429 (honouring retry-after), 502 and 503, then succeeds with an identical body', async () => {
    const h = openRouterHarness([
      loadOpenRouterError('rate_limited'),
      loadOpenRouterError('bad_gateway'),
      loadOpenRouterError('no_provider'),
      ...loadOpenRouterExchanges('scope-stop'),
    ]);
    const run = await h.client.run(scopeStep, { request: 'x' });
    expect(run.output.baseYear).toBe(2025);
    expect(h.requests).toHaveLength(4);
    // base 1000 ms, full jitter at random()=0.5: 500 raised to retry-after 7 s, then 1000, then 2000.
    expect(h.sleeps).toEqual([7000, 1000, 2000]);
    expect(new Set(h.requests.map((r) => JSON.stringify(r.body))).size).toBe(1);
  });

  it('retries a dropped connection, an error inside a 200, a choice error and a non-JSON 200', async () => {
    const h = openRouterHarness(
      [
        loadOpenRouterError('connection_reset'),
        loadOpenRouterError('error_in_200'),
        loadOpenRouterError('choice_error'),
        loadOpenRouterError('not_json'),
        ...loadOpenRouterExchanges('scope-stop'),
      ],
      { env: { AI_RETRY_ATTEMPTS: '5' } },
    );
    await h.client.run(scopeStep, { request: 'x' });
    expect(h.requests).toHaveLength(5);
  });

  it('does not retry 400 (even when it reads like a rate limit), 401 or 402', async () => {
    for (const name of ['bad_request_saying_rate_limit', 'unauthorized_echoing_key', 'insufficient_credits']) {
      const h = openRouterHarness([loadOpenRouterError(name), ...loadOpenRouterExchanges('scope-stop')]);
      await expect(h.client.run(scopeStep, { request: 'x' }), name).rejects.toBeInstanceOf(OpenRouterApiError);
      expect(h.requests, name).toHaveLength(1);
      expect(h.sleeps, name).toEqual([]);
    }
  });

  it('gives up after AI_RETRY_ATTEMPTS with the typed error', async () => {
    const h = openRouterHarness([loadOpenRouterError('rate_limited'), loadOpenRouterError('rate_limited')], {
      env: { AI_RETRY_ATTEMPTS: '2' },
    });
    await expect(h.client.run(scopeStep, { request: 'x' })).rejects.toMatchObject({
      name: 'OpenRouterApiError',
      status: 429,
    });
    expect(h.requests).toHaveLength(2);
  });

  it('classifies by status and class only', () => {
    expect(isRetryable(new OpenRouterApiError(429, 429, null, null))).toBe(true);
    expect(isRetryable(new OpenRouterApiError(502, null, null, null))).toBe(true);
    expect(isRetryable(new OpenRouterApiError(408, null, null, null))).toBe(true);
    expect(isRetryable(new OpenRouterApiError(501, null, null, null))).toBe(false);
    expect(isRetryable(new OpenRouterApiError(400, 400, 'rate limit overloaded retry', null))).toBe(false);
    expect(isRetryable(new OpenRouterApiError(402, 402, null, null))).toBe(false);
    expect(isRetryable(new OpenRouterConnectionError())).toBe(true);
    expect(isRetryable(new TypeError('fetch failed'))).toBe(false);
  });
});

describe('ONB-01 web citations become sources', () => {
  it('maps url_citation annotations into the source list, deduplicated by URL', async () => {
    const h = openRouterHarness(loadOpenRouterExchanges('research-citations'));
    const run = await h.client.run(researchStep, { tenant: 'Example Air' });
    expect(run.sources).toEqual([
      {
        url: 'https://example.com/annual-report-2025',
        title: 'Example Air annual report 2025',
        via: ['citation'],
        pageAge: null,
        retrievedAt: null,
        citedText: [],
      },
      {
        url: 'https://example.org/press/headcount',
        title: 'Headcount update',
        via: ['citation'],
        pageAge: null,
        retrievedAt: null,
        citedText: [],
      },
    ]);
    expect(run.output.facts.map((f) => f.source)).toEqual(run.sources.map((s) => s.url));
    const stored = h.audit.json('ai/job-0001/001-research-sources.json') as { sources: unknown };
    expect(stored.sources).toEqual(run.sources);
  });
});

describe('ONB-01 audit files per call; the key never in audit, errors or logs', () => {
  it('writes the request and response, then the source list, per call in call order', async () => {
    const h = openRouterHarness([...loadOpenRouterExchanges('scope-stop'), ...loadOpenRouterExchanges('research-citations')], {
      jobId: 'job-42',
    });
    const a = await h.client.run(scopeStep, { request: 'x' });
    const b = await h.client.run(researchStep, { tenant: 'Example Air' });
    expect(a.audit).toEqual(['ai/job-42/001-scope-response-1.json', 'ai/job-42/001-scope-sources.json']);
    expect(b.audit).toEqual(['ai/job-42/002-research-response-1.json', 'ai/job-42/002-research-sources.json']);
    expect(h.audit.paths()).toEqual([...a.audit, ...b.audit]);
    const rec = h.audit.json('ai/job-42/001-scope-response-1.json') as Record<string, unknown>;
    expect(rec).toMatchObject({ jobId: 'job-42', step: 'scope', turn: 1, provider: 'openrouter', recordedAt: '2026-12-04T10:00:00.000Z' });
    expect(rec.request).toEqual(h.requests[0]!.body);
    expect((rec.response as { id: string }).id).toBe('gen-scope-01');
  });

  it('the key is absent from every audit object', async () => {
    const h = openRouterHarness([...loadOpenRouterExchanges('scope-stop'), ...loadOpenRouterExchanges('research-citations')]);
    await h.client.run(scopeStep, { request: 'x' });
    await h.client.run(researchStep, { tenant: 'Example Air' });
    expect(allAudit(h.audit)).not.toContain(TEST_OPENROUTER_KEY);
  });

  it('the key is absent from errors, even when the upstream message echoes it', async () => {
    const h = openRouterHarness([loadOpenRouterError('unauthorized_echoing_key')]);
    const err = await h.client.run(scopeStep, { request: 'x' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OpenRouterApiError);
    const e = err as OpenRouterApiError;
    expect(e.status).toBe(401);
    expect(e.detail).toContain('[redacted]');
    const text = `${String(e)} ${e.stack ?? ''} ${JSON.stringify({ ...e, headers: null })} ${e.detail ?? ''}`;
    expect(text).not.toContain(TEST_OPENROUTER_KEY);
  });

  it('retry logging hands over the typed error only; it never carries the key', async () => {
    const seen: unknown[] = [];
    const transport = fakeTransport([loadOpenRouterError('rate_limited'), ...loadOpenRouterExchanges('scope-stop')]);
    const client = createModelClient({
      jobId: 'job-log',
      config: openRouterTestConfig(),
      audit: new MemoryAuditSink(),
      transport: transport.fetch,
      sleep: async () => {},
      random: () => 0,
      onRetry: (info) => seen.push(info),
    });
    await client.run(scopeStep, { request: 'x' });
    expect(seen).toHaveLength(1);
    expect(JSON.stringify(seen)).not.toContain(TEST_OPENROUTER_KEY);
    expect(String((seen[0] as { error: unknown }).error)).not.toContain(TEST_OPENROUTER_KEY);
  });

  it('the client source never logs', () => {
    const src = readFileSync(new URL('./openrouter.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/console\.|process\.env/);
  });
});

describe('ONB-01 createModelClient picks the provider', () => {
  it('openrouter config → chat completions; anthropic config → Messages API', async () => {
    const or = fakeTransport(loadOpenRouterExchanges('scope-stop'));
    await createModelClient({
      jobId: 'job-or',
      config: openRouterTestConfig(),
      audit: new MemoryAuditSink(),
      transport: or.fetch,
    }).run(scopeStep, { request: 'x' });
    expect(or.requests[0]!.url).toMatch(/\/chat\/completions$/);

    const an = fakeTransport([{ status: 400, body: { type: 'error', error: { type: 'invalid_request_error', message: 'probe' } } }]);
    await expect(
      createModelClient({
        jobId: 'job-an',
        config: { ...testConfig(), provider: 'anthropic' },
        audit: new MemoryAuditSink(),
        transport: an.fetch,
      }).run(scopeStep, { request: 'x' }),
    ).rejects.toThrow();
    expect(an.requests[0]!.url).toMatch(/\/v1\/messages/);
  });
});
