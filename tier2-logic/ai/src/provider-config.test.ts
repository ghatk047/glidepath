import { describe, expect, it } from 'vitest';
import {
  AI_SECRET_ENV,
  AiConfigError,
  AiNotConfiguredError,
  CLAUDE_CLI_NOT_SIGNED_IN,
  DEFAULT_CLAUDE_CLI_LIGHT_MODEL,
  DEFAULT_CLAUDE_CLI_MAX_TURNS,
  DEFAULT_CLAUDE_CLI_MODEL,
  DEFAULT_CLAUDE_CLI_RETRY_ATTEMPTS,
  DEFAULT_CLAUDE_CLI_TIMEOUT_MS,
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

const OR = { AI_PROVIDER: 'openrouter' } as const;

describe('ONB-01 provider selection: AI_PROVIDER=claude-cli|openrouter|anthropic, default claude-cli', () => {
  it('with nothing set: does not throw, provider claude-cli, aiConfigured false naming CLAUDE_CODE_OAUTH_TOKEN', () => {
    expect(resolveAiSetup({})).toEqual({
      aiConfigured: false,
      provider: 'claude-cli',
      missing: 'CLAUDE_CODE_OAUTH_TOKEN',
    });
    expect(resolveAiSetup({ CLAUDE_CODE_OAUTH_TOKEN: '   ', AI_PROVIDER: '' }).aiConfigured).toBe(false);
  });

  it('openrouter with no key: aiConfigured false naming OPENROUTER_API_KEY', () => {
    expect(resolveAiSetup({ ...OR })).toEqual({ aiConfigured: false, provider: 'openrouter', missing: 'OPENROUTER_API_KEY' });
    expect(resolveAiSetup({ ...OR, OPENROUTER_API_KEY: '   ' }).aiConfigured).toBe(false);
  });

  it('openrouter with a key: defaults for base URL, models, tokens and retries; ANTHROPIC_API_KEY not required', () => {
    const s = resolveAiSetup({ ...OR, OPENROUTER_API_KEY: ` ${OR_KEY} ` });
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

  it('an API key alone does not switch the provider: claude-cli stays the default', () => {
    for (const env of [{ ANTHROPIC_API_KEY: AN_KEY }, { OPENROUTER_API_KEY: OR_KEY }])
      expect(resolveAiSetup(env)).toMatchObject({ aiConfigured: false, provider: 'claude-cli', missing: 'CLAUDE_CODE_OAUTH_TOKEN' });
  });

  it('requireModelConfig / loadModelConfig throw AiNotConfiguredError naming the variable only', () => {
    expect(() => requireModelConfig(resolveAiSetup({ ...OR }))).toThrow(AiNotConfiguredError);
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
    expect(() => resolveAiSetup({ ...OR, OPENROUTER_API_KEY: OR_KEY, OPENROUTER_MODEL: 'claude-opus-5-5' })).toThrow(
      /OPENROUTER_MODEL must be an OpenRouter model slug/,
    );
  });

  it('the existing Anthropic loader is unchanged: still requires ANTHROPIC_API_KEY', () => {
    expect(() => loadAiConfig({ OPENROUTER_API_KEY: OR_KEY })).toThrow(/ANTHROPIC_API_KEY is required/);
  });
});

describe('claude-cli provider: the Claude sign-in token from `claude setup-token` (uses your Claude plan; not an API key)', () => {
  const TOKEN = 'sk-ant-oat01-test-sign-in-token';

  it('with the token: defaults for models, timeout, max turns and two attempts', () => {
    expect(resolveAiSetup({ CLAUDE_CODE_OAUTH_TOKEN: ` ${TOKEN} ` })).toEqual({
      aiConfigured: true,
      provider: 'claude-cli',
      config: {
        provider: 'claude-cli',
        oauthToken: TOKEN,
        models: { primary: DEFAULT_CLAUDE_CLI_MODEL, light: DEFAULT_CLAUDE_CLI_LIGHT_MODEL },
        timeoutMs: DEFAULT_CLAUDE_CLI_TIMEOUT_MS,
        maxTurns: DEFAULT_CLAUDE_CLI_MAX_TURNS,
        retry: { attempts: DEFAULT_CLAUDE_CLI_RETRY_ATTEMPTS, baseMs: DEFAULT_RETRY_BASE_MS, maxMs: DEFAULT_RETRY_MAX_MS },
      },
    });
    expect([DEFAULT_CLAUDE_CLI_MODEL, DEFAULT_CLAUDE_CLI_LIGHT_MODEL]).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5']);
    expect(DEFAULT_CLAUDE_CLI_TIMEOUT_MS).toBe(15 * 60 * 1000);
  });

  it('reads CLAUDE_CLI_MODEL, CLAUDE_CLI_MODEL_LIGHT, CLAUDE_CLI_TIMEOUT_MS, CLAUDE_CLI_MAX_TURNS and AI_RETRY_ATTEMPTS', () => {
    const c = loadModelConfig({
      AI_PROVIDER: 'Claude-CLI',
      CLAUDE_CODE_OAUTH_TOKEN: TOKEN,
      CLAUDE_CLI_MODEL: 'opus',
      CLAUDE_CLI_MODEL_LIGHT: 'claude-haiku-5-5',
      CLAUDE_CLI_TIMEOUT_MS: '600000',
      CLAUDE_CLI_MAX_TURNS: '12',
      AI_RETRY_ATTEMPTS: '1',
    });
    expect(c).toMatchObject({ provider: 'claude-cli', models: { primary: 'opus', light: 'claude-haiku-5-5' }, timeoutMs: 600000, maxTurns: 12, retry: { attempts: 1 } });
  });

  it('no token: AiNotConfiguredError with the setup-token instruction, naming no value', () => {
    try {
      loadModelConfig({ OPENROUTER_API_KEY: OR_KEY });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(AiNotConfiguredError);
      expect(e).toMatchObject({ provider: 'claude-cli', variable: 'CLAUDE_CODE_OAUTH_TOKEN', hint: CLAUDE_CLI_NOT_SIGNED_IN });
      expect(String(e)).toContain('Claude CLI is not signed in: run `claude setup-token` and set CLAUDE_CODE_OAUTH_TOKEN');
      expect(String(e)).not.toContain(OR_KEY);
    }
  });

  it('malformed CLI settings throw naming the variable, never the token', () => {
    try {
      resolveAiSetup({ CLAUDE_CODE_OAUTH_TOKEN: TOKEN, CLAUDE_CLI_TIMEOUT_MS: '10', CLAUDE_CLI_MAX_TURNS: 'lots', CLAUDE_CLI_MODEL: 'Bad Model' });
      expect.unreachable();
    } catch (e) {
      const text = `${String(e)} ${JSON.stringify((e as AiConfigError).problems)}`;
      for (const name of ['CLAUDE_CLI_TIMEOUT_MS', 'CLAUDE_CLI_MAX_TURNS', 'CLAUDE_CLI_MODEL']) expect(text).toMatch(name);
      expect(text).not.toContain(TOKEN);
    }
  });

  it('the token is a secret to scrub, as the API keys are', () => {
    expect(AI_SECRET_ENV).toEqual(['OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']);
  });
});
