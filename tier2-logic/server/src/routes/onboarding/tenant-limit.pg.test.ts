import { OnboardingResult, Problem, problemTypes } from '@glidepath/api-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_ONBOARDING_MAX_TENANTS_PER_USER, loadConfig } from '../../app/config';
import { AUTH_SECRET } from '../../app/testing/fixtures';
import { memoryMailer } from '../../auth/mailer';
import { DEMO, EDITOR, NOBODY, OWNER, startAuthHarness } from '../../auth/testing/harness';
import type { AuthHarness, Browser } from '../../auth/testing/harness';
import { createIndustryDetector, loadKeywordTable } from './index';
import type { OnboardingDeps } from './index';

/**
 * Each login may create ONBOARDING_MAX_TENANTS_PER_USER companies in all, counted in tier 2 from tenant.created_by
 * (manual migration 0020, any lifecycle: the brews here stay `brewing`). Platform administrators are exempt.
 */

const CONTACT = 'admin@example.test';
const deps: OnboardingDeps = {
  jobs: { startGenerate: () => Promise.resolve('boss-1') },
  mailer: memoryMailer(),
  detector: createIndustryDetector({ keywords: () => loadKeywordTable(), model: null }),
  publicOrigin: null,
  inviteTtlDays: 7,
  generateStaleMin: 45,
  tenantLimit: { maxPerUser: 1, contactEmail: CONTACT, exemptEmails: [OWNER.email] },
};

let h: AuthHarness;
const who: Record<string, Browser> = {};

beforeAll(async () => {
  h = await startAuthHarness({ app: { onboarding: deps } });
  who.nobody = await h.login(NOBODY.email);
  who.editor = await h.login(EDITOR.email);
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

describe('POST /api/onboarding: one company per login', () => {
  it('the first is created, the second is 403 tenantLimit with the cap and the contact address; another login is not affected', async () => {
    const first = await create(who.nobody!, 'Quota One Air');
    expect(first.status, await first.clone().text()).toBe(201);
    OnboardingResult.parse(await first.json());

    const second = await create(who.nobody!, 'Quota Two Air');
    expect(second.status).toBe(403);
    expect(Problem.parse(await second.json())).toMatchObject({
      type: problemTypes.tenantLimit,
      status: 403,
      limit: 1,
      contactEmail: CONTACT,
      detail: 'You can create at most 1 company. If you need more, please contact the admin.',
    });
    // nothing was created or half-created by the refused request: its slug is free
    expect((await create(who.editor!, 'Quota Two Air')).status).toBe(201);
  });

  it('two parallel requests of one login create one company (the count is serialised per user)', async () => {
    const racer = await h.login(DEMO.email);
    const [a, b] = await Promise.all([create(racer, 'Race A Air'), create(racer, 'Race B Air')]);
    expect([a.status, b.status].sort()).toEqual([201, 403]);
  });

  it('a platform administrator is exempt', async () => {
    for (const name of ['Admin One Air', 'Admin Two Air', 'Admin Three Air']) {
      const res = await create(who.owner!, name);
      expect(res.status, await res.clone().text()).toBe(201);
    }
  });
});

describe('the cap is configurable, with a default of one', () => {
  it('ONBOARDING_MAX_TENANTS_PER_USER and ONBOARDING_CONTACT_EMAIL parse from the environment', () => {
    const base = { DATABASE_URL: 'postgres://x@127.0.0.1:1/x', AUTH_SECRET };
    expect(loadConfig(base)).toMatchObject({ ONBOARDING_MAX_TENANTS_PER_USER: DEFAULT_ONBOARDING_MAX_TENANTS_PER_USER, ONBOARDING_CONTACT_EMAIL: '' });
    expect(DEFAULT_ONBOARDING_MAX_TENANTS_PER_USER).toBe(1);
    expect(loadConfig({ ...base, ONBOARDING_MAX_TENANTS_PER_USER: '3', ONBOARDING_CONTACT_EMAIL: ' Help@Example.com ' })).toMatchObject({
      ONBOARDING_MAX_TENANTS_PER_USER: 3,
      ONBOARDING_CONTACT_EMAIL: 'help@example.com',
    });
    expect(() => loadConfig({ ...base, ONBOARDING_CONTACT_EMAIL: 'not an address' })).toThrow(/ONBOARDING_CONTACT_EMAIL/);
  });
});
