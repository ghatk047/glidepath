import { IndustryDetectResponse, MeResponse, Problem } from '@glidepath/api-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AUTH_SECRET } from '../app/testing/fixtures';
import { memoryMailer } from './mailer';
import type { TenantJobs } from '../compose/tenant-jobs';
import { createIndustryDetector, loadKeywordTable } from '../routes/onboarding';
import type { OnboardingDeps } from '../routes/onboarding';
import { deriveKeys, hashLinkToken, newSecret } from './crypto';
import { INVALID_LINK_REDIRECT, SIGNED_IN_REDIRECT } from './routes';
import { MAX_LIVE_LINKS_PER_ADDRESS } from './service';
import { OWNER, PUBLIC_BASE_URL, cookiesOf, startAuthHarness } from './testing/harness';
import type { AuthHarness } from './testing/harness';

/**
 * Open sign-up (TEN-03, AUTH_OPEN_SIGNUP): a new visitor asks for a link with an address that has no account; the
 * account is created when the link is followed (access_provision_user), never when it is asked for. Industry detect
 * answers signed-out visitors from the keyword table only (no model call), rate-limited per address.
 */

const jobs: TenantJobs = { startGenerate: () => Promise.resolve('boss-1') };
let modelCalls = 0;
const detector = createIndustryDetector({
  keywords: () => loadKeywordTable(),
  model: () => {
    modelCalls += 1;
    throw new Error('no model in tests');
  },
});
const onboarding: OnboardingDeps = {
  jobs, mailer: memoryMailer(), detector, publicOrigin: PUBLIC_BASE_URL, inviteTtlDays: 7, generateStaleMin: 45,
  openSignup: true, detectLimit: { max: 2, windowMs: 60_000 },
};

let on: AuthHarness;
let off: AuthHarness;

const users = async (h: AuthHarness, email: string): Promise<number> =>
  Number((await h.test.query('select count(*) as n from app_user where email = $1', [email])).rows[0]?.n);

beforeAll(async () => {
  on = await startAuthHarness({ env: { AUTH_OPEN_SIGNUP: 'true' }, app: { onboarding } });
  off = await startAuthHarness({ app: { onboarding: { ...onboarding, openSignup: false } } });
}, 180_000);

afterAll(async () => {
  await on?.close();
  await off?.close();
});

describe('open sign-up by magic link (AUTH_OPEN_SIGNUP on)', () => {
  it('a new address gets a link; the account exists only once the link is followed, and that signs the visitor in', async () => {
    const email = 'new.visitor@example.test';
    expect(on.auth.settings.openSignup).toBe(true);
    const { link, mail } = await on.mailLink(email);
    expect(mail.to).toEqual([email]);
    expect(await users(on, email)).toBe(0);
    const token = (await on.test.query<{ user_id: string | null }>('select user_id from auth_token where email = $1', [email])).rows;
    expect(token).toEqual([{ user_id: null }]);

    const res = await on.follow(link);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(SIGNED_IN_REDIRECT);
    expect(await users(on, email)).toBe(1);
    const jar = cookiesOf(res);
    const cookie = [...jar].map(([k, v]) => `${k}=${encodeURIComponent(v.value)}`).join('; ');
    const me = await on.app.request('/api/me', { headers: { cookie } });
    expect(me.status).toBe(200);
    expect(MeResponse.parse(await me.json()).user.email).toBe(email);
    // the link was single use; signing in again works for the account that now exists
    expect((await on.follow(link)).headers.get('location')).toBe(INVALID_LINK_REDIRECT);
    expect((await on.follow((await on.mailLink(email)).link)).headers.get('location')).toBe(SIGNED_IN_REDIRECT);
    expect(await users(on, email)).toBe(1);
  });

  it('a mistyped address that never follows its link creates nobody', async () => {
    const email = 'nwe.visitor@example.test';
    await on.mailLink(email);
    expect(await users(on, email)).toBe(0);
  });

  it('a known address still signs in as itself', async () => {
    const { link } = await on.mailLink(OWNER.email);
    expect((await on.follow(link)).headers.get('location')).toBe(SIGNED_IN_REDIRECT);
    expect(await users(on, OWNER.email)).toBe(1);
  });

  it(`the live-link limit (${MAX_LIVE_LINKS_PER_ADDRESS}) holds for new addresses too`, async () => {
    const email = 'flood@example.test';
    for (let i = 0; i < MAX_LIVE_LINKS_PER_ADDRESS + 2; i++) expect((await on.requestLink(email)).status).toBe(202);
    await on.auth.idle();
    const live = Number((await on.test.query('select count(*) as n from auth_token where email = $1 and consumed_at is null', [email])).rows[0]?.n);
    expect(live).toBe(MAX_LIVE_LINKS_PER_ADDRESS);
    expect(await users(on, email)).toBe(0);
  });
});

describe('open sign-up off (the default)', () => {
  it('an unknown address gets no mail and no token', async () => {
    const email = 'stranger@example.test';
    expect(off.auth.settings.openSignup).toBe(false);
    const before = off.sink.countTo(email);
    expect((await off.requestLink(email)).status).toBe(202);
    await off.auth.idle();
    expect(off.sink.countTo(email)).toBe(before);
    expect(Number((await off.test.query('select count(*) as n from auth_token where email = $1', [email])).rows[0]?.n)).toBe(0);
  });

  it('a sign-up link issued while it was on no longer works once it is off', async () => {
    const email = 'late@example.test';
    const token = newSecret();
    await off.test.query(
      `insert into auth_token (token_hash, email, user_id, expires_at) values ($1, $2, null, now() + interval '10 minutes')`,
      [hashLinkToken(deriveKeys(AUTH_SECRET), token), email],
    );
    const res = await off.follow(`/api/auth/callback?token=${token}`);
    expect(res.headers.get('location')).toBe(INVALID_LINK_REDIRECT);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(await users(off, email)).toBe(0);
  });
});

describe('POST /api/onboarding/detect for signed-out visitors', () => {
  const detect = (h: AuthHarness, body: unknown, headers: Record<string, string> = {}) =>
    h.app.request('/api/onboarding/detect', { method: 'POST', headers: { origin: h.origin, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

  it('answers from the keyword table without a model call; a signed-in user still gets the model first', async () => {
    modelCalls = 0;
    const res = await detect(on, { companyName: 'Delta Air Lines' }, { 'cf-connecting-ip': '198.51.100.7' });
    expect(res.status).toBe(200);
    expect(IndustryDetectResponse.parse(await res.json())).toMatchObject({ clientType: 'airline', source: 'keywords' });
    expect(modelCalls).toBe(0);
    const signedIn = await on.login(OWNER.email);
    const mine = await on.app.request('/api/onboarding/detect', {
      method: 'POST', headers: on.headers(signedIn, { 'content-type': 'application/json' }), body: JSON.stringify({ companyName: 'Delta Air Lines' }),
    });
    expect(mine.status).toBe(200);
    expect(modelCalls).toBe(1);
  });

  it('is rate-limited per address: 429 with Retry-After past the limit, other addresses unaffected', async () => {
    const ip = { 'cf-connecting-ip': '203.0.113.9' };
    expect((await detect(on, { companyName: 'First National Bank' }, ip)).status).toBe(200);
    expect((await detect(on, { companyName: 'First National Bank' }, ip)).status).toBe(200);
    const third = await detect(on, { companyName: 'First National Bank' }, ip);
    expect(third.status).toBe(429);
    expect(Number(third.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(Problem.parse(await third.json()).status).toBe(429);
    expect((await detect(on, { companyName: 'First National Bank' }, { 'x-forwarded-for': '192.0.2.1, 192.0.2.44' })).status).toBe(200);
  });

  it('without open sign-up it needs a session', async () => {
    expect((await detect(off, { companyName: 'Delta Air Lines' })).status).toBe(401);
  });
});
