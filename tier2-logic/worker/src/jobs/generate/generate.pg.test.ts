import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFixtureModelClient, GenerateFixture, type ModelClient } from '@glidepath/ai';
import {
  createChangesetStore,
  createDb,
  createTenant,
  getTenantLifecycle,
  PostgresObjectStore,
  schema,
  setTenantLifecycle,
  sql,
  withTenant,
  withUser,
} from '@glidepath/data-access';
import type { DbHandle, TenantLifecycleRecord } from '@glidepath/data-access';
import { engineOverrides, engineValues, resolveInputs } from '@glidepath/domain';
import { compile } from '@glidepath/engine';
import { start, stop } from '@glidepath/pg-local';
import type { PgLocalInstance } from '@glidepath/pg-local';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findTier3Data, readSeedInputs } from '../../seed/files';
import { SEED_ACTOR_EMAIL, seedIds } from '../../seed/ids';
import { runMigrate } from '../../seed/run';
import { WARM_JOBS, warmReadyTenant } from '../../warm';
import type { WarmReport } from '../../warm';
import { defaultSolverDeps } from '../solver/deps';
import { GENERATE_FIXTURE, generateFixtureFor, generateModelFromEnv, type GenerateDeps, type GenerateSpec, type TenantReadyMailer } from './deps';
import { generateReviewKey, REQUEST_KEY, runGenerate } from './run';
import { GenerateJobError, type GenerateJobContext } from './types';

/**
 * ONB-02 on pg-local with the AA seed (roles glidepath_owner / glidepath_app as in compose, RLS applies): a tenant
 * created by `createTenant` (brewing) is brewed by `runGenerate` with the recorded fixture (GENERATE_FIXTURE=1, no key,
 * no network), applied, evaluated by the engine from the database, and the AA tenant is left as it was.
 */

const tier3Data = findTier3Data();
const home = seedIds.tenant('aa');
const actor = seedIds.seedActor();
const OPENROUTER_TEST_KEY = 'sk-or-test-0000-never-sent-anywhere';
const NODES = ['base.total', 'res.net', 'res.gap', 'br.eps27'];

let instance: PgLocalInstance;
let stateFile: string;
let app: DbHandle;
let spec: GenerateSpec;

const asRole = (url: string, role: string): string => {
  const u = new URL(url);
  u.username = role;
  return u.toString();
};

function ctxFor(tenantId: string): GenerateJobContext {
  return { tenantId, userId: actor, signal: new AbortController().signal, progress: () => undefined, withTenant: (fn) => withTenant(app.db, tenantId, actor, fn) };
}

function memoryMailer(): TenantReadyMailer & { outbox: { to: string; tenantName: string; link: string }[] } {
  const outbox: { to: string; tenantName: string; link: string }[] = [];
  return { outbox, sendTenantReady: (m) => (outbox.push({ ...m }), Promise.resolve()) };
}

function deps(env: Record<string, string>, over: Partial<GenerateDeps> = {}): GenerateDeps {
  return {
    env,
    spec: async () => spec,
    model: (job) => generateModelFromEnv(env, job),
    objects: ({ tenantId, userId }) => new PostgresObjectStore(app.db, tenantId, userId),
    db: () => app.db,
    mailer: () => null,
    sleep: () => Promise.resolve(),
    now: () => new Date('2026-12-04T10:00:00.000Z'),
    newId: () => randomUUID(),
    log: () => undefined,
    ...over,
  };
}

async function newTenant(slug: string, name: string, clientType = 'other', industry = 'Integrated energy and utilities'): Promise<string> {
  const t = await withUser(app.db, actor, (tx) => createTenant(tx, { slug, name, clientType, industry }));
  expect(t.lifecycle).toBe('brewing');
  return t.id;
}

const lifecycleOf = (tenantId: string): Promise<TenantLifecycleRecord> =>
  withTenant(app.db, tenantId, actor, async (tx) => (await getTenantLifecycle(tx))!);

const scenariosOf = (tenantId: string) =>
  withTenant(app.db, tenantId, actor, (tx) =>
    tx.select({ id: schema.scenario.id, key: schema.scenario.key, kind: schema.scenario.kind, locked: schema.scenario.locked, is_default: schema.scenario.is_default }).from(schema.scenario),
  );

/** The engine on the tenant's stored members and inputs: the tenant defaults and every preset, a few headline cells. */
async function evaluateTenant(tenantId: string): Promise<Record<string, Record<string, number>>> {
  return withTenant(app.db, tenantId, actor, async (tx) => {
    const store = createChangesetStore(tx);
    return store.transaction(async (t) => {
      const members = await t.loadMembers();
      const model = compile(spec.bundle, members);
      const variables = spec.bundle.variables.map((v) => v.id);
      const out: Record<string, Record<string, number>> = {};
      const scopes: { key: string; id: string | null }[] = [{ key: 'defaults', id: null }, ...(await t.loadScenarios()).map((s) => ({ key: s.key, id: s.id }))];
      for (const s of scopes) {
        const input = await t.loadInputs(s.id);
        const values = resolveInputs(input.defaults, input.chain, input.overrides, { variables }).values;
        const ev = model.evaluate(engineValues(values), engineOverrides(input.overrides));
        out[s.key] = Object.fromEntries(NODES.map((n) => [n, ev.get(n)]));
      }
      return out;
    });
  });
}

/** Everything of the AA tenant a brew could touch: values, members, scenarios, changesets, calc runs, its engine results. */
async function aaSnapshot(): Promise<unknown> {
  const rows = await withTenant(app.db, home, actor, async (tx) => ({
    values: await tx.execute(sql`select var_key, member_key, value from variable_value order by var_key, member_key`),
    members: await tx.execute(sql`select dim_key, member_key from dimension_member order by dim_key, member_key`),
    scenarios: await tx.execute(sql`select id, key, version, locked from scenario order by key`),
    changesets: await tx.execute(sql`select count(*)::int as n from changeset`),
    calc: await tx.execute(sql`select scenario_id, input_hash from calc_run order by scenario_id, input_hash`),
    tenant: await tx.execute(sql`select slug, name, currency, base_year, target_year, lifecycle, status from tenant`),
  }));
  return { rows: JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(rows).map(([k, r]) => [k, r.rows])))), results: await evaluateTenant(home) };
}

let aaBefore: unknown;

beforeAll(async () => {
  stateFile = join(tmpdir(), `gp-onb02-${process.pid}.json`);
  instance = await start({ stateFile, init: resolve(tier3Data, 'postgres/init') });
  await runMigrate({ databaseUrl: asRole(instance.url, 'glidepath_owner'), seed: 'aa', tier3Data });
  app = createDb(asRole(instance.url, 'glidepath_app'));
  const inputs = await readSeedInputs(tier3Data, 'aa');
  spec = { bundle: inputs.global.bundle, reference: inputs.tenant, referenceSourcing: inputs.sourcing };
  aaBefore = await aaSnapshot();
}, 300_000);

afterAll(async () => {
  await app?.close();
  if (instance) stop({ instance, stateFile });
});

const fixture = (): GenerateFixture => GenerateFixture.parse(JSON.parse(JSON.stringify(GENERATE_FIXTURE)));
const request = () => {
  const f = fixture();
  return { companyName: 'Example Energy', clientType: f.request.clientType, industry: f.request.industry, answers: f.request.answers };
};

describe('ONB-02 tenant.generate on pg-local', { timeout: 180_000 }, () => {
  let brewed: string;

  it('fixture path: steps run in order with progress on the tenant, ONE ai_reconfig changeset, ready + active, mail sent (test)', async () => {
    brewed = await newTenant('ee', 'Example Energy');
    const mailer = memoryMailer();
    const seen: { running: string[]; statuses: string[] } = { running: [], statuses: [] };
    const d = deps(
      { GENERATE_FIXTURE: '1', GENERATE_STEP_DELAY_MS: '5', PUBLIC_BASE_URL: 'https://glidepath.example.test' },
      {
        mailer: () => mailer,
        // GENERATE_STEP_DELAY_MS pauses after each step is marked running: read what the status route would show.
        sleep: async () => {
          const s = await lifecycleOf(brewed);
          seen.statuses.push(s.status);
          seen.running.push(...s.steps.filter((x) => x.state === 'running').map((x) => x.key));
        },
      },
    );
    const result = await runGenerate(ctxFor(brewed), { tenantId: brewed, userId: actor, jobId: randomUUID(), request: request() }, d);
    expect(result.status).toBe('ready');
    expect(seen.running).toEqual(['profile', 'baseline', 'org', 'vendors', 'drivers', 'levers', 'validate', 'apply']);
    expect(new Set(seen.statuses)).toEqual(new Set(['brewing']));

    const status = await lifecycleOf(brewed);
    expect(status.status).toBe('ready');
    expect(status.error).toBeNull();
    expect(status.jobId).toBe(result.jobId);
    expect(status.steps.map((s) => [s.key, s.state])).toEqual(
      ['profile', 'baseline', 'org', 'vendors', 'drivers', 'levers', 'validate', 'apply'].map((k) => [k, 'done']),
    );
    expect(status.steps.every((s) => s.startedAt !== null && s.finishedAt !== null && s.label.length > 0)).toBe(true);

    // The tenant record: status active, the drafted currency and years; slug and name as created.
    const [t] = await withTenant(app.db, brewed, actor, (tx) => tx.select().from(schema.tenant));
    expect(t).toMatchObject({ slug: 'ee', name: 'Example Energy', status: 'active', lifecycle: 'ready', currency: 'USD', base_year: 2026, target_year: 2027 });

    // Changesets: the AI's draft is one ai_reconfig changeset on the tenant defaults, then the copied presets (seed).
    expect(result.changesets[0]).toMatchObject({ scope: null, origin: 'ai_reconfig' });
    expect(result.changesets.filter((c) => c.origin === 'ai_reconfig')).toHaveLength(1);
    const origins = await withTenant(app.db, brewed, actor, (tx) => tx.execute(sql`select origin, scenario_id is null as defaults, count(*)::int as n from changeset group by 1, 2 order by 1, 2`));
    expect(origins.rows).toContainEqual({ origin: 'ai_reconfig', defaults: true, n: 1 });

    // A tuned per-lever value went in through the AI's changeset.
    const tuned = await withTenant(app.db, brewed, actor, (tx) =>
      tx.execute(sql`select v.value::float8 as value, c.origin from variable_value v join change ch on ch.target = 'variable_value' and ch.key = v.var_key and ch.member_key = v.member_key join changeset c on c.id = ch.changeset_id where c.scenario_id is null and v.var_key = 'lev.start' and v.member_key = 'L03'`),
    );
    expect(tuned.rows).toEqual([{ value: 6, origin: 'ai_reconfig' }]);

    // The tenant's scenarios exist: the five presets, locked, the default marked.
    const scenarios = await scenariosOf(brewed);
    expect(scenarios.map((s) => s.key).sort()).toEqual(spec.reference.scenarios.scenarios.map((s) => s.id).sort());
    expect(scenarios.every((s) => s.kind === 'preset' && s.locked)).toBe(true);
    expect(scenarios.filter((s) => s.is_default).map((s) => s.key)).toEqual([spec.reference.scenarios.default_scenario]);

    // The data: lines, contracts (sourcing), lever links; every preset has its calc_run.
    const counts = await withTenant(app.db, brewed, actor, async (tx) => ({
      lines: (await tx.execute(sql`select count(*)::int as n from line_item`)).rows[0],
      contracts: (await tx.execute(sql`select count(*)::int as n from dimension_member where dim_key = 'contract'`)).rows[0],
      levers: (await tx.execute(sql`select count(*)::int as n from line_item_lever`)).rows[0],
      calc: (await tx.execute(sql`select count(distinct scenario_id)::int as n from calc_run`)).rows[0],
    }));
    const f = fixture();
    expect(counts.lines).toEqual({ n: f.steps.baseline.baseline.dimensions.find((x) => x.dim === 'line')!.members.length });
    expect(counts.contracts).toEqual({ n: f.steps.vendors.contracts.length });
    expect((counts.levers as { n: number }).n).toBeGreaterThan(0);
    expect(counts.calc).toEqual({ n: scenarios.length });

    // The engine evaluates the new tenant from the database with no errors: finite headline cells everywhere.
    const results = await evaluateTenant(brewed);
    expect(Object.keys(results).sort()).toEqual(['defaults', ...scenarios.map((s) => s.key)].sort());
    for (const [scope, cells] of Object.entries(results)) for (const [n, v] of Object.entries(cells)) expect(Number.isFinite(v), `${scope} ${n}`).toBe(true);
    expect(results.defaults!['base.total']).toBeGreaterThan(0);

    // The ready mail went to the custodian; the review and the request are kept in the tenant's object store.
    // The link opens the default preset: the web app's /$tenant/$scenario route.
    const defaultPreset = scenarios.find((s) => s.is_default)!;
    expect(mailer.outbox).toEqual([{ to: SEED_ACTOR_EMAIL, tenantName: 'Example Energy', link: `https://glidepath.example.test/ee/${defaultPreset.id}` }]);
    expect(result.mailed).toBe(true);
    const objects = new PostgresObjectStore(app.db, brewed, actor);
    const review = JSON.parse(new TextDecoder().decode((await objects.get('ai', generateReviewKey(result.jobId)))!.bytes));
    expect(review).toMatchObject({ source: 'fixture', validation: { ok: true } });
    expect(review.flags.some((x: { kind: string }) => x.kind === 'neutral_driver')).toBe(true);
    expect(await objects.get('ai', REQUEST_KEY)).not.toBeNull();
  });

  it('a ready tenant is left alone by a second run (test)', async () => {
    const before = await scenariosOf(brewed);
    const again = await runGenerate(ctxFor(brewed), { tenantId: brewed, userId: actor }, deps({ GENERATE_FIXTURE: '1' }));
    expect(again.status).toBe('skipped');
    expect(await scenariosOf(brewed)).toEqual(before);
  });

  it('an overlapping run that finds the tenant made ready meanwhile leaves it ready (test)', async () => {
    const id = await newTenant('eo', 'Example Overlap Co');
    // Run B starts while the tenant is brewing; run A finishes first (here: inside B's validate step).
    let raced = false;
    const d = deps(
      { GENERATE_FIXTURE: '1', GENERATE_STEP_DELAY_MS: '1' },
      {
        sleep: async () => {
          const s = await lifecycleOf(id);
          const running = s.steps.find((x) => x.state === 'running')?.key;
          if (running === 'apply' && !raced) {
            raced = true;
            await runGenerate(ctxFor(id), { tenantId: id, userId: actor, request: request() }, deps({ GENERATE_FIXTURE: '1' }));
          }
        },
      },
    );
    const b = await runGenerate(ctxFor(id), { tenantId: id, userId: actor, request: request() }, d);
    expect(raced).toBe(true);
    expect(b.status).toBe('skipped');
    const status = await lifecycleOf(id);
    expect(status.status).toBe('ready');
    expect(status.error).toBeNull();
    expect((await scenariosOf(id)).length).toBe(spec.reference.scenarios.scenarios.length);
  });

  it('no sign-in token and no fixture: fails fast with ai_not_configured on the first step, naming `claude setup-token`; a retry with the fixture re-runs it from the kept request (test)', async () => {
    const id = await newTenant('ex', 'Example Retry Co');
    // UAT-03: the summaries of the wizard's uploads are kept with the request, so the retry drafts with them too
    //    The request names the stored files; the brew reads and summarises them (a missing one is listed with an error).
    const csv = 'Application,Cost\nCRM,340\n';
    await new PostgresObjectStore(app.db, id, actor).put('imports', 'onboarding/1-apps.csv', new TextEncoder().encode(csv), { contentType: 'text/csv' });
    const refs = [
      { name: 'apps.csv', kind: 'application_inventory', format: 'csv', bytes: csv.length, key: 'onboarding/1-apps.csv' },
      { name: 'gone.xlsx', kind: 'hardware', format: 'xlsx', bytes: 10, key: 'onboarding/2-gone.xlsx' },
    ];
    const uploads = [
      { name: 'apps.csv', kind: 'application_inventory', format: 'csv', bytes: csv.length, truncated: false, sheets: [{ name: 'apps', rows: 1, columns: 2, headers: ['Application', 'Cost'], sample: [['CRM', '340']] }] },
      { name: 'gone.xlsx', kind: 'hardware', format: 'xlsx', bytes: 10, truncated: false, sheets: [], error: 'The uploaded file is no longer stored.' },
    ];
    const err = await runGenerate(ctxFor(id), { tenantId: id, userId: actor, request: { ...request(), uploads: refs } }, deps({})).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GenerateJobError);
    expect((err as GenerateJobError).code).toBe('ai_not_configured');
    const failed = await lifecycleOf(id);
    expect(failed.status).toBe('failed');
    expect(failed.error).toEqual({ step: 'profile', message: 'Claude CLI is not signed in: run `claude setup-token` and set CLAUDE_CODE_OAUTH_TOKEN' });
    expect(failed.steps.find((s) => s.key === 'profile')!.state).toBe('failed');
    expect(failed.steps.filter((s) => s.key !== 'profile').every((s) => s.state === 'pending')).toBe(true);
    expect(await scenariosOf(id)).toEqual([]);

    // The retry route enqueues tenantId + userId only: the job reads the kept request.
    const retried = await runGenerate(ctxFor(id), { tenantId: id, userId: actor }, deps({ GENERATE_FIXTURE: '1' }));
    expect(retried.status).toBe('ready');
    const retriedReview = JSON.parse(new TextDecoder().decode((await new PostgresObjectStore(app.db, id, actor).get('ai', generateReviewKey(retried.jobId)))!.bytes));
    expect(retriedReview.request.uploads).toEqual(uploads);
    const ok = await lifecycleOf(id);
    expect(ok.status).toBe('ready');
    expect(ok.error).toBeNull();
    expect(ok.steps.every((s) => s.state === 'done')).toBe(true);
    expect((await scenariosOf(id)).length).toBe(spec.reference.scenarios.scenarios.length);
    // NXT-06: the run record of the brew (a fixture: never counted as an actual by generate_run_actuals)
    const [row] = await withTenant(app.db, id, actor, (tx) => tx.select({ d: schema.tenant.lifecycle_detail }).from(schema.tenant));
    expect((row!.d as { run?: unknown }).run).toMatchObject({ provider: 'claude-cli', source: 'fixture', tokens: expect.any(Number), durationMs: expect.any(Number) });
    expect(ok).not.toHaveProperty('run');
  });

  it('a draft that fails validation marks the tenant failed at validate and writes nothing (test)', async () => {
    const id = await newTenant('ev', 'Example Invalid Co');
    const bad = fixture();
    // VR01: a domain whose ownership no longer sums to 1.
    const share = bad.steps.org.org.values.find((v) => v.variable === 'org.dom_share')!;
    share.perMember = share.perMember!.map((e) => (e.key === 'corporate_applications,vp_corporate' ? { ...e, value: 0.4 } : e));
    const d = deps({}, { model: () => ({ client: createFixtureModelClient(bad), source: 'fixture' }) });
    await expect(runGenerate(ctxFor(id), { tenantId: id, userId: actor, request: request() }, d)).rejects.toMatchObject({ code: 'invalid_draft', step: 'validate' });
    const status = await lifecycleOf(id);
    expect(status.status).toBe('failed');
    expect(status.error!.step).toBe('validate');
    expect(status.error!.message).toMatch(/VR01/);
    expect(status.error!.message).not.toMatch(/\n/);
    expect(status.steps.map((s) => s.state)).toEqual(['done', 'done', 'done', 'done', 'done', 'done', 'failed', 'pending']);
    expect(await scenariosOf(id)).toEqual([]);
    const [t] = await withTenant(app.db, id, actor, (tx) => tx.select({ status: schema.tenant.status }).from(schema.tenant));
    expect(t!.status).toBe('setup');
  });

  it('a model error is recorded on its step with the key scrubbed from the reason (test)', async () => {
    const id = await newTenant('ek', 'Example Key Co');
    const inner = createFixtureModelClient(fixture());
    const leaky: ModelClient = {
      run: (step, input) =>
        step.id === 'generate-org' ? Promise.reject(new Error(`401 invalid key ${OPENROUTER_TEST_KEY}\nretry later`)) : inner.run(step, input),
    };
    const d = deps({ OPENROUTER_API_KEY: OPENROUTER_TEST_KEY }, { model: () => ({ client: leaky, source: 'provider' }) });
    const err = await runGenerate(ctxFor(id), { tenantId: id, userId: actor, request: request() }, d).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GenerateJobError);
    expect(String((err as Error).message)).not.toContain(OPENROUTER_TEST_KEY);
    const status = await lifecycleOf(id);
    expect(status.error).toEqual({ step: 'org', message: 'Error: 401 invalid key [redacted] retry later' });
    expect(JSON.stringify(status)).not.toContain(OPENROUTER_TEST_KEY);
  });

  // The sample tenant drafts authored from public sources: fixture mode picks each by the company name of the request.
  it.each([
    { slug: 'bp', name: 'BP', clientType: 'other', industry: 'Integrated energy (oil, gas and low carbon)', neutral: true },
    { slug: 'united-airlines', name: 'United Airlines', clientType: 'airline', industry: 'Passenger airline', neutral: false },
  ])('sample draft $name: brewed in fixture mode, ready, every preset evaluates with no engine errors (test)', async ({ slug, name, clientType, industry, neutral }) => {
    const id = await newTenant(slug, name, clientType, industry);
    const sample = GenerateFixture.parse(generateFixtureFor({ tenant: { slug, name } }));
    expect(sample.request.tenant.name).toBe(name);
    const out = await runGenerate(ctxFor(id), { tenantId: id, userId: actor, jobId: randomUUID(), request: { companyName: name, clientType, industry, answers: sample.request.answers } }, deps({ GENERATE_FIXTURE: '1' }));
    expect(out.status).toBe('ready');
    const status = await lifecycleOf(id);
    expect(status.status).toBe('ready');
    expect(status.steps.every((s) => s.state === 'done')).toBe(true);

    const [t] = await withTenant(app.db, id, actor, (tx) => tx.select().from(schema.tenant));
    expect(t).toMatchObject({ slug, name, status: 'active', lifecycle: 'ready', currency: 'USD', base_year: 2026, target_year: 2027 });
    const counts = await withTenant(app.db, id, actor, async (tx) => ({
      lines: (await tx.execute(sql`select count(*)::int as n from line_item`)).rows[0],
      contracts: (await tx.execute(sql`select count(*)::int as n from dimension_member where dim_key = 'contract'`)).rows[0],
    }));
    expect(counts.lines).toEqual({ n: sample.steps.baseline.baseline.dimensions.find((x) => x.dim === 'line')!.members.length });
    expect(counts.contracts).toEqual({ n: sample.steps.vendors.contracts.length });

    // The validation ran the engine on the defaults and every preset with no error; the engine agrees from the database.
    const objects = new PostgresObjectStore(app.db, id, actor);
    const review = JSON.parse(new TextDecoder().decode((await objects.get('ai', generateReviewKey(out.jobId)))!.bytes));
    expect(review).toMatchObject({ source: 'fixture', validation: { ok: true }, request: { tenant: { slug, name }, clientType } });
    expect(review.validation.entries.filter((e: { severity: string }) => e.severity === 'error')).toEqual([]);
    expect(review.flags.some((x: { kind: string }) => x.kind === 'neutral_driver')).toBe(neutral);
    const scenarios = await scenariosOf(id);
    expect(scenarios.length).toBe(spec.reference.scenarios.scenarios.length);
    const results = await evaluateTenant(id);
    expect(Object.keys(results).sort()).toEqual(['defaults', ...scenarios.map((s) => s.key)].sort());
    for (const [scope, cells] of Object.entries(results)) for (const [n, v] of Object.entries(cells)) expect(Number.isFinite(v), `${name} ${scope} ${n}`).toBe(true);
    const lineTotal = sample.steps.baseline.baseline.values.find((v) => v.variable === 'line.amount')!.perMember!.reduce((s, e) => s + e.value, 0);
    expect(results.defaults!['base.total']).toBeCloseTo(lineTotal, 6);
  });

  it('once ready, the seed warmer\'s solver runs are filed for the new tenant (custodian), so its Cockpit and Path open with results (test)', async () => {
    const id = await newTenant('ew', 'Example Warm Co');
    let report: WarmReport | null = null;
    const asked: { tenantId: string; userId: string }[] = [];
    const out = await runGenerate(
      ctxFor(id),
      { tenantId: id, userId: actor, jobId: randomUUID(), request: request() },
      deps(
        { GENERATE_FIXTURE: '1' },
        {
          warm: async (who) => {
            asked.push({ ...who });
            // Ready and committed before the warm starts: the presets have their calc runs (the cache key's input hash).
            expect((await lifecycleOf(id)).status).toBe('ready');
            report = await warmReadyTenant({ db: app.db, ...who, deps: defaultSolverDeps() });
          },
        },
      ),
    );
    expect(out.status).toBe('ready');
    expect(asked).toEqual([{ tenantId: id, userId: actor }]);
    const r = report as WarmReport | null;
    expect(r).not.toBeNull();
    expect(r!.entries.map((e) => [e.problem, e.preset, e.status])).toEqual(WARM_JOBS.map((j) => [j.problem, j.preset, 'ran']));
    const runs = await withTenant(app.db, id, actor, (tx) =>
      tx.execute(sql`select r.status, r.spec->>'problem' as problem, s.key, r.spec->'cache'->>'inputHash' = (select c.input_hash from calc_run c where c.scenario_id = s.id order by c.created_at desc limit 1) as current from solver_run r join scenario s on s.id = r.scenario_id order by r.created_at`),
    );
    expect(runs.rows).toEqual(WARM_JOBS.map((j) => ({ status: 'done', problem: j.problem, key: j.preset, current: true })));
  }, 300_000);

  it('a warm that fails leaves the brew ready, its result as it was, and logs one line (test)', async () => {
    const id = await newTenant('ef', 'Example Fail Warm Co');
    const lines: string[] = [];
    const out = await runGenerate(
      ctxFor(id),
      { tenantId: id, userId: actor, jobId: randomUUID(), request: request() },
      deps({ GENERATE_FIXTURE: '1' }, { warm: () => Promise.reject(new Error('solver away')), log: (m) => void lines.push(m) }),
    );
    expect(out.status).toBe('ready');
    expect((await lifecycleOf(id)).status).toBe('ready');
    expect(lines).toEqual(['tenant warm failed']);
  });

  it('the seeded reference tenant is untouched: values, members, scenarios, changesets, calc runs and its engine results (test)', async () => {
    expect(await aaSnapshot()).toEqual(aaBefore);
  });
});

/**
 * TEN-04: an owner may fill a brewing tenant by importing a bundle (server routes/tenancy), which makes it ready with no
 * job and no steps in one transaction, holding the tenant row lock. `importMadeReady` writes exactly that lifecycle.
 * Whenever the import lands, the brew must not write over the ready tenant: no step, no failure, no apply.
 */
describe('TEN-04 tenant.generate after a bundle import made the tenant ready', { timeout: 180_000 }, () => {
  const importMadeReady = (tenantId: string): Promise<unknown> =>
    withTenant(app.db, tenantId, actor, async (tx) => {
      expect((await getTenantLifecycle(tx, { forUpdate: true }))?.status).not.toBe('ready');
      return setTenantLifecycle(tx, { status: 'ready', steps: [], jobId: null, at: new Date('2026-12-04T09:00:00.000Z') });
    });
  const untouched = async (tenantId: string): Promise<void> => {
    const status = await lifecycleOf(tenantId);
    expect(status).toMatchObject({ status: 'ready', steps: [], error: null, jobId: null, updatedAt: '2026-12-04T09:00:00.000Z' });
    expect(await scenariosOf(tenantId)).toEqual([]);
  };

  it('the import before the job ran: the job is skipped and writes nothing (test)', async () => {
    const id = await newTenant('ti-before', 'Import Before Co');
    await importMadeReady(id);
    const out = await runGenerate(ctxFor(id), { tenantId: id, userId: actor, request: request() }, deps({ GENERATE_FIXTURE: '1' }));
    expect(out.status).toBe('skipped');
    await untouched(id);
  });

  it('the import during a model step: the job stops at its next step, applies nothing and leaves the tenant ready (test)', async () => {
    const id = await newTenant('ti-during', 'Import During Co');
    let imported = false;
    const d = deps(
      { GENERATE_FIXTURE: '1', GENERATE_STEP_DELAY_MS: '1' },
      {
        sleep: async () => {
          const running = (await lifecycleOf(id)).steps.find((x) => x.state === 'running')?.key;
          if (running === 'baseline' && !imported) {
            imported = true;
            await importMadeReady(id);
          }
        },
      },
    );
    const out = await runGenerate(ctxFor(id), { tenantId: id, userId: actor, request: request() }, d);
    expect(imported).toBe(true);
    expect(out.status).toBe('skipped');
    await untouched(id);
  });

  it('the import while the job is at its apply step: the apply finds the tenant ready, writes nothing and the job is skipped (test)', async () => {
    const id = await newTenant('ti-apply', 'Import Apply Co');
    let imported = false;
    const d = deps(
      { GENERATE_FIXTURE: '1', GENERATE_STEP_DELAY_MS: '1' },
      {
        sleep: async () => {
          const running = (await lifecycleOf(id)).steps.find((x) => x.state === 'running')?.key;
          if (running === 'apply' && !imported) {
            imported = true;
            await importMadeReady(id);
          }
        },
      },
    );
    const out = await runGenerate(ctxFor(id), { tenantId: id, userId: actor, request: request() }, d);
    expect(imported).toBe(true);
    expect(out).toMatchObject({ status: 'skipped', changesets: [] });
    await untouched(id);
  });
});
