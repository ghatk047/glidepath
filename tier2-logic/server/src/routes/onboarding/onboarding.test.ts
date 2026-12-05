import { ClientType, IndustryDetectResponse } from '@glidepath/api-contract';
import type { TenantLifecycleRecord } from '@glidepath/data-access';
import type { ModelClient, StepRun } from '@glidepath/ai';
import { describe, expect, it } from 'vitest';
import { DEFAULT_GENERATE_ETA_MIN, DEFAULT_GENERATE_STALE_MIN, DEFAULT_INVITE_TTL_DAYS, loadConfig } from '../../app/config';
import { DETECT_TIMEOUT_MS, createIndustryDetector, detectFromModel } from './detect';
import { dedupeEmails } from './context';
import { KeywordTable, loadKeywordTable, matchKeywords } from './keywords';
import { estimateReadyAt, retryRefusal, statusOf } from './status';
import { ESTIMATE_TTL_MS, brewEtaMinutes, createBrewEstimator } from './estimate';
import { SLUG_MAX, slugBase, slugCandidates, isValidSlug } from './slug';

const table = (): KeywordTable => {
  const t = loadKeywordTable();
  if (!t) throw new Error('tier3-data/seed/onboarding/industry-keywords.json is missing');
  return t;
};

describe('the keyword table in the seed folder', () => {
  it('parses, and names every contract client type once', () => {
    const t = KeywordTable.parse(table());
    expect(t.industries.map((e) => e.clientType).sort()).toEqual([...ClientType.options].sort());
  });

  it('detects one typical company name per client type', () => {
    const t = table();
    const names: Readonly<Record<ClientType, string>> = {
      aerospace_defence: 'Northwind Aerospace', agriculture: 'Prairie Agribusiness', airline: 'Oceanic Airlines',
      airports: 'Capital Region Airport', asset_management: 'Harbor Asset Management', automotive: 'Rivera Motors',
      bank: 'First Harbor Bank', capital_markets: 'Pacific Stock Exchange', car_rental: 'Sunset Car Rental',
      casinos_gaming: 'Golden Casino Group', chemicals: 'Apex Chemicals', construction_materials: 'Granite Cement',
      consumer_goods: 'Bright Consumer Products', cruise_lines: 'Azure Cruise Lines', education: 'Lakeside University',
      electronics: 'Nova Electronics', oil_gas: 'Northsea Petroleum', entertainment: 'Starlight Studios',
      engineering_construction: 'Summit Engineering & Construction', fintech: 'Swift Payments', food_beverage: 'Meadow Foods',
      government: 'Office of the Treasurer', healthcare: 'Valley Healthcare', hospitals: 'Saint Mary Hospital',
      hotels: 'Grand Plaza Hotels', information_services: 'Clearview Information Services', insurer: 'Shield Insurance',
      life_sciences: 'Helix Biotech', logistics: 'Rapid Freight Logistics', manufacturing: 'Acme Manufacturing',
      media: 'Daily Herald Publishing', mining: 'Ridge Mining', non_profit: 'Hope Foundation', payers: 'Keystone Health Plans',
      pharma: 'Zenith Pharmaceuticals', professional_services: 'Baker Consulting', public_sector: 'Ministry of Transport',
      pulp_paper: 'Cedar Pulp & Paper', rail: 'Northern Railways', real_estate: 'Crown Real Estate', renewables: 'Breeze Wind',
      restaurants: 'Corner Restaurants', retail: 'Maple Supermarkets', semiconductors: 'Quantum Semiconductor',
      shipping: 'Atlas Shipping', software: 'Bluebird Software', steel_metals: 'Ironbridge Steel', telecom: 'Skyline Telecom',
      travel: 'Wander Travel', utilities: 'Riverbend Electric', waste: 'Clean Earth Recycling', water: 'Springfield Water',
      other: 'Zzyzx',
    };
    const wrong = ClientType.options.filter((type) => matchKeywords(t, names[type]).clientType !== type);
    expect(wrong.map((type) => `${names[type]} → ${matchKeywords(t, names[type]).clientType}`)).toEqual([]);
  });

  it('matches whole words and phrases only, the entry with most hits first', () => {
    const t = table();
    expect(matchKeywords(t, 'Delta Air Lines')).toMatchObject({ clientType: 'airline', matched: true });
    expect(matchKeywords(t, 'Fairway Holdings').matched).toBe(false); // "air" inside "Fairway" is not a word
    expect(matchKeywords(t, 'Mutual Insurance Group')).toMatchObject({ clientType: 'insurer' });
    expect(matchKeywords(t, 'Zzyzx')).toMatchObject({ clientType: 'other', industry: 'Other', confidence: 0, matched: false });
    // a chosen client type restricts the entries that compete
    expect(matchKeywords(t, 'Delta Air Lines', 'bank')).toMatchObject({ clientType: 'bank', confidence: 0, matched: false });
  });

  it('well-known companies named exactly: BP is oil and gas, Delta an airline; suffixes aside; a chosen client type still wins', () => {
    const t = table();
    expect(matchKeywords(t, 'BP')).toMatchObject({ clientType: 'oil_gas', industry: expect.stringMatching(/energy/i), matched: true });
    expect(matchKeywords(t, 'bp p.l.c.').matched).toBe(false); // "p l c" is not a listed suffix word
    expect(matchKeywords(t, 'BP plc')).toMatchObject({ clientType: 'oil_gas', matched: true });
    expect(matchKeywords(t, 'Delta')).toMatchObject({ clientType: 'airline', matched: true });
    expect(matchKeywords(t, 'United Airlines Holdings')).toMatchObject({ clientType: 'airline', matched: true });
    // only the whole name: a name that merely contains one is left to the keywords
    expect(matchKeywords(t, 'BP Bank')).toMatchObject({ clientType: 'bank' });
    expect(matchKeywords(t, 'Delta Dental Insurance')).toMatchObject({ clientType: 'insurer' });
    expect(matchKeywords(t, 'BP', 'bank')).toMatchObject({ clientType: 'bank', confidence: 0, matched: false });
  });

  it('finds the table past an unusable TIER3_DATA_DIR, and rejects a malformed one', () => {
    expect(loadKeywordTable({ TIER3_DATA_DIR: '/nonexistent/tier3-data' })).not.toBeNull(); // falls through to the repository's own
    expect(KeywordTable.safeParse({ default: {}, industries: [] }).success).toBe(false);
  });
});

describe('industry detect', () => {
  const run = (output: unknown): ModelClient => ({
    run: async () => ({ output, sources: [], model: 'm', fallback: false, usage: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }, audit: [] }) as unknown as StepRun<never>,
  });
  const out = (over: Record<string, unknown> = {}): Parameters<typeof detectFromModel>[0] => ({
    clientType: 'bank' as const,
    industry: 'Retail banking',
    confidence: 0.82,
    employees: 52_300.4,
    annualItSpend: 1800,
    regions: ['North America', ' '],
    cloudShare: 0.3,
    sourcingModel: 'hybrid',
    ...over,
  }) as Parameters<typeof detectFromModel>[0];

  it('uses the model when one is configured: contract answer, ranges applied, source llm', async () => {
    const d = createIndustryDetector({ keywords: () => table(), model: () => run(out()) });
    const a = await d.detect({ companyName: 'Acme Bank' });
    expect(IndustryDetectResponse.parse(a)).toEqual({
      companyName: 'Acme Bank',
      clientType: 'bank',
      industry: 'Retail banking',
      confidence: 0.82,
      source: 'llm',
      suggested: { employees: 52_300, annualItSpend: 1800, regions: ['North America'], cloudShare: 0.3, sourcingModel: 'hybrid' },
    });
    // wild numbers are clamped, nulls left out, the user's client type kept
    const b = detectFromModel(out({ confidence: 7, cloudShare: 2, employees: null, annualItSpend: -3, regions: [], sourcingModel: null }), { companyName: 'X', clientType: 'telecom' });
    expect(b).toMatchObject({ clientType: 'telecom', confidence: 1, suggested: { cloudShare: 1 } });
    expect(b?.suggested).not.toHaveProperty('employees');
    expect(b?.suggested).not.toHaveProperty('annualItSpend');
    expect(detectFromModel(out({ industry: '  ' }), { companyName: 'X' })).toBeNull();
  });

  it('falls back to the keyword table when the model fails, answers garbage or is too slow, and says so in the log', async () => {
    const logs: string[] = [];
    const base = { keywords: () => table(), log: (m: string) => void logs.push(m) };
    const boom = createIndustryDetector({ ...base, model: () => ({ run: () => Promise.reject(new Error('429 sk-secret-key')) }) });
    expect(await boom.detect({ companyName: 'Delta Air Lines' })).toMatchObject({ source: 'keywords', clientType: 'airline' });
    const garbage = createIndustryDetector({ ...base, model: () => run(out({ industry: '' })) });
    expect(await garbage.detect({ companyName: 'Delta Air Lines' })).toMatchObject({ source: 'keywords' });
    const slow = createIndustryDetector({ ...base, timeoutMs: 20, model: () => ({ run: () => new Promise(() => undefined) }) });
    const t0 = Date.now();
    expect(await slow.detect({ companyName: 'Delta Air Lines' })).toMatchObject({ source: 'keywords' });
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(logs).toHaveLength(3);
    expect(logs.join('\n')).not.toContain('sk-secret-key');
    expect(DETECT_TIMEOUT_MS).toBeGreaterThan(0);
  });

  it('answers none, never an error, with neither a model nor a table', async () => {
    const d = createIndustryDetector({ keywords: () => null, model: null });
    expect(await d.detect({ companyName: 'Delta Air Lines' })).toMatchObject({ source: 'none', clientType: 'other', confidence: 0, suggested: {} });
  });
});

describe('slugs', () => {
  it('derives a valid slug from any name', () => {
    expect(slugBase('Delta Air Lines, Inc.')).toBe('delta-air-lines-inc');
    expect(slugBase('  Société Générale  ')).toBe('societe-generale');
    expect(slugBase('!!!')).toBe('tenant');
    expect(slugBase('A')).toBe('tenant');
    const long = slugBase('x'.repeat(80));
    expect(long.length).toBeLessThanOrEqual(SLUG_MAX);
    for (const n of ['Delta Air Lines, Inc.', 'Société Générale', '!!!', 'x'.repeat(80), 'a-b-c-d-e-f-g-h-i-j-k-l-m-n-o-p-q-r']) expect(isValidSlug(slugBase(n))).toBe(true);
  });

  it('numbers taken slugs within the length limit, then goes random', () => {
    const it = slugCandidates('acme', () => 'abc123');
    const first = Array.from({ length: 27 }, () => it.next().value as string);
    expect(first.slice(0, 3)).toEqual(['acme', 'acme-2', 'acme-3']);
    expect(first.at(-1)).toBe('acme-abc123');
    for (const s of slugCandidates('x'.repeat(32), () => 'abc123')) {
      expect(isValidSlug(s)).toBe(true);
      if (s.endsWith('abc123')) break;
    }
  });
});

describe('invite addresses', () => {
  it('drops blanks, repeats and the inviter, case-insensitively', () => {
    expect(dedupeEmails([' A@x.test', 'a@X.test', '', 'b@x.test', 'ME@x.test'], 'me@x.test')).toEqual(['A@x.test', 'b@x.test']);
  });
});

describe('retry rule', () => {
  const rec = (status: 'brewing' | 'ready' | 'failed', minutes: number): TenantLifecycleRecord => ({
    tenant: 't',
    status,
    steps: [],
    error: null,
    jobId: null,
    startedAt: null,
    updatedAt: new Date(Date.UTC(2026, 11, 4, 10, 0) - minutes * 60_000).toISOString(),
  });
  const now = new Date(Date.UTC(2026, 11, 4, 10, 0));
  it('allows a failed brew, and a brewing one idle for longer than the limit', () => {
    expect(retryRefusal(rec('failed', 0), now, 45)).toBeNull();
    expect(retryRefusal(rec('brewing', 46), now, 45)).toBeNull();
    expect(retryRefusal(rec('brewing', 45), now, 45)).toMatch(/45 minutes/);
    expect(retryRefusal(rec('ready', 999), now, 45)).toMatch(/ready/);
  });
});

describe('estimatedReadyAt (brewing ETA)', () => {
  const start = '2026-12-04T10:00:00.000Z';
  const at = (min: number): string => new Date(Date.parse(start) + min * 60_000).toISOString();
  const step = (key: string, state: 'pending' | 'running' | 'done' | 'failed', finishedMin: number | null = null) => ({
    key, label: key, state, startedAt: state === 'pending' ? null : start, finishedAt: finishedMin === null ? null : at(finishedMin),
  });
  const rec = (over: Partial<TenantLifecycleRecord>): TenantLifecycleRecord => ({
    tenant: 'nb', status: 'brewing', error: null, jobId: 'j', startedAt: start, updatedAt: start,
    steps: [step('a', 'running'), step('b', 'pending'), step('c', 'pending'), step('d', 'pending')], ...over,
  });

  it('is null unless brewing with a start time', () => {
    expect(estimateReadyAt(rec({ status: 'ready' }), 30)).toBeNull();
    expect(estimateReadyAt(rec({ status: 'failed' }), 30)).toBeNull();
    expect(estimateReadyAt(rec({ startedAt: null }), 30)).toBeNull();
  });

  it('before any step is done: start + GENERATE_ETA_MIN', () => {
    expect(estimateReadyAt(rec({}), 30)).toBe(at(30));
    expect(estimateReadyAt(rec({}), 7)).toBe(at(7));
  });

  it('then at the pace of the steps done: start + elapsed to the latest finish / done x all', () => {
    // two of four steps done, the later one 6 minutes in: 3 minutes a step, 12 in all
    expect(estimateReadyAt(rec({ steps: [step('a', 'done', 2), step('b', 'done', 6), step('c', 'running'), step('d', 'pending')] }), 30)).toBe(at(12));
    // every step done but not yet marked ready: the latest finish (the screen says "under a minute")
    expect(estimateReadyAt(rec({ steps: [step('a', 'done', 1), step('b', 'done', 2), step('c', 'done', 3), step('d', 'done', 4)] }), 30)).toBe(at(4));
  });

  it('statusOf adds it to the lifecycle record', () => {
    expect(statusOf(rec({}), DEFAULT_GENERATE_ETA_MIN).estimatedReadyAt).toBe(at(DEFAULT_GENERATE_ETA_MIN));
    expect(statusOf(rec({ status: 'ready' }), DEFAULT_GENERATE_ETA_MIN).estimatedReadyAt).toBeNull();
  });
});

describe('configuration', () => {
  const env = { DATABASE_URL: 'postgres://u:p@localhost/db', AUTH_SECRET: 'a-secret-of-sufficient-length' };
  it('GENERATE_ETA_MIN defaults to 30 and is validated', () => {
    expect(loadConfig(env).GENERATE_ETA_MIN).toBe(DEFAULT_GENERATE_ETA_MIN);
    expect(DEFAULT_GENERATE_ETA_MIN).toBe(30);
    expect(loadConfig({ ...env, GENERATE_ETA_MIN: '12' }).GENERATE_ETA_MIN).toBe(12);
    expect(() => loadConfig({ ...env, GENERATE_ETA_MIN: '0' })).toThrow(/GENERATE_ETA_MIN/);
  });

  it('PLATFORM_ADMIN_EMAILS: a comma-separated list of addresses, lower-cased; empty by default', () => {
    expect(loadConfig(env).PLATFORM_ADMIN_EMAILS).toEqual([]);
    expect(loadConfig({ ...env, PLATFORM_ADMIN_EMAILS: ' Admin@Example.com, ops@example.org ' }).PLATFORM_ADMIN_EMAILS).toEqual([
      'admin@example.com', 'ops@example.org',
    ]);
    expect(() => loadConfig({ ...env, PLATFORM_ADMIN_EMAILS: 'not-an-address' })).toThrow(/PLATFORM_ADMIN_EMAILS/);
  });

  it('FEEDBACK_FORM_URL: an https URL or unset; FEEDBACK_TENANT_LABELS: key=label pairs (slug, * or -), empty by default', () => {
    const c = loadConfig(env);
    expect(c.FEEDBACK_FORM_URL).toBeUndefined();
    expect(c.FEEDBACK_TENANT_LABELS).toEqual({});
    expect(loadConfig({ ...env, FEEDBACK_FORM_URL: ' https://forms.example.org/r/abc ' }).FEEDBACK_FORM_URL).toBe('https://forms.example.org/r/abc');
    for (const bad of ['http://forms.example.org/r/abc', 'javascript:alert(1)', 'not a url']) {
      expect(() => loadConfig({ ...env, FEEDBACK_FORM_URL: bad }), bad).toThrow(/FEEDBACK_FORM_URL/);
    }
    expect(
      loadConfig({ ...env, FEEDBACK_TENANT_LABELS: 'ZZ=ZZ (Fixture), nb=NB ,north-bank=Northbank,*=A new tenant,-=Landing page / picker' })
        .FEEDBACK_TENANT_LABELS,
    ).toEqual({ zz: 'ZZ (Fixture)', nb: 'NB', 'north-bank': 'Northbank', '*': 'A new tenant', '-': 'Landing page / picker' });
    expect(loadConfig({ ...env, FEEDBACK_TENANT_LABELS: 'x=a=b' }).FEEDBACK_TENANT_LABELS).toEqual({ x: 'a=b' });
    for (const bad of ['no-equals', '=label', 'aa=', 'Bad Slug=x', 'aa=1,aa=2', `aa=${'x'.repeat(201)}`]) {
      expect(() => loadConfig({ ...env, FEEDBACK_TENANT_LABELS: bad }), bad).toThrow(/FEEDBACK_TENANT_LABELS/);
    }
  });

  it('INVITE_TTL_DAYS and GENERATE_STALE_MIN have defaults and are validated', () => {
    const c = loadConfig(env);
    expect([c.INVITE_TTL_DAYS, c.GENERATE_STALE_MIN]).toEqual([DEFAULT_INVITE_TTL_DAYS, DEFAULT_GENERATE_STALE_MIN]);
    expect(loadConfig({ ...env, INVITE_TTL_DAYS: '14', GENERATE_STALE_MIN: '10' })).toMatchObject({ INVITE_TTL_DAYS: 14, GENERATE_STALE_MIN: 10 });
    expect(() => loadConfig({ ...env, INVITE_TTL_DAYS: '0' })).toThrow(/INVITE_TTL_DAYS/);
    expect(() => loadConfig({ ...env, INVITE_TTL_DAYS: '9999' })).toThrow(/INVITE_TTL_DAYS/);
    expect(() => loadConfig({ ...env, GENERATE_STALE_MIN: 'soon' })).toThrow(/GENERATE_STALE_MIN/);
  });
});

describe('brew estimate (NXT-06)', () => {
  const actuals = { runs: 5, tokens: { p25: 300_000, p75: 500_000 }, usd: { p25: 2, p75: 4 }, durationMs: { p25: 12 * 60_000, p75: 22 * 60_000 } };

  it('fixture mode: zero tokens and dollars, never reads the actuals', async () => {
    let asked = 0;
    const e = await createBrewEstimator({ env: { GENERATE_FIXTURE: '1', GENERATE_STEP_DELAY_MS: '4000' }, actuals: () => (asked++, Promise.resolve(actuals)) }).estimate();
    expect(e).toMatchObject({ basis: 'fixture', provider: 'claude-cli', coveredByPlan: true, tokens: { low: 0, high: 0 }, usd: { low: 0, high: 0 } });
    expect(asked).toBe(0);
  });

  it('recent actuals of the configured provider; cached for ESTIMATE_TTL_MS', async () => {
    let t = 0;
    const asked: [string, number][] = [];
    const est = createBrewEstimator({ env: { AI_PROVIDER: 'openrouter' }, now: () => t, actuals: (p, n) => (asked.push([p, n]), Promise.resolve(actuals)) });
    expect(await est.estimate()).toMatchObject({ basis: 'recent', provider: 'openrouter', coveredByPlan: false, minutes: { low: 12, high: 22 }, usd: { low: 2, high: 4 } });
    await est.estimate();
    expect(asked).toHaveLength(1);
    expect(asked[0]![0]).toBe('openrouter');
    t = ESTIMATE_TTL_MS;
    await est.estimate();
    expect(asked).toHaveLength(2);
  });

  it('falls back to the defaults when the actuals cannot be read, and to the default provider on a malformed setting', async () => {
    const logs: string[] = [];
    const e = await createBrewEstimator({ env: { AI_PROVIDER: 'bogus' }, log: (m) => logs.push(m), actuals: () => Promise.reject(new Error('db down')) }).estimate();
    expect(e).toMatchObject({ basis: 'defaults', provider: 'claude-cli' });
    expect(logs).toHaveLength(2);
  });

  it('the brewing ETA: GENERATE_ETA_MIN when set, else the midpoint, else the fallback', async () => {
    const estimator = createBrewEstimator({ env: {}, actuals: () => Promise.resolve(actuals) });
    expect(await brewEtaMinutes({ generateEtaMin: 7, estimator }, 30)).toBe(7);
    expect(await brewEtaMinutes({ estimator }, 30)).toBe(17);
    expect(await brewEtaMinutes({}, 30)).toBe(30);
    expect(await brewEtaMinutes({ estimator: { estimate: () => Promise.reject(new Error('x')) } }, 30)).toBe(30);
  });
});
