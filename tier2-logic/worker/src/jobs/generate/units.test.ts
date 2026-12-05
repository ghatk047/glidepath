import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AiNotConfiguredError, FIXTURE_MODEL, generateModelStep, GenerateFixture, MemoryAuditSink } from '@glidepath/ai';
import { describe, expect, it } from 'vitest';
import { defaultRegistry } from '../../runtime';
import { asModelConfig } from '../ai/deps';
import { secretsOf } from '../ai/redact';
import '../../handlers';
import {
  fixtureEnabled,
  GENERATE_FIXTURE,
  GENERATE_FIXTURES,
  generateFixtureFor,
  generateModelFromEnv,
  mailerFromEnv,
  MAX_STEP_DELAY_MS,
  stepDelayMs,
} from './deps';
import { safeReason } from './run';
import { GENERATE_QUEUE_SETTINGS, QUEUE_GENERATE } from './types';

const here = dirname(fileURLToPath(import.meta.url));
const job = { jobId: 'job-0001', audit: new MemoryAuditSink() };
const OR_KEY = 'sk-or-test-0000-never-sent-anywhere';

describe('ONB-02 tenant.generate wiring', () => {
  it('registers tenant.generate (family tenant) with no automatic retries and a long expiry', () => {
    const reg = defaultRegistry.get(QUEUE_GENERATE);
    expect(reg).toBeDefined();
    expect(reg!.settings).toEqual(GENERATE_QUEUE_SETTINGS);
    expect(reg!.settings.retryLimit).toBe(0);
    expect(reg!.settings.expireInSeconds).toBeGreaterThanOrEqual(30 * 60);
    expect(defaultRegistry.queues()).toContain('ai.reconfig');
  });

  it('GENERATE_FIXTURE=1 replays the fixture (even with a key); otherwise the provider; neither fails fast naming the key', async () => {
    expect(fixtureEnabled({ GENERATE_FIXTURE: '1' })).toBe(true);
    expect(fixtureEnabled({ GENERATE_FIXTURE: '0' })).toBe(false);
    expect(fixtureEnabled({})).toBe(false);

    const fixture = generateModelFromEnv({ GENERATE_FIXTURE: '1', OPENROUTER_API_KEY: OR_KEY }, job);
    expect(fixture.source).toBe('fixture');
    const run = await fixture.client.run(generateModelStep('profile'), {} as never);
    expect(run.model).toBe(FIXTURE_MODEL);

    expect(generateModelFromEnv({ OPENROUTER_API_KEY: OR_KEY }, job).source).toBe('provider');
    expect(generateModelFromEnv({ AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-test-0000' }, job).source).toBe('provider');
    expect(() => generateModelFromEnv({}, job)).toThrow(AiNotConfiguredError);
    expect(() => generateModelFromEnv({}, job)).toThrow(/OPENROUTER_API_KEY/);
    expect(() => generateModelFromEnv({ AI_PROVIDER: 'anthropic' }, job)).toThrow(/ANTHROPIC_API_KEY/);
  });

  it('the bundled fixture is the fictional Example Energy draft', () => {
    const f = GenerateFixture.parse(GENERATE_FIXTURE);
    expect(f.request.tenant.name).toBe('Example Energy');
    expect(f.note).toMatch(/FICTIONAL/);
  });

  it('fixture mode picks the sample draft by company (name, then slug), else the fictional one; all fixtures are bundled', async () => {
    const names = GENERATE_FIXTURES.map((f) => GenerateFixture.parse(f).request.tenant.name);
    expect(names).toEqual(['BP', 'United Airlines', 'Example Energy']);
    const nameOf = (tenant: { slug: string; name: string }) => GenerateFixture.parse(generateFixtureFor({ tenant })).request.tenant.name;
    expect(nameOf({ slug: 'bp', name: 'BP' })).toBe('BP');
    expect(nameOf({ slug: 'british-petroleum', name: 'British Petroleum' })).toBe('BP');
    expect(nameOf({ slug: 'united-airlines', name: 'United Airlines' })).toBe('United Airlines');
    expect(nameOf({ slug: 'ua', name: 'United' })).toBe('United Airlines');
    expect(nameOf({ slug: 'acme', name: 'Acme Energy' })).toBe('Example Energy');
    expect(GenerateFixture.parse(generateFixtureFor(undefined)).request.tenant.name).toBe('Example Energy');

    // The model of a job replays the selected draft: BP's research step answers with BP's facts and its sources.
    const { client } = generateModelFromEnv({ GENERATE_FIXTURE: '1' }, { ...job, request: { tenant: { slug: 'bp', name: 'BP p.l.c.' } } });
    const run = await client.run(generateModelStep('profile'), {} as never);
    expect(run.output.facts.facts.map((f) => f.id)).toContain('f-sales');
    expect(run.sources.length).toBeGreaterThan(0);
    const fallback = await generateModelFromEnv({ GENERATE_FIXTURE: '1' }, job).client.run(generateModelStep('profile'), {} as never);
    expect(fallback.output.tenant.tenant!.name).toBe('Example Energy');
  });

  it('GENERATE_STEP_DELAY_MS: default 0, whole milliseconds, capped', () => {
    expect(stepDelayMs({})).toBe(0);
    expect(stepDelayMs({ GENERATE_STEP_DELAY_MS: '1500' })).toBe(1500);
    expect(stepDelayMs({ GENERATE_STEP_DELAY_MS: '99999999' })).toBe(MAX_STEP_DELAY_MS);
    expect(() => stepDelayMs({ GENERATE_STEP_DELAY_MS: '1.5s' })).toThrow(/whole number/);
  });

  it('the log mail provider logs template, recipient and subject, never the link; smtp sends when SMTP_URL is set', async () => {
    const lines: Record<string, unknown>[] = [];
    const mailer = mailerFromEnv({ MAIL_PROVIDER: 'log' }, (msg, fields) => void lines.push({ msg, ...fields }));
    await mailer!.sendTenantReady({ to: 'owner@example.com', tenantName: 'Example Energy', link: 'https://x.example/t/ee?secret' });
    expect(lines).toEqual([{ msg: 'mail (log provider)', template: 'tenant-ready', to: 'owner@example.com', subject: 'Example Energy is ready on Glidepath' }]);
    expect(JSON.stringify(lines)).not.toContain('secret');
    expect(mailerFromEnv({})).toBeNull();
    expect(mailerFromEnv({ MAIL_PROVIDER: 'smtp', SMTP_URL: 'smtp://mail:1025' })).not.toBeNull();
    expect(mailerFromEnv({ MAIL_PROVIDER: 'memory' })).toBeNull();
  });

  it('failure reasons are one line, bounded and scrubbed of every provider key', () => {
    const secrets = secretsOf({ OPENROUTER_API_KEY: OR_KEY, ANTHROPIC_API_KEY: 'sk-ant-other' });
    expect(secrets).toEqual([OR_KEY, 'sk-ant-other']);
    expect(safeReason(`401 for ${OR_KEY}\n  and sk-ant-other`, secrets)).toBe('401 for [redacted] and [redacted]');
    expect(safeReason('x'.repeat(1000), secrets).length).toBeLessThanOrEqual(300);
    expect(safeReason('   ', secrets)).toBe('failed');
  });

  it('plain Anthropic settings are the anthropic provider (the reconfig path keeps working with AI_PROVIDER=anthropic)', () => {
    const cfg = { apiKey: 'k', baseURL: undefined, models: { primary: 'claude-opus-5-5', light: 'claude-sonnet-5-5' } } as never;
    expect(asModelConfig(cfg)).toMatchObject({ provider: 'anthropic', models: { primary: 'claude-opus-5-5' } });
  });

  it('no source of the job reads or prints the key', () => {
    const offenders: string[] = [];
    for (const name of readdirSync(here).filter((n) => n.endsWith('.ts') && !n.endsWith('.test.ts'))) {
      const src = readFileSync(join(here, name), 'utf8');
      if (/\.apiKey\b|process\.env\.(OPENROUTER|ANTHROPIC)/.test(src)) offenders.push(`${name}: reads the key`);
      if (/console\.(log|info|warn|error|debug)/.test(src)) offenders.push(`${name}: prints`);
    }
    expect(offenders).toEqual([]);
  });
});
