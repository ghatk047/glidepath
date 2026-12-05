import { OnboardingResult, Problem } from '@glidepath/api-contract';
import { listMyMemberships, withUser } from '@glidepath/data-access';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_AUTH_LINK_MAX_PER_IP,
  DEFAULT_AUTH_LINK_WINDOW_MIN,
  DEFAULT_ONBOARDING_CREATE_MAX,
  DEFAULT_ONBOARDING_CREATE_WINDOW_MIN,
  loadConfig,
} from '../../app/config';
import { AUTH_SECRET } from '../../app/testing/fixtures';
import { memoryMailer } from '../../auth/mailer';
import { NOBODY, OWNER, startAuthHarness } from '../../auth/testing/harness';
import type { AuthHarness, Browser } from '../../auth/testing/harness';
import { createIndustryDetector, loadKeywordTable } from './index';
import type { OnboardingDeps } from './index';

/**
 * TEN-04 abuse limits, in-process: tenant creation per user (`POST /api/onboarding`, each one an LLM brew) and sign-in
 * links per client address (`POST /api/auth/magic-link`, each one a mail). Small limits here; the defaults come from
 * ONBOARDING_CREATE_MAX / ONBOARDING_CREATE_WINDOW_MIN and AUTH_LINK_MAX_PER_IP / AUTH_LINK_WINDOW_MIN.
 */

const WINDOW_MS = 60 * 60_000;
const LINK_MAX = 4;
let at = new Date('2026-12-04T10:00:00.000Z');
const jobs = { startGenerate: () => Promise.resolve('boss-1') };
const deps: OnboardingDeps = {
  jobs,
  mailer: memoryMailer(),
  detector: createIndustryDetector({ keywords: () => loadKeywordTable(), model: null }),
  publicOrigin: null,
  inviteTtlDays: 7,
  generateStaleMin: 45,
  createLimit: { max: 2, windowMs: WINDOW_MS },
  now: () => at,
};

let h: AuthHarness;
const who: Record<string, Browser> = {};

beforeAll(async () => {
  h = await startAuthHarness({ env: { AUTH_LINK_MAX_PER_IP: String(LINK_MAX), AUTH_LINK_WINDOW_MIN: '10' }, app: { onboarding: deps } });
  // two of the LINK_MAX sign-in links of this (shared, header-less) client address
  who.nobody = await h.login(NOBODY.email);
  who.owner = await h.login(OWNER.email);
}, 120_000);

afterAll(async () => {
  await h?.close();
});

const create = (b: Browser, companyName: string) =>
  h.app.request('/api/onboarding', {
    method: 'POST',
    headers: h.headers(b, { 'content-type': 'application/json' }),
    body: JSON.stringify({ clientType: 'airline', companyName, industry: 'Passenger airline', answers: {}, invites: [] }),
  });

describe('POST /api/onboarding is limited per user (TEN-04)', () => {
  it('a user gets createLimit creations per window, then 429 with Retry-After; an invalid body does not count; another user is not affected', async () => {
    const bad = await h.app.request('/api/onboarding', {
      method: 'POST',
      headers: h.headers(who.nobody, { 'content-type': 'application/json' }),
      body: JSON.stringify({ clientType: 'spaceship' }),
    });
    expect(bad.status).toBe(422);
    for (const name of ['Limit One Air', 'Limit Two Air']) {
      const res = await create(who.nobody!, name);
      expect(res.status, await res.clone().text()).toBe(201);
      OnboardingResult.parse(await res.json());
    }
    const third = await create(who.nobody!, 'Limit Three Air');
    expect(third.status).toBe(429);
    expect(Number(third.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(Problem.parse(await third.json())).toMatchObject({ status: 429 });
    // nothing was created by the refused request: the user owns the two tenants only
    const mine = await withUser(h.db.db, NOBODY.id, (tx) => listMyMemberships(tx));
    expect(mine.map((m) => m.tenant.slug).sort()).toEqual(['limit-one-air', 'limit-two-air']);
    expect((await create(who.owner!, 'Other User Air')).status).toBe(201);
  });

  it('after the window the user may create again', async () => {
    at = new Date(at.getTime() + WINDOW_MS + 1_000);
    expect((await create(who.nobody!, 'Limit Four Air')).status).toBe(201);
  });
});

describe('POST /api/auth/magic-link is limited per client address (TEN-04)', () => {
  const ask = (email: string, extra: Record<string, string> = {}) =>
    h.app.request('/api/auth/magic-link', { method: 'POST', headers: h.headers(undefined, { 'content-type': 'application/json', ...extra }), body: JSON.stringify({ email }) });

  it('AUTH_LINK_MAX_PER_IP links per window from one address, then the same 429 whatever the address asked for; another address is not affected', async () => {
    // the two sign-ins above used two of this address's links
    for (let i = 2; i < LINK_MAX; i++) expect((await ask(NOBODY.email)).status).toBe(202);
    const known = await ask(NOBODY.email);
    const unknown = await ask('nobody-here@example.test');
    for (const res of [known, unknown]) {
      expect(res.status).toBe(429);
      expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    }
    const strip = (t: string) => t.replace(/"instance":"[^"]*"/, '');
    expect(strip(await known.text())).toBe(strip(await unknown.text()));
    expect((await ask(NOBODY.email, { 'cf-connecting-ip': '203.0.113.9' })).status).toBe(202);
  });

  it('after the window the address may ask again', async () => {
    h.clock.set(new Date(Date.now() + 11 * 60_000));
    try {
      expect((await ask(NOBODY.email)).status).toBe(202);
    } finally {
      h.clock.set(null);
    }
  });
});

describe('the limits are configurable, with defaults', () => {
  it('ONBOARDING_CREATE_* and AUTH_LINK_* parse from the environment and default when unset', () => {
    const base = { DATABASE_URL: 'postgres://x@127.0.0.1:1/x', AUTH_SECRET };
    expect(loadConfig(base)).toMatchObject({
      ONBOARDING_CREATE_MAX: DEFAULT_ONBOARDING_CREATE_MAX,
      ONBOARDING_CREATE_WINDOW_MIN: DEFAULT_ONBOARDING_CREATE_WINDOW_MIN,
      AUTH_LINK_MAX_PER_IP: DEFAULT_AUTH_LINK_MAX_PER_IP,
      AUTH_LINK_WINDOW_MIN: DEFAULT_AUTH_LINK_WINDOW_MIN,
    });
    expect(loadConfig({ ...base, ONBOARDING_CREATE_MAX: '3', ONBOARDING_CREATE_WINDOW_MIN: '30', AUTH_LINK_MAX_PER_IP: '7', AUTH_LINK_WINDOW_MIN: '5' })).toMatchObject({
      ONBOARDING_CREATE_MAX: 3,
      ONBOARDING_CREATE_WINDOW_MIN: 30,
      AUTH_LINK_MAX_PER_IP: 7,
      AUTH_LINK_WINDOW_MIN: 5,
    });
    expect(() => loadConfig({ ...base, ONBOARDING_CREATE_MAX: '0' })).toThrow(/ONBOARDING_CREATE_MAX must be at least 1/);
  });
});
