import { describe, expect, it } from 'vitest';
import { ASK_NOT_CONFIGURED_HINT, askAvailability } from './availability';

describe('askAvailability', () => {
  it('claude-cli with a token (or the worker marker) is available', () => {
    expect(askAvailability({ CLAUDE_CODE_OAUTH_TOKEN: 'tok' })).toEqual({ available: true, provider: 'claude-cli', hint: null, fixture: false });
    expect(askAvailability({ ASK_CLAUDE_TOKEN_SET: '1' }).available).toBe(true);
  });
  it('no token is unavailable with the hint', () => {
    expect(askAvailability({})).toEqual({ available: false, provider: 'claude-cli', hint: ASK_NOT_CONFIGURED_HINT, fixture: false });
  });
  it('openrouter needs its key or marker', () => {
    expect(askAvailability({ AI_PROVIDER: 'openrouter' }).available).toBe(false);
    expect(askAvailability({ AI_PROVIDER: 'openrouter', ASK_OPENROUTER_KEY_SET: '1' })).toMatchObject({ available: true, provider: 'openrouter' });
  });
  it('a paid Anthropic key is never a way to run an ask', () => {
    const a = askAvailability({ AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-api-x' });
    expect(a).toMatchObject({ available: false, provider: null });
    expect(a.hint).toMatch(/not on an Anthropic API key/);
  });
  it('recorded replies are available with no sign-in', () => {
    expect(askAvailability({ AI_ASK_FIXTURES: '1' })).toEqual({ available: true, provider: null, hint: null, fixture: true });
  });
});
