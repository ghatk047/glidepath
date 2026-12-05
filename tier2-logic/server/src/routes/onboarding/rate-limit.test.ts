import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../app/config';
import { AUTH_SECRET } from '../../app/testing/fixtures';
import { authSettingsFrom } from '../../auth/settings';
import { createRateLimiter } from './rate-limit';

describe('createRateLimiter (signed-out detect)', () => {
  it('allows max per window and key, then answers the seconds left; a new window starts afresh', () => {
    let t = 0;
    const l = createRateLimiter({ max: 2, windowMs: 60_000, now: () => t });
    expect([l.take('a'), l.take('a')]).toEqual([0, 0]);
    expect(l.take('a')).toBe(60);
    expect(l.take('b')).toBe(0);
    t = 45_500;
    expect(l.take('a')).toBe(15);
    t = 60_000;
    expect(l.take('a')).toBe(0);
  });

  it('holds a bounded number of keys: expired windows go first, then the oldest', () => {
    let t = 0;
    const l = createRateLimiter({ max: 1, windowMs: 1_000, maxKeys: 3, now: () => t });
    for (const k of ['a', 'b', 'c']) l.take(k);
    t = 500;
    l.take('d');
    expect(l.size).toBe(3);
    t = 2_000;
    l.take('e');
    expect(l.size).toBe(1);
  });
});

describe('AUTH_OPEN_SIGNUP', () => {
  const base = { DATABASE_URL: 'postgres://u@localhost/db', AUTH_SECRET };
  it('is off by default and on for 1, true, yes, on (any case); anything else is a start-up error', () => {
    expect(loadConfig(base).AUTH_OPEN_SIGNUP).toBe(false);
    expect(loadConfig({ ...base, AUTH_OPEN_SIGNUP: '' }).AUTH_OPEN_SIGNUP).toBe(false);
    for (const v of ['1', 'true', 'YES', 'On']) expect(loadConfig({ ...base, AUTH_OPEN_SIGNUP: v }).AUTH_OPEN_SIGNUP).toBe(true);
    for (const v of ['0', 'false', 'no', 'off']) expect(loadConfig({ ...base, AUTH_OPEN_SIGNUP: v }).AUTH_OPEN_SIGNUP).toBe(false);
    expect(() => loadConfig({ ...base, AUTH_OPEN_SIGNUP: 'maybe' })).toThrow(/AUTH_OPEN_SIGNUP/);
    expect(authSettingsFrom(loadConfig({ ...base, AUTH_OPEN_SIGNUP: '1' })).openSignup).toBe(true);
  });
});
