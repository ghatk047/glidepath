import { IndustryDetectResponse } from '@glidepath/api-contract';
import type { TenantLifecycleRecord } from '@glidepath/data-access';
import type { ModelClient, StepRun } from '@glidepath/ai';
import { describe, expect, it } from 'vitest';
import { DEFAULT_GENERATE_STALE_MIN, DEFAULT_INVITE_TTL_DAYS, loadConfig } from '../../app/config';
import { DETECT_TIMEOUT_MS, createIndustryDetector, detectFromModel } from './detect';
import { dedupeEmails } from './context';
import { KeywordTable, loadKeywordTable, matchKeywords } from './keywords';
import { retryRefusal } from './status';
import { SLUG_MAX, slugBase, slugCandidates, isValidSlug } from './slug';

const table = (): KeywordTable => {
  const t = loadKeywordTable();
  if (!t) throw new Error('tier3-data/seed/onboarding/industry-keywords.json is missing');
  return t;
};

describe('the keyword table in the seed folder', () => {
  it('parses, and names every contract client type once', () => {
    const t = KeywordTable.parse(table());
    expect(t.industries.map((e) => e.clientType).sort()).toEqual(
      ['airline', 'bank', 'healthcare', 'insurer', 'manufacturing', 'other', 'public_sector', 'retail', 'telecom'].sort(),
    );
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

  it('well-known companies named exactly: BP is energy, Delta an airline; suffixes aside; a chosen client type still wins', () => {
    const t = table();
    expect(matchKeywords(t, 'BP')).toMatchObject({ clientType: 'other', industry: expect.stringMatching(/energy/i), matched: true });
    expect(matchKeywords(t, 'bp p.l.c.').matched).toBe(false); // "p l c" is not a listed suffix word
    expect(matchKeywords(t, 'BP plc')).toMatchObject({ clientType: 'other', matched: true });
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

describe('configuration', () => {
  const env = { DATABASE_URL: 'postgres://u:p@localhost/db', AUTH_SECRET: 'a-secret-of-sufficient-length' };
  it('INVITE_TTL_DAYS and GENERATE_STALE_MIN have defaults and are validated', () => {
    const c = loadConfig(env);
    expect([c.INVITE_TTL_DAYS, c.GENERATE_STALE_MIN]).toEqual([DEFAULT_INVITE_TTL_DAYS, DEFAULT_GENERATE_STALE_MIN]);
    expect(loadConfig({ ...env, INVITE_TTL_DAYS: '14', GENERATE_STALE_MIN: '10' })).toMatchObject({ INVITE_TTL_DAYS: 14, GENERATE_STALE_MIN: 10 });
    expect(() => loadConfig({ ...env, INVITE_TTL_DAYS: '0' })).toThrow(/INVITE_TTL_DAYS/);
    expect(() => loadConfig({ ...env, INVITE_TTL_DAYS: '9999' })).toThrow(/INVITE_TTL_DAYS/);
    expect(() => loadConfig({ ...env, GENERATE_STALE_MIN: 'soon' })).toThrow(/GENERATE_STALE_MIN/);
  });
});
