import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ModelBundle, TenantSeed } from '@glidepath/spec';
import { loadModelBundleFromDir, readTenantSeed } from '@glidepath/spec/node';
import { beforeAll, describe, expect, it } from 'vitest';
import { validateDraft } from '../steps/validate';
import { forbidNetwork } from '../testing/harness';
import { GENERATE_CONFIG, MODEL_STEP_KEYS } from './catalog';
import { createFixtureModelClient } from './fixture-client';
import { fixtureKey, selectGenerateFixture } from './fixture-select';
import { generateTenant, type ReferenceSourcing } from './pipeline';
import {
  GenerateBaselineDraft,
  GenerateDriversDraft,
  GenerateFixture,
  GenerateLeversDraft,
  GenerateOrgDraft,
  GenerateProfileDraft,
  GenerateVendorsDraft,
} from './schemas';

/**
 * The recorded generate drafts: the fictional fallback and the sample tenant drafts authored from public sources (BP,
 * United Airlines). Each parses with every step schema, is internally consistent, brews through the real pipeline
 * into a seed that validates, and is picked by company name or slug in fixture mode.
 */

forbidNetwork();

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../../..');
const dir = resolve(here, '../../fixtures/generate');
const files = readdirSync(dir).filter((n) => n.endsWith('.json')).sort();
const load = (name: string): GenerateFixture => GenerateFixture.parse(JSON.parse(readFileSync(join(dir, name), 'utf8')));
const SAMPLES = ['bp.json', 'united-airlines.json'];

const STEP_SCHEMAS = {
  profile: GenerateProfileDraft,
  baseline: GenerateBaselineDraft,
  org: GenerateOrgDraft,
  vendors: GenerateVendorsDraft,
  drivers: GenerateDriversDraft,
  levers: GenerateLeversDraft,
} as const;

let bundle: ModelBundle;
let reference: TenantSeed;
let sourcing: ReferenceSourcing;

beforeAll(async () => {
  bundle = await loadModelBundleFromDir(join(repo, 'docs/spec'));
  reference = await readTenantSeed(join(repo, 'docs/spec/seed/aa'));
  sourcing = JSON.parse(readFileSync(join(repo, 'tier3-data/seed/aa/sourcing.json'), 'utf8')) as ReferenceSourcing;
});

const valueOf = (f: GenerateFixture, step: 'baseline' | 'org' | 'vendors' | 'drivers', section: string, variable: string) => {
  const s = (f.steps[step] as unknown as Record<string, { values: { variable: string; scalar: number | null; perMember: { key: string; value: number }[] | null }[] }>)[section]!;
  return s.values.find((v) => v.variable === variable)!;
};
const attr = (m: { attrs: { name: string; value: unknown }[] }, name: string): unknown => m.attrs.find((a) => a.name === name)?.value;

describe('ONB-02 recorded generate drafts', () => {
  it('the folder holds the fictional fallback and the two sample drafts', () => {
    expect(files).toEqual(['bp.json', 'example-energy.json', 'united-airlines.json']);
  });

  it.each(files)('%s parses with the fixture schema and every step schema', (name) => {
    const f = load(name);
    for (const key of MODEL_STEP_KEYS) expect(() => STEP_SCHEMAS[key].parse(f.steps[key]), `${name} ${key}`).not.toThrow();
  });

  it('the fallback is fictional and matches no company; the samples say they are authored from public sources', () => {
    const fallback = load('example-energy.json');
    expect(fallback.note).toMatch(/FICTIONAL/);
    expect(fallback.match).toEqual([]);
    for (const name of SAMPLES) {
      const f = load(name);
      expect(f.note, name).toMatch(/^SAMPLE TENANT DRAFT authored from public sources, not company-provided data\./);
      expect(f.match.length, name).toBeGreaterThan(0);
      expect(f.sources.length, name).toBeGreaterThan(0);
    }
  });

  /** Facts whose page the author saw only in search results or in the repo's benchmark snapshot (not in `sources`). */
  const NOT_OPENED: Record<string, string[]> = {
    'bp.json': ['f-infosys-value', 'f-pune', 'f-it-ratio', 'f-itspend', 'f-off-rate'],
    'united-airlines.json': ['f-ikc', 'f-it-ratio', 'f-itspend', 'f-dev-wage', 'f-ctr-rate', 'f-off-rate'],
  };

  it.each(SAMPLES)('%s is internally consistent: sourced facts, line sizes, headcounts, ownership, contracts', (name) => {
    const f = load(name);
    // Every fact names a source page; the pages the author did not open are exactly the expected ones. Every value cites known facts.
    const urls = new Set(f.sources.map((s) => s.url));
    const facts = f.steps.profile.facts.facts;
    for (const fact of facts) expect(fact.sourceUrl, `${name} ${fact.id}`).not.toBeNull();
    expect(facts.filter((x) => !urls.has(x.sourceUrl!)).map((x) => x.id).sort()).toEqual([...NOT_OPENED[name]!].sort());
    const factIds = new Set(facts.map((x) => x.id));
    const sections = [f.steps.profile.target, f.steps.baseline.baseline, f.steps.org.org, f.steps.org.workforce, f.steps.vendors.vendors, f.steps.drivers.drivers];
    for (const s of sections) for (const v of s.values) for (const id of v.factIds) expect(factIds.has(id), `${name} ${v.variable} ${id}`).toBe(true);

    // 40-80 lines; amount = qty x unit cost; one memo line.
    const lines = f.steps.baseline.baseline.dimensions.find((d) => d.dim === 'line')!.members;
    expect(lines.length).toBeGreaterThanOrEqual(40);
    expect(lines.length).toBeLessThanOrEqual(80);
    const amounts = new Map(valueOf(f, 'baseline', 'baseline', 'line.amount').perMember!.map((e) => [e.key, e.value]));
    for (const m of lines) expect(amounts.get(m.id), m.id).toBeCloseTo((Number(attr(m, 'qty')) * Number(attr(m, 'unit_cost_usd'))) / 1e6, 3);
    expect(lines.filter((m) => attr(m, 'memo') === 1)).toHaveLength(1);

    // FTE lines of each driver sum to the headcount the lines were sized at, and the headcount equals its seed.
    for (const hc of ['hc.us', 'hc.gcc', 'hc.ctr'] as const) {
      const value = valueOf(f, 'org', 'workforce', hc).scalar!;
      expect(valueOf(f, 'org', 'workforce', `${hc}_seed`).scalar, hc).toBe(value);
      const bounds = bundle.variables.find((v) => v.id === hc)!;
      expect(value, `${hc} in registry bounds`).toBeGreaterThanOrEqual(bounds.min!);
      expect(value, `${hc} in registry bounds`).toBeLessThanOrEqual(bounds.max!);
    }
    const captive = lines.filter((m) => attr(m, 'drv') === 'gcc' && attr(m, 'nature') === 'Labor').reduce((s, m) => s + Number(attr(m, 'qty')), 0);
    expect(captive).toBe(valueOf(f, 'org', 'workforce', 'hc.gcc').scalar);
    const contingent = lines.filter((m) => attr(m, 'drv') === 'ctr').reduce((s, m) => s + Number(attr(m, 'qty')), 0);
    expect(contingent).toBe(valueOf(f, 'org', 'workforce', 'hc.ctr').scalar);
    const internal = lines.filter((m) => attr(m, 'drv') === 'us' && attr(m, 'l2') === 'Base salaries').reduce((s, m) => s + Number(attr(m, 'qty')), 0);
    expect(internal).toBe(valueOf(f, 'org', 'workforce', 'hc.us').scalar);

    // Domain ownership sums to 1 per domain (the memo domain to 0).
    const shares = new Map<string, number>();
    for (const e of valueOf(f, 'org', 'org', 'org.dom_share').perMember!) {
      const dom = e.key.split(',')[0]!;
      shares.set(dom, (shares.get(dom) ?? 0) + e.value);
    }
    for (const [dom, sum] of shares) expect(sum, dom).toBeCloseTo(dom === 'out_of_scope_memo' ? 0 : 1, 9);

    // Contracts cover known lines and vendors.
    const lineIds = new Set(lines.map((m) => m.id));
    const vendorIds = new Set(f.steps.vendors.vendors.dimensions.find((d) => d.dim === 'vendor')!.members.map((m) => m.id));
    for (const c of f.steps.vendors.contracts) {
      expect(c.lines.every((l) => lineIds.has(l)), c.id).toBe(true);
      expect(c.vendor === null || vendorIds.has(c.vendor), c.id).toBe(true);
    }
  });

  /** Values the samples draft truthfully that the AA-sized registry bounds clamp (flagged `clamped` for the reviewer). */
  const EXPECTED_CLAMPS: Record<string, string[]> = {
    'bp.json': [
      'corp.buyback[fy25]',
      'corp.capex[fy25]', 'corp.capex[fy26]', 'corp.capex[fy27]',
      'corp.cash_tax[fy25]', 'corp.cash_tax[fy26]', 'corp.cash_tax[fy27]',
      'corp.oplease[fy25]', 'corp.oplease[fy26]', 'corp.oplease[fy27]',
      'corp.oth_fin[fy26]', 'corp.oth_fin[fy27]',
      'corp.pension[fy25]', 'corp.pension[fy26]', 'corp.pension[fy27]',
      'corp.shares[fy25]', 'corp.shares[fy26]', 'corp.shares[fy27]',
      'corp.si[fy25]',
      'corp.slb[fy25]', 'corp.slb[fy26]', 'corp.slb[fy27]',
      'vendor.book[infosys]', 'vendor.book[si_infra]',
    ],
    'united-airlines.json': [
      'corp.capex[fy26]', 'corp.capex[fy27]',
      'corp.lease_n[fy25]', 'corp.lease_n[fy26]', 'corp.lease_n[fy27]',
      'corp.price_now',
      'corp.shares[fy25]', 'corp.shares[fy26]', 'corp.shares[fy27]',
    ],
  };

  it.each(SAMPLES)('%s brews through the pipeline into a seed that validates, with only the expected flags', async (name) => {
    const f = load(name);
    const out = await generateTenant(createFixtureModelClient(f), { request: f.request, bundle, reference, referenceSourcing: sourcing, today: '2026-12-05' });
    const report = validateDraft(out.seed, bundle);
    expect(report.entries.filter((e) => e.severity === 'error')).toEqual([]);
    expect(report.ok).toBe(true);

    const kinds = (k: string) => out.flags.filter((x) => x.kind === k).map((x) => x.target);
    expect(kinds('clamped').sort()).toEqual([...EXPECTED_CLAMPS[name]!].sort());
    for (const k of ['unknown_fact', 'missing_value', 'dropped', 'forced']) expect(kinds(k), k).toEqual([]);
    // Facts from opened pages keep their confidence (the replay reports those pages); the others drop to L with a flag.
    expect(kinds('source_not_seen').sort()).toEqual([...NOT_OPENED[name]!].sort());
    // UAT-03: both samples rest on the company's own annual report / 10-K
    expect(kinds('no_filing')).toEqual([]);
    expect(kinds('unsourced').filter((t) => out.facts.facts.some((x) => x.id === t))).toEqual([]);
    expect(out.facts.facts.filter((x) => NOT_OPENED[name]!.includes(x.id)).every((x) => x.confidence === 'L')).toBe(true);
    expect(out.facts.facts.some((x) => x.confidence === 'H')).toBe(true);
    expect(out.sourcing.contract).toHaveLength(f.steps.vendors.contracts.length);
    expect(out.seed.tenant).toMatchObject({ id: f.request.tenant.slug, name: f.request.tenant.name, currency: 'USD' });

    if (f.request.clientType === 'airline') expect(kinds('neutral_driver')).toEqual([]);
    else expect(kinds('neutral_driver').sort()).toEqual(Object.keys(GENERATE_CONFIG.neutral.values).sort());
  });

  it('United is drafted as an airline from its 10-K: ASMs, fuel burn, fleet and labour groups', () => {
    const f = load('united-airlines.json');
    expect(f.request.clientType).toBe('airline');
    const scalar = (v: string) => valueOf(f, 'drivers', 'drivers', v).scalar;
    expect(scalar('corp.asm25')).toBe(330284);
    expect(scalar('corp.ac25')).toBe(1066);
    expect(scalar('corp.cargo25')).toBe(1779);
    expect(scalar('corp.gpa25')).toBeCloseTo((4663 / 330284) * 1000, 2);
    expect(Object.keys(Object.fromEntries(valueOf(f, 'drivers', 'drivers', 'corp.lab_hc25').perMember!.map((e) => [e.key, e.value])))).toEqual(
      ['pilots', 'flight_attendants', 'mechanics', 'airport_frontline', 'management'],
    );
  });
});

describe('ONB-02 fixture selection by company', () => {
  it('fixtureKey: lower case, punctuation and trailing legal forms dropped', () => {
    expect(fixtureKey('BP p.l.c.')).toBe('bp');
    expect(fixtureKey('B.P.')).toBe('bp');
    expect(fixtureKey('United Airlines Holdings, Inc.')).toBe('united airlines');
    expect(fixtureKey('  British   Petroleum ')).toBe('british petroleum');
    expect(fixtureKey('united-airlines')).toBe('united airlines');
    expect(fixtureKey('Société Générale')).toBe('societe generale');
    expect(fixtureKey('Holdings')).toBe('holdings');
  });

  const all = files.map((n) => ({ name: n, fixture: load(n) }));
  const pick = (name: string, slug: string) => selectGenerateFixture(all.map((a) => ({ ...a, match: a.fixture.match })), { name, slug })?.name;

  it.each([
    ['BP', 'bp', 'bp.json'],
    ['bp p.l.c.', 'bp-plc', 'bp.json'],
    ['British Petroleum', 'british-petroleum', 'bp.json'],
    ['Anything', 'bp-2', 'bp.json'],
    ['United Airlines', 'united-airlines', 'united-airlines.json'],
    ['United', 'united', 'united-airlines.json'],
    ['United Airlines Holdings, Inc.', 'uah', 'united-airlines.json'],
    ['Some Carrier', 'united-airlines-3', 'united-airlines.json'],
  ])('%s (slug %s) picks %s', (name, slug, want) => {
    expect(pick(name, slug)).toBe(want);
  });

  it.each([
    ['United Healthcare', 'united-healthcare'],
    ['BP Logistics Ltd', 'bp-logistics'],
    ['Example Energy', 'ee'],
    ['Delta Air Lines', 'dl'],
  ])('%s matches no sample (exact keys only; the caller falls back)', (name, slug) => {
    expect(pick(name, slug)).toBeUndefined();
  });

  it('no tenant: no pick', () => {
    expect(selectGenerateFixture([{ match: ['bp'] }], undefined)).toBeUndefined();
  });
});
