import { describe, expect, it } from 'vitest';
import {
  AiConfigError,
  AiNotConfiguredError,
  DEFAULT_MAX_OUTPUT_TOKENS,
  DEFAULT_OPENROUTER_BASE_URL,
  DEFAULT_OPENROUTER_LIGHT_MODEL,
  DEFAULT_OPENROUTER_MODEL,
  DEFAULT_RETRY_ATTEMPTS,
  DEFAULT_RETRY_BASE_MS,
  DEFAULT_RETRY_MAX_MS,
  loadAiConfig,
  loadModelConfig,
  requireModelConfig,
  resolveAiSetup,
} from './config';

const OR_KEY = 'sk-or-test-secret-value';
const AN_KEY = 'sk-ant-test-secret-value';

describe('ONB-01 provider selection: AI_PROVIDER=openrouter|anthropic, default openrouter', () => {
  it('with no key at all: does not throw, provider openrouter, aiConfigured false naming OPENROUTER_API_KEY', () => {
    expect(resolveAiSetup({})).toEqual({
      aiConfigured: false,
      provider: 'openrouter',
      missing: 'OPENROUTER_API_KEY',
    });
    expect(resolveAiSetup({ OPENROUTER_API_KEY: '   ', AI_PROVIDER: '' }).aiConfigured).toBe(false);
  });

  it('openrouter with a key: defaults for base URL, models, tokens and retries; ANTHROPIC_API_KEY not required', () => {
    const s = resolveAiSetup({ OPENROUTER_API_KEY: ` ${OR_KEY} ` });
    expect(s).toEqual({
      aiConfigured: true,
      provider: 'openrouter',
      config: {
        provider: 'openrouter',
        apiKey: OR_KEY,
        baseURL: DEFAULT_OPENROUTER_BASE_URL,
        models: { primary: DEFAULT_OPENROUTER_MODEL, light: DEFAULT_OPENROUTER_LIGHT_MODEL },
        maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
        retry: { attempts: DEFAULT_RETRY_ATTEMPTS, baseMs: DEFAULT_RETRY_BASE_MS, maxMs: DEFAULT_RETRY_MAX_MS },
        app: { url: undefined, title: 'Glidepath' },
      },
    });
    expect(DEFAULT_OPENROUTER_BASE_URL).toBe('https://openrouter.ai/api/v1');
  });

  it('reads OPENROUTER_MODEL, OPENROUTER_MODEL_LIGHT, OPENROUTER_BASE_URL and shared AI_* settings', () => {
    const c = loadModelConfig({
      AI_PROVIDER: 'OpenRouter',
      OPENROUTER_API_KEY: OR_KEY,
      OPENROUTER_MODEL: 'openai/gpt-6.2-sol',
      OPENROUTER_MODEL_LIGHT: 'google/gemini-4-hydrogen:online',
      OPENROUTER_BASE_URL: 'https://gateway.internal.example/api/v1',
      OPENROUTER_APP_URL: 'https://glidepath.example.test',
      OPENROUTER_APP_TITLE: 'Glidepath next',
      AI_MAX_OUTPUT_TOKENS: '32000',
      AI_RETRY_ATTEMPTS: '2',
    });
    expect(c.provider).toBe('openrouter');
    if (c.provider !== 'openrouter') return;
    expect(c.models).toEqual({ primary: 'openai/gpt-6.2-sol', light: 'google/gemini-4-hydrogen:online' });
    expect(c.baseURL).toBe('https://gateway.internal.example/api/v1');
    expect(c.app).toEqual({ url: 'https://glidepath.example.test', title: 'Glidepath next' });
    expect(c.maxOutputTokens).toBe(32000);
    expect(c.retry.attempts).toBe(2);
  });

  it('anthropic: needs ANTHROPIC_API_KEY and keeps the existing loader output', () => {
    expect(resolveAiSetup({ AI_PROVIDER: 'anthropic', OPENROUTER_API_KEY: OR_KEY })).toEqual({
      aiConfigured: false,
      provider: 'anthropic',
      missing: 'ANTHROPIC_API_KEY',
    });
    const env = { AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: AN_KEY, AI_MODEL: 'claude-opus-5' };
    expect(loadModelConfig(env)).toEqual({ ...loadAiConfig(env), provider: 'anthropic' });
  });

  it('an Anthropic key alone does not switch the provider: openrouter stays the default', () => {
    expect(resolveAiSetup({ ANTHROPIC_API_KEY: AN_KEY })).toMatchObject({
      aiConfigured: false,
      provider: 'openrouter',
      missing: 'OPENROUTER_API_KEY',
    });
  });

  it('requireModelConfig / loadModelConfig throw AiNotConfiguredError naming the variable only', () => {
    expect(() => requireModelConfig(resolveAiSetup({}))).toThrow(AiNotConfiguredError);
    try {
      loadModelConfig({ AI_PROVIDER: 'anthropic', OPENROUTER_API_KEY: OR_KEY });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(AiConfigError);
      expect(e).toMatchObject({ code: 'ai_not_configured', provider: 'anthropic', variable: 'ANTHROPIC_API_KEY' });
      expect(String(e)).toMatch(/ANTHROPIC_API_KEY is not set/);
      expect(String(e)).not.toContain(OR_KEY);
    }
  });

  it('malformed values throw AiConfigError naming variables, never echoing values or the key', () => {
    try {
      resolveAiSetup({
        AI_PROVIDER: 'claude-direct',
        OPENROUTER_API_KEY: OR_KEY,
        OPENROUTER_MODEL: 'Bad Model!',
        OPENROUTER_BASE_URL: 'not a url',
        AI_RETRY_ATTEMPTS: 'many',
      });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(AiConfigError);
      expect(e).not.toBeInstanceOf(AiNotConfiguredError);
      const text = `${String(e)} ${JSON.stringify((e as AiConfigError).problems)}`;
      for (const name of ['AI_PROVIDER', 'OPENROUTER_MODEL', 'OPENROUTER_BASE_URL', 'AI_RETRY_ATTEMPTS'])
        expect(text).toMatch(name);
      for (const value of [OR_KEY, 'claude-direct', 'Bad Model!', 'not a url', 'many']) expect(text).not.toContain(value);
    }
  });

  it('rejects an Anthropic-style id in OPENROUTER_MODEL (needs vendor/model)', () => {
    expect(() => resolveAiSetup({ OPENROUTER_API_KEY: OR_KEY, OPENROUTER_MODEL: 'claude-opus-5-5' })).toThrow(
      /OPENROUTER_MODEL must be an OpenRouter model slug/,
    );
  });

  it('the existing Anthropic loader is unchanged: still requires ANTHROPIC_API_KEY', () => {
    expect(() => loadAiConfig({ OPENROUTER_API_KEY: OR_KEY })).toThrow(/ANTHROPIC_API_KEY is required/);
  });
});
