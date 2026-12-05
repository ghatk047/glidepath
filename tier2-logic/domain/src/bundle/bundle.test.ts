import { describe, expect, it } from 'vitest';
import {
  BundleInvalidError,
  buildTenantBundle,
  bundleDigest,
  canonicalJson,
  checkTenantBundle,
  planBundleImport,
  planIsEmpty,
  scenarioOrder,
  type TenantBundleDoc,
  type TenantBundleState,
} from './index';

const AT = '2026-12-04T10:00:00.000Z';
const ANA = '00000000-0000-4000-8000-0000000000e1';
const OTHER = '00000000-0000-4000-8000-0000000000e9';

const record = {
  slug: 'xa', name: 'Example Air', currency: 'USD', baseYear: 2026, targetYear: 2027, fiscalCalendar: 'calendar',
  ticker: null, clientType: 'airline', industry: 'Passenger airline',
};

/** A small tenant: two members (one a benchmark override naming a user), a line, defaults, a preset, a child, an archived pair. */
function state(over: Partial<TenantBundleState> = {}): TenantBundleState {
  return {
    tenant: record,
    modelVersion: { id: 'mv-1', semver: '1.4.0' },
    members: [
      { dim: 'vp', key: 'vp_ops', label: 'Operations', attrs: { owner: 'COO' }, sort: 1, active: true },
      { dim: 'bmk_override', key: 'aws-ec2', label: 'EC2', attrs: { value: 0.9, by: OTHER, at: AT }, sort: 1, active: true },
    ],
    lines: [
      { key: 'L001', row: { name: 'Mainframe', pool_id: 'p1', qty: 2.5, notes: '' }, active: true, source: { code: 'S1', kind: 'spec', title: 'Seed', url: null, as_of: null }, levers: ['lv2', 'lv1'] },
    ],
    defaults: [
      { var: 'g.target_net', member: '', value: 100, confidence: 'H', note: 'from the filing' },
      { var: 'corp.fx', member: 'fy27', value: 1.25, confidence: 'M', note: '' },
    ],
    scenarios: [
      { id: 's-child', key: 'custom-C', label: 'Custom (from C)', kind: 'user', parent_id: 's-c', locked: false, archived: false },
      { id: 's-c', key: 'C', label: 'C. Balanced', kind: 'preset', parent_id: null, locked: true, archived: false },
      { id: 's-old', key: 'old', label: 'Old', kind: 'user', parent_id: null, locked: false, archived: true },
      { id: 's-kid', key: 'kid', label: 'Kid of old', kind: 'user', parent_id: 's-old', locked: false, archived: false },
      { id: 's-gone', key: 'gone', label: 'Archived alone', kind: 'user', parent_id: null, locked: false, archived: true },
    ],
    scenarioValues: [
      { scenario_id: 's-c', var: 'g.target_net', member: '', value: 110 },
      { scenario_id: 's-child', var: 'g.target_net', member: '', value: 120 },
      { scenario_id: 's-gone', var: 'g.target_net', member: '', value: 999 },
    ],
    overrides: [{ scenario_id: 's-child', node: 'res.net', member: '', value: 99.5, reason: 'CFO pin' }],
    changesets: [
      { id: 'cs-1', scenario_id: null, origin: 'seed', status: 'applied', summary: 'Seeded  from the\nfiles', created_at: AT },
      { id: 'cs-2', scenario_id: 's-child', origin: 'ui', status: 'applied', summary: { changes: 2, edits: 2 }, created_at: AT },
      { id: 'cs-3', scenario_id: 's-gone', origin: 'ui', status: 'applied', summary: {}, created_at: AT },
    ],
    ...over,
  };
}

const empty = (over: Partial<TenantBundleState> = {}): TenantBundleState => ({
  tenant: { ...record, slug: 'nb', name: 'Northbank', currency: 'EUR', clientType: null, industry: null },
  modelVersion: { id: 'mv-other-install', semver: '1.4.0' },
  members: [], lines: [], defaults: [], scenarios: [], scenarioValues: [], overrides: [], changesets: [],
  ...over,
});

const build = (s = state()): TenantBundleDoc => buildTenantBundle(s, { exportedAt: AT });

describe('buildTenantBundle', () => {
  it('carries no user: no people, no author, no exporter, and a benchmark override loses its user id', () => {
    const b = build();
    expect(b.members).toEqual([]);
    expect(b.exportedBy).toBeNull();
    expect(b.changesets.every((c) => c.authorEmail === null)).toBe(true);
    expect(JSON.stringify(b)).not.toContain(OTHER);
    expect(b.dimensionMembers.find((m) => m.dim === 'bmk_override')?.attrs).toEqual({ value: 0.9, at: AT });
  });

  it('keeps scenarios that are not archived and the archived ancestors they need; drops the rows of the others', () => {
    const b = build();
    expect(b.scenarios.map((s) => s.key)).toEqual(['custom-C', 'C', 'old', 'kid']);
    expect(b.scenarios.find((s) => s.key === 'kid')?.parentKey).toBe('old');
    expect(b.scenarios.find((s) => s.key === 'old')?.archived).toBe(true);
    expect(b.values.some((v) => v.value === 999)).toBe(false);
    expect(b.changesets.map((c) => c.id)).toEqual(['cs-1', 'cs-2']);
    expect(b.changesets.map((c) => c.summary)).toEqual(['Seeded from the files', '2 changes']);
  });

  it('a line carries its columns, sorted lever codes and its source by code', () => {
    const line = build().dimensionMembers.find((m) => m.dim === 'line')!;
    expect(line).toMatchObject({ key: 'L001', label: 'Mainframe', sort: 1, active: true });
    expect(line.attrs).toEqual({
      name: 'Mainframe', pool_id: 'p1', qty: 2.5, notes: '', lever_ids: ['lv1', 'lv2'],
      source: { code: 'S1', kind: 'spec', title: 'Seed', url: null, as_of: null },
    });
  });

  it('digest is sha256 over the canonical JSON of every other field, independent of key order', () => {
    const b = build();
    expect(b.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(bundleDigest(b)).toBe(b.digest);
    const reordered = JSON.parse(canonicalJson(b)) as TenantBundleDoc;
    expect(bundleDigest(reordered)).toBe(b.digest);
    expect(build().digest).toBe(b.digest);
  });
});

describe('checkTenantBundle', () => {
  it('passes its own bundle; a model version of another install with the same semver is fine', () => {
    expect(checkTenantBundle(build(), { modelSemver: '1.4.0' }).warnings).toEqual([]);
  });

  it('rejects a tampered bundle (any field), a wrong format or version', () => {
    const b = build();
    const tampered = { ...b, values: b.values.map((v, i) => (i === 0 ? { ...v, value: v.value + 1 } : v)) };
    expect(() => checkTenantBundle(tampered, { modelSemver: '1.4.0' })).toThrow(/digest does not match/);
    expect(() => checkTenantBundle({ ...b, digest: `sha256:${'0'.repeat(64)}` }, { modelSemver: '1.4.0' })).toThrow(BundleInvalidError);
    expect(() => checkTenantBundle({ ...b, format: 'other' } as unknown as TenantBundleDoc, { modelSemver: '1.4.0' })).toThrow(/not a tenant bundle/);
    expect(() => checkTenantBundle({ ...b, version: 2 } as unknown as TenantBundleDoc, { modelSemver: '1.4.0' })).toThrow(/version 2/);
  });

  it('model version: same major is a warning, another major is refused', () => {
    expect(checkTenantBundle(build(), { modelSemver: '1.5.0' }).warnings[0]).toMatch(/1\.4\.0/);
    expect(() => checkTenantBundle(build(), { modelSemver: '2.0.0' })).toThrow(/cannot read/);
  });

  it('refuses broken references (re-digested, so only the references are wrong)', () => {
    const b = build();
    const redigest = (x: Omit<TenantBundleDoc, 'digest'>): TenantBundleDoc => ({ ...x, digest: bundleDigest(x) });
    const orphan = redigest({ ...b, scenarios: b.scenarios.filter((s) => s.key !== 'C') });
    expect(() => checkTenantBundle(orphan, { modelSemver: '1.4.0' })).toThrow(/parent C/);
    const twice = redigest({ ...b, dimensionMembers: [...b.dimensionMembers, b.dimensionMembers[0]!] });
    expect(() => checkTenantBundle(twice, { modelSemver: '1.4.0' })).toThrow(/twice/);
  });

  it('scenarioOrder puts parents first and detects cycles', () => {
    const order = scenarioOrder(build().scenarios)!.map((s) => s.key);
    expect(order.indexOf('C')).toBeLessThan(order.indexOf('custom-C'));
    expect(order.indexOf('old')).toBeLessThan(order.indexOf('kid'));
    const cyc = [
      { key: 'a', label: 'a', shortLabel: 'a', kind: 'user' as const, parentKey: 'b', locked: false, archived: false },
      { key: 'b', label: 'b', shortLabel: 'b', kind: 'user' as const, parentKey: 'a', locked: false, archived: false },
    ];
    expect(scenarioOrder(cyc)).toBeNull();
  });
});

describe('planBundleImport', () => {
  it('into an empty tenant: everything is added, members and defaults are one changeset, one per scenario with rows', () => {
    const b = build();
    const plan = planBundleImport(b, empty(), { actor: ANA });
    expect(plan.added).toEqual({ scenarios: 4, values: 4, overrides: 1, dimensionMembers: 3, members: 0, changesets: 3 });
    expect(plan.updated).toEqual({ scenarios: 0, values: 0, overrides: 0, dimensionMembers: 0, members: 0, changesets: 0 });
    expect(plan.members.map((m) => [m.key, m.member_key, m.op])).toEqual([['vp', 'vp_ops', 'insert'], ['bmk_override', 'aws-ec2', 'insert']]);
    // the importing user becomes the override's `by`
    expect((plan.members[1]!.new_value as { attrs: { by: string } }).attrs.by).toBe(ANA);
    expect(plan.lines).toEqual([{ key: 'L001', op: 'insert', sourceCode: 'S1', row: { name: 'Mainframe', pool_id: 'p1', qty: 2.5, notes: '', active: true } }]);
    expect(plan.leverLinks).toEqual([{ line: 'L001', levers: ['lv1', 'lv2'] }]);
    expect(plan.sources.map((s) => s.code)).toEqual(['S1']);
    expect(plan.defaults.map((d) => [d.key, d.new_value, d.note])).toEqual([['g.target_net', 100, 'from the filing'], ['corp.fx', 1.25, undefined]]);
    expect(plan.scenarios.map((s) => s.key)).toEqual(['C', 'custom-C', 'old', 'kid']);
    expect(plan.scenarios.find((s) => s.key === 'custom-C')).toMatchObject({ existingId: null, create: { kind: 'user', parentKey: 'C' } });
    // the tenant record's movable fields; the target keeps its own name
    expect(plan.tenantPatch).toEqual({ currency: 'USD', clientType: 'airline', industry: 'Passenger airline' });
    expect(plan.warnings.join(' ')).toMatch(/currency, client type, industry take the bundle's values/);
    expect(plan.warnings.join(' ')).toMatch(/keeps its own name Northbank/);
    // a bundle without a client type or industry leaves the target's own
    const bare = buildTenantBundle(state({ tenant: { ...record, clientType: null, industry: null, currency: 'EUR' } }), { exportedAt: AT });
    expect(planBundleImport(bare, empty({ tenant: { ...empty().tenant, clientType: 'bank', industry: 'Retail banking' } }), { actor: ANA }).tenantPatch).toEqual({});
    expect(plan.warnings.join(' ')).toMatch(/history of 2 changesets/);
    expect(planIsEmpty(plan)).toBe(false);
  });

  it("into the tenant it came from: nothing to write (the override's own user id is not a difference)", () => {
    const plan = planBundleImport(build(), state(), { actor: ANA });
    expect(plan.added).toMatchObject({ scenarios: 0, values: 0, overrides: 0, dimensionMembers: 0, changesets: 0 });
    expect(plan.unchanged).toMatchObject({ scenarios: 4, values: 4, overrides: 1, dimensionMembers: 3 });
    expect(planIsEmpty(plan)).toBe(true);
  });

  it('a kept scenario is made the bundle’s: changed values set, extra values and pins unset, lock flags follow', () => {
    const target = state({
      scenarioValues: [
        { scenario_id: 's-c', var: 'g.target_net', member: '', value: 111 },
        { scenario_id: 's-child', var: 'g.target_net', member: '', value: 120 },
        { scenario_id: 's-child', var: 'corp.fx', member: 'fy27', value: 2 },
      ],
      overrides: [],
      lines: [{ ...state().lines[0]!, levers: ['lv1'] }],
    });
    const plan = planBundleImport(build(), target, { actor: ANA });
    const child = plan.scenarios.find((s) => s.key === 'custom-C')!;
    expect(child.changes.map((c) => [c.target, c.key, c.op])).toEqual([['variable', 'corp.fx', 'unset'], ['override', 'res.net', 'set']]);
    expect(plan.scenarios.find((s) => s.key === 'C')!.changes).toEqual([{ target: 'variable', key: 'g.target_net', member_key: '', op: 'set', new_value: 110 }]);
    expect(plan.updated).toMatchObject({ scenarios: 2, values: 2, dimensionMembers: 1 });
    expect(plan.added).toMatchObject({ overrides: 1, changesets: 2 });
    expect(plan.lines).toEqual([]);
    expect(plan.leverLinks).toEqual([{ line: 'L001', levers: ['lv1', 'lv2'] }]);
  });
});
