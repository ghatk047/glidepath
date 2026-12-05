import { readFileSync } from 'node:fs';
import { MemoryAuditSink } from '../audit';
import { type OpenRouterConfig, requireModelConfig, resolveAiSetup } from '../config';
import { createOpenRouterModelClient } from '../openrouter';
import { type Exchange, fakeTransport } from './fake-transport';

/** A dummy OpenRouter key: tests never reach the API, and this value must never show up in any audit object or error. */
export const TEST_OPENROUTER_KEY = 'sk-or-test-0000-never-sent-anywhere';

export const openRouterTestConfig = (env: Record<string, string> = {}): OpenRouterConfig => {
  const config = requireModelConfig(resolveAiSetup({ AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: TEST_OPENROUTER_KEY, ...env }));
  if (config.provider !== 'openrouter') throw new Error('openRouterTestConfig: provider is not openrouter');
  return config;
};

/** A recorded OpenRouter exchange from `fixtures/openrouter/<name>.json`. */
export const loadOpenRouterExchanges = (name: string): Exchange[] =>
  (
    JSON.parse(
      readFileSync(new URL(`../../fixtures/openrouter/${name}.json`, import.meta.url), 'utf8'),
    ) as { exchanges: Exchange[] }
  ).exchanges;

export function loadOpenRouterError(name: string): Exchange {
  const f = JSON.parse(
    readFileSync(new URL('../../fixtures/openrouter/errors.json', import.meta.url), 'utf8'),
  ) as { exchanges: Record<string, Exchange> };
  const e = f.exchanges[name];
  if (!e) throw new Error(`no recorded OpenRouter error ${name}`);
  return e;
}

export function openRouterHarness(
  script: Exchange[],
  opts: { env?: Record<string, string>; jobId?: string } = {},
) {
  const transport = fakeTransport(script);
  const audit = new MemoryAuditSink();
  const sleeps: number[] = [];
  const client = createOpenRouterModelClient({
    jobId: opts.jobId ?? 'job-0001',
    config: openRouterTestConfig(opts.env),
    audit,
    transport: transport.fetch,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    random: () => 0.5,
    now: () => new Date('2026-12-04T10:00:00Z'),
  });
  return { client, audit, requests: transport.requests, sleeps };
}
