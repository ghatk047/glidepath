import { randomUUID } from 'node:crypto';
import { BaselineGroupBy, WS_PROTOCOL_VERSION, viewNames } from '@glidepath/api-contract';
import { createAiReconfigJob, createAskJob, createInvite, getTenantLifecycle, schema, sql, updateAskJob, updateSolverRun, withTenant } from '@glidepath/data-access';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/server';
import { VirtualAuthenticator } from '../../src/auth/testing/virtual-authenticator';
import type { TestSocket } from '../../src/session/testing/ws-client';
import { bytesOf, cellValues, loadBook, setDefault } from './book';
import type { Book } from './book';
import { Browser, LeakClient } from './client';
import type { Body, Captured } from './client';
import { Markers, digest, globalRowsOf, leaves, rowsOfTenant, tenantTables } from './oracle';
import type { Leaf, TenantTable } from './oracle';
import { OTHERS, Probe, requestTokens } from './probe';
import type { Other, World } from './probe';
import { BENCHMARK_ID, COPY_NAME, ORIGIN, SLUG, TENANT_ID, USERS, openLeakStack, presetOf } from './stack';
import type { LeakStack, TenantName, UserName } from './stack';

/**
 * G7 at the route level (QA-03; 04 section 1 "cross-tenant leak test", 06 section 4 "three tenants"). Three
 * tenants are seeded as the migrate step seeds a tenant (test/leak/stack.ts): `aa` (tenant A), `zz` (B) and a
 * copy of `aa` (C). B and C first use the same routes on their own data, so every tenant table holds rows of
 * both. Then every route of the server's router, and the WS session, is called as tenant A:
 *
 * - on tenant A's own data (it must work), by tenant A's owner and by a user who is also a member of the copy;
 * - aimed at B's and C's rows (their ids under tenant A's path, and their own paths by a non-member): refused
 *   with the same 404 as an id or tenant that does not exist;
 *
 * and every answer and WS frame is looked through for values only B or C have, while B's and C's rows, read by a
 * superuser after every call, must stay exactly as they were (probe.ts, oracle.ts). The route list is read from
 * the composed server's router: a route without a case here fails the discovery test.
 */

let stack: LeakStack;
let w: World;
let tables: { tenant: TenantTable[]; global: TenantTable[] };

/** An idempotency key B and C used: tenant A sending it must get its own commit, never their replay. */
const SHARED_REQUEST = 'rq-leak-shared';
/** MAX's key, used in the copy first and then in tenant A. */
const MAX_REQUEST = 'rq-leak-max';

/** Each tenant's edits: numbers with enough digits to be recognised wherever they surface. */
const EDIT: Record<TenantName, { net: number; pct: number; pin: number; tmp: number; def: number; again: number }> = {
  A: { net: 112.34571, pct: 0.064217, pin: 71.246813, tmp: 0.057913, def: 109.87651, again: 113.57913 },
  B: { net: 104.32179, pct: 0.073109, pin: 77.123456, tmp: 0.061137, def: 101.23457, again: 103.98761 },
  C: { net: 96.873117, pct: 0.051713, pin: 81.543219, tmp: 0.044419, def: 98.765437, again: 97.13579 },
};
/** Each tenant's override of the benchmark BENCHMARK_ID (BMK-03), set in act(). */
const BMK: Record<TenantName, number> = { A: 0.7319427, B: 0.6182739, C: 0.5294613 };

/** Each tenant's own share for lever L03 (SQW-01, a lever_quality member), set in act(). */
const QUAL: Record<TenantName, number> = { A: 0.371941, B: 0.428317, C: 0.519173 };

/** Each tenant's own overlap dial for the pair L03 × L06 (LIX-01, a lever_overlap member), set in act(). */
const OVL: Record<TenantName, number> = { A: 0.263917, B: 0.581729, C: 0.714283 };

/** Each tenant's own architects FTE (every month) and own demand of L03 on them (CAP-01: capacity_role and lever_demand members), set in act(). */
const CAP_FTE: Record<TenantName, number> = { A: 3.141593, B: 5.271828, C: 7.389056 };
const CAP_DEMAND: Record<TenantName, number> = { A: 4.472136, B: 6.164414, C: 8.246211 };

/** Tenant A's own edits. */
const OWN = { net: 117.25931, again: 116.41327, pct: 0.088813, def: 107.31337, preview: 111.11923 };

/** Ids of B's and C's rows, made through the routes by their own users. */
interface OtherIds {
  presetC: string;
  fork: string;
  copy: string;
  changesets: { edit: string; pin: string; tmp: string; revert: string; import: string };
  quickRun: string;
  /** The tenant's own journal run (MUS-03): its first edit recorded one automatically. */
  journalRun: string;
  saveRun: string;
  queuedRun: string;
  exportId: string;
  importId: string;
  /** INV-01: the tenant's own queued inventory import (the leak stack records the job, it never runs it). */
  invImportId: string;
  aiJob: string;
  /** ASK-01: the tenant's own finished ask, by its own user. */
  askId: string;
  /** QNT-04 jobs on the fork: a CVaR frontier and Sobol indices (queued; the leak stack only records solver jobs). */
  quantRuns: string[];
  /** The raw token of the tenant's own invite (TEN-02), for the accept case. */
  inviteToken: string;
}
const other = {} as Record<Other, OtherIds>;

/** QNT-04 problems with small parameters (the jobs are recorded, never run, in the leak stack). */
const SOBOL = { problem: 'sobol', params: { output: 'res.net[]', top: 3, samples: 64, bootstrap: 50 } } as const;
const CVAR = { problem: 'cvar_frontier', params: { output: 'res.net[]', points: 2, scenarios: 40, levers: ['L01', 'L03'] } } as const;

/** Tenant A's ids, filled by its own calls in route order. */
const A = {
  presetC: presetOf('A', 'C'),
  presetD: presetOf('A', 'D'),
  fork: '',
  version: 0,
  created: '',
  journalRun: '',
  run: '',
  queuedRun: '',
  exportId: '',
  importId: '',
  invImportId: '',
  studyImportId: '',
  aiJob: '',
  askId: '',
  askReadyId: '',
  book: null as Book | null,
  outputs: [] as string[],
  passkey: null as { authenticator: VirtualAuthenticator; options: PublicKeyCredentialCreationOptionsJSON } | null,
  passkeyBrowser: null as Browser | null,
  loginOptions: null as PublicKeyCredentialRequestOptionsJSON | null,
  /** The tenant tenant A's owner created through `POST /api/onboarding` (brewing). */
  onboarded: '',
  /** The token of the invite tenant A's owner sent to an address of nobody who is signed in here. */
  inviteToken: '',
  /** Tenant A's own bundle (TEN-03), exported by its owner. */
  bundle: null as unknown,
};

const at = (slug: string, path: string): string => `/api/t/${slug}${path}`;
const own = (path: string): string => at(SLUG.A, path);
const json = (v: unknown): Body => ({ json: v });

function okJson<T = Record<string, unknown>>(c: Captured, ...statuses: number[]): T {
  if (!statuses.includes(c.status)) throw new Error(`setup: ${c.method} ${c.path} answered ${c.status}: ${c.text.slice(0, 600)}`);
  return c.json as T;
}

/** The latest sign-in link sent to `email` after `before` links. */
async function linkFor(email: string, before: number): Promise<string> {
  for (let i = 0; i < 300; i++) {
    const found = stack.links.slice(before).find((l) => l.includes('token='));
    if (found) return found;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`no sign-in link for ${email}`);
}

/** A `contract` member only `slug` holds, with words and numbers of its own (SRC-07 sourcing routes). */
const ownContract = (slug: string) => ({
  label: `${slug}-only contract`,
  attrs: {
    vendor_name: `${slug}-only supplier`, vendor: null, category: `${slug}-only category`, lines: [], start_month: '2025-06',
    term_months: 36, renewal_month: '2027-06', notice_days: 90, escalator_pct: 0.03, auto_renew: 0, target_cut_pct: 0.07,
    source: `${slug}-only source`, confidence: 'L',
  },
  sort: 999,
  active: true,
});

/**
 * A tenant uses the routes on its own data, as its own user: edits, a pin, a relabel, an undo, a copy, solver
 * runs, an export, an upload and its apply, and the two tables no route writes yet.
 *
 * Tenant A runs it too, before the markers are built (`preset: 'D'`, no idempotency key): what makes a value a
 * marker of B or C is then that B or C hold it and tenant A does not, not that tenant A has not yet done the same
 * kind of work. Without it the vocabulary of those rows (`application/json` of a stored file, the `user` actor of
 * an audit row, `solver` of a job) would count as another tenant's, and every answer would look like a leak.
 */
async function act(client: LeakClient, b: Browser, t: TenantName, o: { preset: string; requestId?: string }): Promise<OtherIds> {
  const slug = SLUG[t];
  const req = (method: string, path: string, body?: Body) => client.request(b, method, at(slug, path), body);
  const presetC = presetOf(t, o.preset);
  const { scenarios } = okJson<{ scenarios: { id: string; version: number }[] }>(await req('GET', '/scenarios'), 200);
  const v = scenarios.find((s) => s.id === presetC)!.version;
  type Result = { changesetId: string; scenarioId: string; version: number };
  const edit = okJson<Result>(
    await req('POST', '/changesets', json({
      scenarioId: presetC,
      baseVersion: v,
      ...(o.requestId === undefined ? {} : { clientRequestId: o.requestId }),
      changes: [{ target: 'variable', key: 'g.target_net', member: '', value: EDIT[t].net }],
    })),
    200,
  );
  const fork = edit.scenarioId;
  type Member = { key: string; label: string; attrs: Record<string, unknown>; sort: number | null; active: boolean };
  const members = okJson<{ dimensions: Record<string, Member[]> }>(await req('GET', '/members'), 200);
  // A structural change replaces the member's whole row, so its attributes are carried over with the new label.
  const vendor = members.dimensions.vendor![0]!;
  const relabelled = { label: `${slug}-only vendor`, attrs: vendor.attrs, sort: vendor.sort, active: vendor.active };
  const pin = okJson<Result>(
    await req('POST', '/changesets', json({
      scenarioId: fork,
      baseVersion: edit.version,
      changes: [
        { target: 'override', key: 'res.net', member: '', value: EDIT[t].pin, note: `${slug}-only pin` },
        { target: 'variable', key: 'g.target_pct', member: '', value: EDIT[t].pct },
        { target: 'structural', key: 'vendor', member: vendor.key, value: relabelled },
        // SRC-07: a contract of the tenant's own (the sourcing routes read the contract members).
        { target: 'structural', key: 'contract', member: `c_${slug.replace(/-/g, '_')}_only`, value: ownContract(slug) },
      ],
    })),
    200,
  );
  const tmp = okJson<Result>(
    await req('POST', '/changesets', json({ scenarioId: fork, baseVersion: pin.version, changes: [{ target: 'variable', key: 'g.target_pct', member: '', value: EDIT[t].tmp }] })),
    200,
  );
  const revert = okJson<Result>(await req('POST', `/changesets/${tmp.changesetId}/revert`, json({ baseVersion: tmp.version })), 200);
  const copy = okJson<{ id: string }>(await req('POST', '/scenarios', json({ mode: 'copy', from: fork, label: `${slug}-only scenario` })), 201);
  okJson(await req('PATCH', `/scenarios/${copy.id}`, json({ label: `${slug}-only renamed` })), 200);
  const sensitivity = okJson<{ id: string; result: { metrics: Record<string, number> } }>(
    await req('POST', '/solver-runs/quick', json({ scenarioId: fork, spec: { problem: 'sensitivity', params: { method: 'tornado', outputs: ['res.net[]'] } } })),
    200,
  );
  // The run's own metric for the output cell, as the wire keys it (`res.net[]`, API-13's `wireMetricKey`).
  const net = sensitivity.result.metrics['res.net[]'];
  if (net === undefined) throw new Error(`setup: the ${slug} tornado run reported no res.net[]: ${JSON.stringify(sensitivity.result.metrics)}`);
  const seek = okJson<{ id: string }>(
    await req('POST', '/solver-runs/quick', json({
      scenarioId: fork,
      save: true,
      spec: { problem: 'goal_seek', params: { var: 'lev.L01.cut[]', output: 'res.net[]', target: net } },
    })),
    200,
  );
  const queued = okJson<{ id: string }>(await req('POST', '/solver-runs', json({ scenarioId: fork, spec: { problem: 'min_risk_mix', params: {} } })), 201);
  const quantRuns: string[] = [];
  for (const spec of [CVAR, SOBOL]) quantRuns.push(okJson<{ id: string }>(await req('POST', '/solver-runs', json({ scenarioId: fork, spec })), 201).id);
  const exported = okJson<{ id: string; file: { id: string } }>(await req('POST', '/exports', json({ scenarioIds: [fork], sheets: ['Targets'] })), 201);
  const file = await req('GET', `/files/${exported.file.id}`);
  okJson(file, 200);
  const book = await loadBook(file.bytes);
  setDefault(book, 'g.target_net', EDIT[t].def);
  const upload = okJson<{ id: string }>(
    await req('POST', `/imports?filename=${encodeURIComponent(`${slug}-only edits.xlsx`)}`, { bytes: await bytesOf(book), contentType: 'application/octet-stream' }),
    201,
  );
  const invImport = okJson<{ id: string }>(
    await req('POST', '/inventory/imports', json({ name: `${slug}-only sites.csv`, contentBase64: Buffer.from(`site,name\nS1,${slug}-only site\n`).toString('base64') })),
    202,
  );
  await stack.settled();
  const preview = okJson<{ status: string }>(await req('GET', `/imports/${upload.id}`), 200);
  if (preview.status !== 'awaiting_review') throw new Error(`setup: the ${slug} import preview ended ${JSON.stringify(preview)}`);
  const applied = okJson<{ changesetId: string }>(await req('POST', `/imports/${upload.id}/apply`, json({ accept: 'all', decisions: [] })), 200);

  // Tables no route writes yet (AI reconfiguration, market snapshots, invites): rows of the tenant, as its own user.
  const user = { A: USERS.ana, B: USERS.bob, C: USERS.cleo }[t];
  let aiJob = '';
  let askId = '';
  let inviteToken = '';
  await withTenant(stack.app.db, TENANT_ID[t], user.id, async (tx) => {
    aiJob = (await createAiReconfigJob(tx, { prompt: `${slug}-only prompt`, plan: { note: `${slug}-only plan` }, status: 'review' })).id;
    // ASK-01: a finished ask of the tenant's own user (no route writes a finished one without the worker).
    const ask = await createAskJob(tx, { scenario_id: fork, scenario_version: 0, question: `${slug}-only question` });
    askId = ask.id;
    await updateAskJob(tx, ask.id, {
      status: 'ready',
      intent: 'what_if',
      result: { stage: 'done', calls: [{ tool: 'set_input', args: {}, status: 'ok', change: { var: 'lev.start', member: 'L03', label: 'Start', memberLabel: `${slug}-only lever`, unit: 'month', from: 3, to: 4 } }], answer: [{ kind: 'label', text: `${slug}-only answer` }], explainCells: [] },
    });
    const source = randomUUID();
    await tx.insert(schema.source).values({
      tenant_id: TENANT_ID[t], id: source, code: `${slug}-only-feed`, kind: 'market', title: `${slug}-only market feed`, url: null, as_of: '2026-11-20',
    });
    await tx.insert(schema.market_snapshot).values({
      tenant_id: TENANT_ID[t], id: randomUUID(), as_of: '2026-11-20', payload: { feed: `${slug}-only feed`, px: EDIT[t].again }, source_id: source, applied_changeset_id: null,
    });
    // TEN-02: an invite (manual migration 0008); the onboarding routes (ONB-03) will write these
    inviteToken = (await createInvite(tx, { email: `${slug}-only-invitee@example.test`, role: 'viewer', expiresAt: new Date('2099-01-01T00:00:00Z') })).token;
  });
  // BMK-03: the tenant's own value for a global benchmark (a bmk_override member, after the import is applied)
  okJson(await req('POST', `/benchmarks/${BENCHMARK_ID}/override`, json({ value: BMK[t] })), 200);

  // SQW-01: the tenant's own savings-quality share for a lever (a lever_quality member)
  okJson(await req('POST', '/quality/levers/L03', json({ scenarioId: presetC, hard: QUAL[t] })), 200);

  // LIX-01: the tenant's own overlap dial for a pair of levers (a lever_overlap member)
  okJson(await req('POST', '/interactions/L03/L06', json({ scenarioId: presetC, factor: OVL[t] })), 200);

  // CAP-01: the tenant's own capacity calendar (capacity_role members) and its own demand of a lever (a lever_demand member)
  okJson(await req('PUT', `/capacity/roles/architects?scenarioId=${presetC}`, json({ fte: new Array<number>(12).fill(CAP_FTE[t]) })), 200);
  okJson(await req('PUT', `/capacity/levers/L03?scenarioId=${presetC}`, json({ role: 'architects', total: CAP_DEMAND[t], months: 3, lag: 0 })), 200);

  return {
    presetC,
    fork,
    copy: copy.id,
    changesets: { edit: edit.changesetId, pin: pin.changesetId, tmp: tmp.changesetId, revert: revert.changesetId, import: applied.changesetId },
    quickRun: sensitivity.id,
    journalRun: okJson<{ runs: { id: string }[] }>(await req('GET', '/journal?limit=1'), 200).runs[0]!.id,
    saveRun: seek.id,
    queuedRun: queued.id,
    exportId: exported.id,
    importId: upload.id,
    invImportId: invImport.id,
    aiJob,
    askId,
    quantRuns,
    inviteToken,
  };
}

/**
 * What each side holds that the other never held, in both directions: the values of B's and C's rows for the
 * answers tenant A gets, and the values of tenant A's rows for the frames B's and C's sessions get.
 *
 * The exclusion sets grow: a value either side held at any earlier check stays excluded, because a value two
 * tenants have had is no evidence of a leak either way (a status of `queued`, the same number in two models).
 */
const seen = { A: new Set<Leaf>(), others: new Set<Leaf>() };

async function buildMarkers(): Promise<{ others: Markers; ownOnly: Markers }> {
  const mine = await rowsOfTenant(stack.admin, tables.tenant, 'A');
  const theirs = await Promise.all(OTHERS.map(async (t) => ({ tenant: t as TenantName, rows: await rowsOfTenant(stack.admin, tables.tenant, t) })));
  const global = leaves(await globalRowsOf(stack.admin, tables.global));
  for (const v of leaves([...mine.values()].flat())) seen.A.add(v);
  for (const v of leaves(theirs.flatMap((x) => [...x.rows.values()].flat()))) seen.others.add(v);
  return {
    others: Markers.build(seen.A, global, theirs),
    ownOnly: Markers.build(seen.others, global, [{ tenant: 'A', rows: mine }]),
  };
}

/** B's and C's digests as they are now (after they acted themselves). */
async function rebaseline(): Promise<void> {
  for (const t of OTHERS) w.last[t] = await digest(stack.admin, tables.tenant, TENANT_ID[t]);
}

beforeAll(async () => {
  stack = await openLeakStack();
  const client = new LeakClient(stack);
  const browsers = {} as Record<UserName, Browser>;
  for (const u of Object.keys(USERS) as UserName[]) browsers[u] = await client.signIn(USERS[u]);
  // Tenant A first does the same kinds of work on another preset, so the markers are about tenants, not about
  // which rows exist yet (see `act`). Its own route calls below start from preset C, untouched by this.
  await act(client, browsers.ana, 'A', { preset: 'D' });
  other.B = await act(client, browsers.bob, 'B', { preset: 'C', requestId: SHARED_REQUEST });
  other.C = await act(client, browsers.cleo, 'C', { preset: 'C', requestId: SHARED_REQUEST });
  // MAX (member of A and of the copy) commits in the copy with a key it will send again in tenant A.
  const { scenarios } = okJson<{ scenarios: { id: string; version: number }[] }>(await client.request(browsers.max, 'GET', at(SLUG.C, '/scenarios')), 200);
  const forkC = scenarios.find((s) => s.id === other.C.fork)!;
  okJson(
    await client.request(browsers.max, 'POST', at(SLUG.C, '/changesets'), json({
      scenarioId: forkC.id, baseVersion: forkC.version, clientRequestId: MAX_REQUEST, changes: [{ target: 'variable', key: 'g.target_net', member: '', value: EDIT.C.again }],
    })),
    200,
  );
  await stack.settled();
  tables = await tenantTables(stack.admin);
  w = { stack, client, browsers, tables: tables.tenant, markers: new Markers(), last: { B: new Map(), C: new Map() } };
  w.markers = (await buildMarkers()).others;
  await rebaseline();
}, 600_000);

afterAll(async () => {
  await stack?.close();
});

/**
 * A sourcing view (SRC-07) of tenant A's scenario, by its owner and by a member of the copy; the same view of B's
 * and C's scenarios under tenant A's path, and on their own paths by a non-member: the 404 of an unknown id.
 */
async function sourcingCase(p: Probe, view: 'vendors' | 'renewals' | 'benchmarks'): Promise<void> {
  await p.own(`sourcing ${view}`, 'ana', 'GET', own(`/sourcing/${view}?scenario=${A.fork}`));
  await p.own(`sourcing ${view} by a member of the copy too`, 'max', 'GET', own(`/sourcing/${view}?scenario=${A.presetC}`));
  for (const t of OTHERS) {
    for (const id of [other[t].fork, other[t].presetC]) await p.aimed(`sourcing ${view}`, 'GET', (s) => at(s, `/sourcing/${view}?scenario=${id}`), undefined, t, [id]);
  }
}

// ---------------------------------------------------------------------------------- the cases, one per route

/** What every route is called with as tenant A. Keys are the router's `METHOD path`, in the order they run. */
const CASES: Record<string, (p: Probe) => Promise<void>> = {
  // ----- outside any tenant
  'GET /healthz': async (p) => {
    await p.own('health', 'ana', 'GET', '/healthz');
  },
  'POST /api/auth/magic-link': async (p) => {
    const mine = await p.own('sign-in link', 'ana', 'POST', '/api/auth/magic-link', json({ email: USERS.ana.email }), [202]);
    for (const email of [USERS.bob.email, USERS.cleo.email, 'nobody@example.test']) {
      const r = await p.call("sign-in link for another tenant's user (no account oracle)", 'ana', 'POST', '/api/auth/magic-link', json({ email }), {
        expect: [202],
        echoes: new Set([email]),
      });
      if (r.text !== mine.text) p.problems.push(`the answer for ${email} differs from tenant A's own: ${r.text}`);
    }
  },
  'GET /api/auth/callback': async (p) => {
    const fresh = new Browser(USERS.ana);
    const before = stack.links.length;
    await p.call('sign-in link (fresh browser)', fresh, 'POST', '/api/auth/magic-link', json({ email: USERS.ana.email }), { expect: [202] });
    const link = new URL(await linkFor(USERS.ana.email, before));
    await p.call('sign-in callback (own)', fresh, 'GET', `${link.pathname}${link.search}`, undefined, { expect: [303], echoes: requestTokens(`${link.pathname}${link.search}`, undefined) });
    const me = await p.call('me after the callback', fresh, 'GET', '/api/me', undefined, { expect: [200] });
    expect((me.json as { user: { id: string } }).user.id).toBe(USERS.ana.id);
  },
  'POST /api/auth/passkey/register/options': async (p) => {
    const r = await p.own('passkey registration options', 'ana', 'POST', '/api/auth/passkey/register/options');
    A.passkey = { authenticator: new VirtualAuthenticator(ORIGIN), options: r.json as PublicKeyCredentialCreationOptionsJSON };
  },
  'POST /api/auth/passkey/register/verify': async (p) => {
    const { authenticator, options } = A.passkey!;
    await p.own('passkey registration', 'ana', 'POST', '/api/auth/passkey/register/verify', json({ response: authenticator.create(options), label: 'leak test key' }), [201]);
  },
  'POST /api/auth/passkey/login/options': async (p) => {
    A.passkeyBrowser = new Browser(USERS.ana);
    const r = await p.call('passkey sign-in options (own)', A.passkeyBrowser, 'POST', '/api/auth/passkey/login/options', undefined, { expect: [200] });
    A.loginOptions = r.json as PublicKeyCredentialRequestOptionsJSON;
  },
  'POST /api/auth/passkey/login/verify': async (p) => {
    const response = A.passkey!.authenticator.get(A.loginOptions!);
    await p.call('passkey sign-in (own)', A.passkeyBrowser!, 'POST', '/api/auth/passkey/login/verify', json({ response }), { expect: [200], echoes: requestTokens('/', json({ response })) });
    await p.call('me after the passkey sign-in', A.passkeyBrowser!, 'GET', '/api/me', undefined, { expect: [200] });
  },
  'POST /api/auth/logout': async (p) => {
    await p.call('sign-out (own)', A.passkeyBrowser!, 'POST', '/api/auth/logout', undefined, { expect: [204] });
    await p.call('me after sign-out', A.passkeyBrowser!, 'GET', '/api/me', undefined, { expect: [401] });
  },
  'GET /api/me': async (p) => {
    const r = await p.own('me', 'ana', 'GET', '/api/me');
    expect((r.json as { memberships: { tenantSlug: string }[] }).memberships.map((m) => m.tenantSlug)).toEqual([SLUG.A]);
  },
  'GET /api/tenants': async (p) => {
    const r = await p.own('tenants', 'ana', 'GET', '/api/tenants');
    expect((r.json as { tenants: { slug: string }[] }).tenants.map((t) => t.slug)).toEqual([SLUG.A]);
  },
  // Platform administration: the leak stack names no PLATFORM_ADMIN_EMAILS, so tenant A's users (owners included)
  // are refused, signed out is 401, and nothing of the rules (or of any tenant) comes back.
  'GET /api/admin/domain-access': async (p) => {
    await p.own('domain access rules (not an administrator)', 'ana', 'GET', '/api/admin/domain-access', undefined, [403]);
    await p.call('domain access rules without a session', new Browser(null), 'GET', '/api/admin/domain-access', undefined, { expect: [401] });
  },
  'PUT /api/admin/domain-access': async (p) => {
    const body = json({ domain: 'leak.example', tenant: '*', role: 'editor' });
    await p.own('set a domain access rule (not an administrator)', 'ana', 'PUT', '/api/admin/domain-access', body, [403]);
    await p.own('set a domain access rule (not an administrator, a member of A and the copy)', 'max', 'PUT', '/api/admin/domain-access', body, [403]);
  },
  'DELETE /api/admin/domain-access': async (p) => {
    await p.own('remove a domain access rule (not an administrator)', 'ana', 'DELETE', '/api/admin/domain-access?domain=leak.example&tenant=*', undefined, [403]);
  },
  // NXT-05: a user names only themselves (the session's user; no id in the request), and the people list is for the
  // platform administrators only (none in the leak stack).
  'PUT /api/me/profile': async (p) => {
    const r = await p.own('register under own name', 'ana', 'PUT', '/api/me/profile', json({ name: USERS.ana.name }), [200]);
    expect((r.json as { user: { id: string }; memberships: { tenantSlug: string }[] }).user.id).toBe(USERS.ana.id);
    expect((r.json as { memberships: { tenantSlug: string }[] }).memberships.map((m) => m.tenantSlug)).toEqual([SLUG.A]);
    await p.own('register with a bad name', 'ana', 'PUT', '/api/me/profile', json({ name: 'two\nlines' }), [422]);
    await p.call('register without a session', new Browser(null), 'PUT', '/api/me/profile', json({ name: 'Eve' }), { expect: [401, 403] });
  },
  'GET /api/admin/users': async (p) => {
    await p.own('people list (not an administrator)', 'ana', 'GET', '/api/admin/users', undefined, [403]);
    await p.own('people list (not an administrator, a member of A and the copy)', 'max', 'GET', '/api/admin/users', undefined, [403]);
    await p.call('people list without a session', new Browser(null), 'GET', '/api/admin/users', undefined, { expect: [401] });
  },
  'POST /api/telemetry/view': async (p) => {
    const view = { viewId: '6f1c2a4e-3b5d-4c7e-8f90-a1b2c3d4e5f6', sessionId: 'tab-4f9a1c2e7b', route: 'levers', tenant: SLUG.A, startedAt: new Date().toISOString(), seconds: 3 };
    await p.own('page view with a bad body', 'ana', 'POST', '/api/telemetry/view', json({ ...view, seconds: -1 }), [422]);
    await p.call('page view without a session', new Browser(null), 'POST', '/api/telemetry/view', json(view), { expect: [401, 403] });
  },
  'GET /api/admin/telemetry': async (p) => {
    await p.own('usage report (not an administrator)', 'ana', 'GET', '/api/admin/telemetry', undefined, [403]);
    await p.own('usage report (not an administrator, a member of A and the copy)', 'max', 'GET', '/api/admin/telemetry', undefined, [403]);
    await p.call('usage report without a session', new Browser(null), 'GET', '/api/admin/telemetry', undefined, { expect: [401] });
  },
  'GET /ws/session': async (p) => {
    // The handshake without an upgrade; the session itself is the WS test below.
    await p.own('session handshake without upgrade', 'ana', 'GET', `/ws/session?tenant=${SLUG.A}&scenario=${A.presetC}`, undefined, [426]);
  },

  // ----- read routes
  'GET /api/t/:tenant/bundle': async (p) => {
    await p.own('bundle', 'ana', 'GET', own('/bundle'));
    await p.foreign('bundle', 'GET', (s) => at(s, '/bundle'));
  },
  'GET /api/t/:tenant/members': async (p) => {
    await p.own('members', 'ana', 'GET', own('/members'));
    await p.foreign('members', 'GET', (s) => at(s, '/members'));
  },
  'GET /api/t/:tenant/scenarios': async (p) => {
    const r = await p.own('scenarios', 'ana', 'GET', own('/scenarios'));
    A.version = (r.json as { scenarios: { id: string; version: number }[] }).scenarios.find((s) => s.id === A.presetC)!.version;
    await p.foreign('scenarios', 'GET', (s) => at(s, '/scenarios'));
  },

  // ----- write routes (the order builds tenant A's own data for the routes after them)
  'POST /api/t/:tenant/changesets': async (p) => {
    // Tenant A forks its preset C, sending the idempotency key B and C used: its own commit, not their replay.
    const first = await p.own('edit (forks the preset)', 'ana', 'POST', own('/changesets'), json({
      scenarioId: A.presetC, baseVersion: A.version, clientRequestId: SHARED_REQUEST, changes: [{ target: 'variable', key: 'g.target_net', member: '', value: OWN.net }],
    }));
    const r = first.json as { scenarioId: string; version: number; changesetId: string; forkedFrom?: string };
    expect(r.forkedFrom).toBe(A.presetC);
    A.fork = r.scenarioId;
    // MAX sends in tenant A the key it used in the copy: its own commit in A, not the copy's replay.
    const second = await p.own('edit by a member of the copy too, with its copy key', 'max', 'POST', own('/changesets'), json({
      scenarioId: A.fork, baseVersion: r.version, clientRequestId: MAX_REQUEST, changes: [{ target: 'variable', key: 'g.target_net', member: '', value: OWN.again }],
    }));
    A.version = (second.json as { version: number }).version;
    for (const t of OTHERS) {
      const o = other[t];
      const change = [{ target: 'variable', key: 'g.target_net', member: '', value: OWN.net }];
      await p.aimed('edit of their scenario', 'POST', (s) => at(s, '/changesets'), json({ scenarioId: o.fork, baseVersion: 1, changes: change }), t, [o.fork]);
      await p.aimed('edit of their locked preset (would fork)', 'POST', (s) => at(s, '/changesets'), json({ scenarioId: o.presetC, baseVersion: 1, changes: change }), t, [o.presetC]);
    }
  },
  'GET /api/t/:tenant/scenarios/:id/inputs': async (p) => {
    await p.own('inputs', 'ana', 'GET', own(`/scenarios/${A.fork}/inputs`));
    for (const t of OTHERS) for (const id of [other[t].presetC, other[t].fork, other[t].copy]) await p.aimed('inputs', 'GET', (s) => at(s, `/scenarios/${id}/inputs`), undefined, t, [id]);
  },
  'GET /api/t/:tenant/scenarios/:id/changesets': async (p) => {
    await p.own('history', 'ana', 'GET', own(`/scenarios/${A.fork}/changesets`));
    for (const t of OTHERS) for (const id of [other[t].presetC, other[t].fork]) await p.aimed('history', 'GET', (s) => at(s, `/scenarios/${id}/changesets?limit=50`), undefined, t, [id]);
  },
  'GET /api/t/:tenant/scenarios/:id/calc': async (p) => {
    const r = await p.own('calc', 'ana', 'GET', own(`/scenarios/${A.fork}/calc`));
    A.outputs = Object.keys((r.json as { outputs: Record<string, number> }).outputs);
    for (const t of OTHERS) for (const id of [other[t].presetC, other[t].fork]) await p.aimed('calc', 'GET', (s) => at(s, `/scenarios/${id}/calc`), undefined, t, [id]);
  },
  'POST /api/t/:tenant/changesets/:id/revert': async (p) => {
    const edit = await p.own('edit to undo', 'ana', 'POST', own('/changesets'), json({
      scenarioId: A.fork, baseVersion: A.version, changes: [{ target: 'variable', key: 'g.target_pct', member: '', value: OWN.pct }],
    }));
    const e = edit.json as { changesetId: string; version: number };
    const undo = await p.own('undo', 'ana', 'POST', own(`/changesets/${e.changesetId}/revert`), json({ baseVersion: e.version }));
    A.version = (undo.json as { version: number }).version;
    for (const t of OTHERS) {
      for (const id of [other[t].changesets.pin, other[t].changesets.import, other[t].changesets.revert]) {
        await p.aimed('undo of their changeset', 'POST', (s) => at(s, `/changesets/${id}/revert`), json({ baseVersion: 3 }), t, [id]);
      }
    }
  },
  'POST /api/t/:tenant/scenarios': async (p) => {
    const r = await p.own('copy of a preset', 'ana', 'POST', own('/scenarios'), json({ mode: 'copy', from: A.presetD, label: 'tenant A copy' }), [201]);
    A.created = (r.json as { id: string }).id;
    for (const t of OTHERS) {
      const o = other[t];
      await p.aimed('copy of their scenario', 'POST', (s) => at(s, '/scenarios'), json({ mode: 'copy', from: o.fork }), t, [o.fork]);
      await p.aimed('child of their scenario', 'POST', (s) => at(s, '/scenarios'), json({ mode: 'child', parentId: o.copy }), t, [o.copy]);
      await p.aimed('blend with their scenario', 'POST', (s) => at(s, '/scenarios'), json({ mode: 'blend', parts: [{ scenarioId: A.presetC, weight: 0.5 }, { scenarioId: o.presetC, weight: 0.5 }] }), t, [o.presetC]);
    }
  },
  'PATCH /api/t/:tenant/scenarios/:id': async (p) => {
    await p.own('rename', 'ana', 'PATCH', own(`/scenarios/${A.created}`), json({ label: 'tenant A copy, renamed' }));
    for (const t of OTHERS) {
      for (const id of [other[t].copy, other[t].presetC]) {
        await p.aimed('rename, lock and archive of their scenario', 'PATCH', (s) => at(s, `/scenarios/${id}`), json({ label: 'taken over', locked: true, archived: true }), t, [id]);
      }
    }
  },

  // MUS-02: personal drafts. Both act on a scenario of the caller's tenant only.
  'POST /api/t/:tenant/scenarios/:id/draft': async (p) => {
    await p.own('make my draft from the preset', 'ana', 'POST', own(`/scenarios/${A.presetC}/draft`));
    for (const t of OTHERS) {
      for (const id of [other[t].copy, other[t].presetC]) {
        await p.aimed('make a draft from their scenario', 'POST', (s) => at(s, `/scenarios/${id}/draft`), undefined, t, [id]);
      }
    }
  },
  'POST /api/t/:tenant/scenarios/:id/publish': async (p) => {
    await p.own('publish my copy', 'ana', 'POST', own(`/scenarios/${A.created}/publish`), json({ label: 'tenant A copy, published' }));
    for (const t of OTHERS) {
      for (const id of [other[t].copy, other[t].presetC]) {
        await p.aimed('publish their scenario', 'POST', (s) => at(s, `/scenarios/${id}/publish`), json({ label: 'taken over' }), t, [id]);
      }
    }
  },

  // MUS-03: the decision journal. Runs are the tenant's own; a run id of another tenant is a 404 on every route.
  'POST /api/t/:tenant/scenarios/:id/runs': async (p) => {
    await p.own('save a run', 'ana', 'POST', own(`/scenarios/${A.created}/runs`), json({ note: 'tenant A save point' }), [201]);
    for (const t of OTHERS) {
      for (const id of [other[t].copy, other[t].presetC]) {
        await p.aimed('save a run of their scenario', 'POST', (s) => at(s, `/scenarios/${id}/runs`), json({ note: 'taken over' }), t, [id]);
      }
    }
  },
  'GET /api/t/:tenant/journal': async (p) => {
    const r = await p.own('timeline', 'ana', 'GET', own('/journal?limit=50'));
    A.journalRun = (r.json as { runs: { id: string }[] }).runs[0]!.id;
    await p.own('search', 'ana', 'GET', own('/journal?q=tenant'));
    for (const t of OTHERS) {
      for (const id of [other[t].fork, other[t].presetC]) await p.aimed('timeline of their scenario', 'GET', (s) => at(s, `/journal?scenario=${id}`), undefined, t, [id]);
    }
  },
  'GET /api/t/:tenant/journal/compare': async (p) => {
    await p.own('compare', 'ana', 'GET', own(`/journal/compare?a=${A.journalRun}&b=${A.journalRun}`));
    for (const t of OTHERS) {
      const id = other[t].journalRun;
      await p.aimed('compare their runs', 'GET', (s) => at(s, `/journal/compare?a=${id}&b=${id}`), undefined, t, [id]);
      await p.aimed('compare mine with theirs', 'GET', (s) => at(s, `/journal/compare?a=${A.journalRun}&b=${id}`), undefined, t, [id]);
    }
  },
  'GET /api/t/:tenant/journal/insights': async (p) => {
    await p.own('insights', 'ana', 'GET', own('/journal/insights'));
  },
  'POST /api/t/:tenant/journal/:runId/restore': async (p) => {
    await p.own('restore a run', 'ana', 'POST', own(`/journal/${A.journalRun}/restore`), json({}), [201]);
    for (const t of OTHERS) {
      const id = other[t].journalRun;
      await p.aimed('restore their run', 'POST', (s) => at(s, `/journal/${id}/restore`), json({}), t, [id]);
    }
  },

  // ----- explain and search
  'GET /api/t/:tenant/nodes/:cell/explain': async (p) => {
    const cell = encodeURIComponent('res.net[]');
    await p.own('explain', 'ana', 'GET', own(`/nodes/${cell}/explain?scenario=${A.fork}`));
    for (const t of OTHERS) for (const id of [other[t].fork, other[t].presetC]) await p.aimed('explain', 'GET', (s) => at(s, `/nodes/${cell}/explain?scenario=${id}`), undefined, t, [id]);
  },
  'GET /api/t/:tenant/search': async (p) => {
    // Words of B's and C's own labels: tenant A's search must find only tenant A's members.
    for (const q of ['vendor', 'zz-only', 'aa-copy-only', 'Test Service Provider', 'renamed', 'flight deck']) {
      await p.own(`search '${q}'`, 'ana', 'GET', own(`/search?q=${encodeURIComponent(q)}`));
    }
    await p.foreign('search', 'GET', (s) => at(s, '/search?q=vendor'));
  },

  // ----- sourcing (SRC-07, SRC-10) and plan (SRC-17): views of a scenario
  'GET /api/t/:tenant/sourcing/vendors': async (p) => sourcingCase(p, 'vendors'),
  'GET /api/t/:tenant/sourcing/renewals': async (p) => {
    const r = await p.own('renewals', 'ana', 'GET', own(`/sourcing/renewals?scenario=${A.fork}`));
    expect((r.json as { renewals: { contract: string }[] }).renewals.map((x) => x.contract)).toContain('c_aa_only');
    await sourcingCase(p, 'renewals');
  },
  'GET /api/t/:tenant/sourcing/benchmarks': async (p) => sourcingCase(p, 'benchmarks'),
  'GET /api/t/:tenant/sourcing/params': async (p) => {
    await p.own('sourcing params', 'ana', 'GET', own('/sourcing/params'));
    await p.own('sourcing params of a scenario', 'max', 'GET', own(`/sourcing/params?scenario=${A.fork}`));
    for (const t of OTHERS) for (const id of [other[t].fork, other[t].presetC]) await p.aimed('sourcing params', 'GET', (s) => at(s, `/sourcing/params?scenario=${id}`), undefined, t, [id]);
    await p.foreign('sourcing params', 'GET', (s) => at(s, '/sourcing/params'));
  },
  'GET /api/t/:tenant/sourcing/members': async (p) => {
    // SRC-11: the stored contract and benchmark rows; tenant members, so only the tenant's own (its own contract among them).
    const r = await p.own('sourcing contract members', 'ana', 'GET', own('/sourcing/members?dim=contract'));
    expect((r.json as { members: { key: string }[] }).members.map((x) => x.key)).toContain('c_aa_only');
    await p.own('sourcing benchmark members by a member of the copy too', 'max', 'GET', own('/sourcing/members?dim=benchmark'));
    for (const dim of ['contract', 'benchmark']) await p.foreign(`sourcing ${dim} members`, 'GET', (s) => at(s, `/sourcing/members?dim=${dim}`));
  },
  'POST /api/t/:tenant/sourcing/consolidation': async (p) => {
    // SRC-10: the optimizer over the scenario's spend cube; other tenants' scenarios are refused like the views.
    await p.own('consolidation', 'ana', 'POST', own('/sourcing/consolidation'), json({ scenarioId: A.fork }));
    await p.own('consolidation by a member of the copy too, with an override', 'max', 'POST', own('/sourcing/consolidation'), json({ scenarioId: A.presetC, params: { max_moves: 2 } }));
    for (const t of OTHERS) {
      for (const id of [other[t].fork, other[t].presetC]) await p.aimed('consolidation', 'POST', (s) => at(s, '/sourcing/consolidation'), json({ scenarioId: id }), t, [id]);
    }
    await p.foreign('consolidation', 'POST', (s) => at(s, '/sourcing/consolidation'), json({ scenarioId: A.fork }));
  },
  'POST /api/t/:tenant/sourcing/renewal-plan': async (p) => {
    // CRT-01: the renewal plan over the scenario's evaluation and the tenant's own contracts; other tenants' scenarios are refused.
    await p.own('renewal plan', 'ana', 'POST', own('/sourcing/renewal-plan'), json({ scenarioId: A.fork }));
    await p.own('renewal plan by a member of the copy too, on another day', 'max', 'POST', own('/sourcing/renewal-plan'), json({ scenarioId: A.presetC, today: '2027-03-01' }));
    for (const t of OTHERS) {
      for (const id of [other[t].fork, other[t].presetC]) await p.aimed('renewal plan', 'POST', (s) => at(s, '/sourcing/renewal-plan'), json({ scenarioId: id }), t, [id]);
    }
    await p.foreign('renewal plan', 'POST', (s) => at(s, '/sourcing/renewal-plan'), json({ scenarioId: A.fork }));
  },
  'GET /api/t/:tenant/sourcing/strategies/catalog': async (p) => {
    // SSS-01: towers, block kinds and limits over the scenario's spend cube; other tenants' scenarios are refused.
    const mine = await p.own('strategy catalog', 'ana', 'GET', own(`/sourcing/strategies/catalog?scenarioId=${A.fork}`));
    expect((mine.json as { towers: unknown[] }).towers.length).toBeGreaterThan(0);
    await p.own('strategy catalog by a member of the copy too', 'max', 'GET', own(`/sourcing/strategies/catalog?scenarioId=${A.presetC}`));
    for (const t of OTHERS) {
      for (const id of [other[t].fork, other[t].presetC]) await p.aimed('strategy catalog', 'GET', (s) => at(s, `/sourcing/strategies/catalog?scenarioId=${id}`), undefined, t, [id]);
    }
    await p.foreign('strategy catalog', 'GET', (s) => at(s, `/sourcing/strategies/catalog?scenarioId=${A.fork}`));
  },
  'POST /api/t/:tenant/sourcing/strategies/compare': async (p) => {
    // SSS-01: two strategies over the tenant's own cube; other tenants' scenarios are 404, and a keep vendor only another tenant has is a 422.
    const cat = await p.own('strategy catalog for the compare', 'ana', 'GET', own(`/sourcing/strategies/catalog?scenarioId=${A.fork}`));
    const tower = (cat.json as { towers: { pool: string; preferred: { vendor: string }[] }[] }).towers.find((t) => t.preferred.length >= 2)!;
    const strategies = [
      { id: 'a', name: 'Panel', blocks: [{ type: 'panel', pool: tower.pool, keep: [tower.preferred[0]!.vendor] }] },
      { id: 'b', name: 'Captive', blocks: [{ type: 'captive', pool: tower.pool, share: 0.3 }] },
    ];
    const compare = (scenarioId: string, list: unknown[] = strategies) => json({ scenarioId, strategies: list, draws: 200 });
    await p.own('strategy compare', 'ana', 'POST', own('/sourcing/strategies/compare'), compare(A.fork));
    await p.own('strategy compare by a member of the copy too', 'max', 'POST', own('/sourcing/strategies/compare'), compare(A.presetC));
    const foreignVendor = [{ ...strategies[0]!, blocks: [{ type: 'panel', pool: tower.pool, keep: ['zz-only vendor'] }] }, strategies[1]];
    const refusedVendor = compare(A.fork, foreignVendor);
    await p.call('strategy compare naming another tenant\'s vendor (own)', 'ana', 'POST', own('/sourcing/strategies/compare'), refusedVendor, { expect: [422], echoes: requestTokens(own('/sourcing/strategies/compare'), refusedVendor) });
    for (const t of OTHERS) {
      for (const id of [other[t].fork, other[t].presetC]) await p.aimed('strategy compare', 'POST', (s) => at(s, '/sourcing/strategies/compare'), compare(id), t, [id]);
    }
    await p.foreign('strategy compare', 'POST', (s) => at(s, '/sourcing/strategies/compare'), compare(A.fork));
  },
  'POST /api/t/:tenant/sourcing/strategies/recipe': async (p) => {
    // SSS-01: the builder recipe of a strategy of the tenant's own; other tenants' scenarios are refused.
    const cat = await p.own('strategy catalog for the recipe', 'ana', 'GET', own(`/sourcing/strategies/catalog?scenarioId=${A.fork}`));
    const tower = (cat.json as { towers: { pool: string }[] }).towers[0]!;
    const recipe = (scenarioId: string) => json({ scenarioId, name: 'Captive', strategy: { id: 'b', name: 'Captive', blocks: [{ type: 'captive', pool: tower.pool, share: 0.3, start: 4 }] } });
    await p.own('strategy recipe', 'ana', 'POST', own('/sourcing/strategies/recipe'), recipe(A.fork));
    await p.own('strategy recipe by a member of the copy too', 'max', 'POST', own('/sourcing/strategies/recipe'), recipe(A.presetC));
    for (const t of OTHERS) {
      for (const id of [other[t].fork, other[t].presetC]) await p.aimed('strategy recipe', 'POST', (s) => at(s, '/sourcing/strategies/recipe'), recipe(id), t, [id]);
    }
    await p.foreign('strategy recipe', 'POST', (s) => at(s, '/sourcing/strategies/recipe'), recipe(A.fork));
  },
  'GET /api/t/:tenant/plan/business-case': async (p) => {
    // SRC-17: the lever business case of a scenario; other tenants' scenarios are refused like the sourcing views.
    await p.own('business case', 'ana', 'GET', own(`/plan/business-case?scenario=${A.fork}`));
    await p.own('business case by a member of the copy too', 'max', 'GET', own(`/plan/business-case?scenario=${A.presetC}`));
    for (const t of OTHERS) {
      for (const id of [other[t].fork, other[t].presetC]) await p.aimed('business case', 'GET', (s) => at(s, `/plan/business-case?scenario=${id}`), undefined, t, [id]);
    }
    await p.foreign('business case', 'GET', (s) => at(s, `/plan/business-case?scenario=${A.fork}`));
  },

  // ----- savings quality (SQW-01): the waterfall of the tenant's own scenario with the tenant's own shares only
  'GET /api/t/:tenant/quality': async (p) => {
    const r = await p.own('savings quality', 'ana', 'GET', own(`/quality?scenario=${A.fork}`));
    const l3 = (r.json as { levers: { lever: string; overridden: { hard: boolean }; effective: { hard: number } }[] }).levers.find((l) => l.lever === 'L03')!;
    expect([l3.overridden.hard, l3.effective.hard]).toEqual([true, QUAL.A]);
    await p.own('savings quality by a member of the copy too', 'max', 'GET', own(`/quality?scenario=${A.presetC}`));
    for (const t of OTHERS) {
      for (const id of [other[t].fork, other[t].presetC]) await p.aimed('savings quality', 'GET', (s) => at(s, `/quality?scenario=${id}`), undefined, t, [id]);
    }
    await p.foreign('savings quality', 'GET', (s) => at(s, `/quality?scenario=${A.fork}`));
  },
  'POST /api/t/:tenant/quality/levers/:lever': async (p) => {
    const path = own('/quality/levers/L03');
    const r = await p.own('quality override', 'ana', 'POST', path, json({ scenarioId: A.fork, hard: 0.847392 }));
    expect((r.json as { levers: { lever: string; effective: { hard: number } }[] }).levers.find((l) => l.lever === 'L03')!.effective.hard).toBe(0.847392);
    await p.own('quality override reset by a member of the copy too', 'max', 'POST', path, json({ scenarioId: A.fork, hard: null }));
    for (const t of OTHERS) {
      await p.aimed('quality override on their scenario', 'POST', (s) => at(s, '/quality/levers/L03'), json({ scenarioId: other[t].fork, hard: 0.9137 }), t, [other[t].fork]);
    }
    await p.foreign('quality override', 'POST', (s) => at(s, '/quality/levers/L03'), json({ scenarioId: A.fork, hard: 0.9137 }));
  },

  // ----- lever interactions (LIX-01): the overlap view of the tenant's own scenario with the tenant's own dials only
  'GET /api/t/:tenant/interactions': async (p) => {
    const r = await p.own('lever interactions', 'ana', 'GET', own(`/interactions?scenario=${A.fork}`));
    const pair = (r.json as { pairs: { a: string; b: string; overridden: boolean; factor: number }[] }).pairs.find((x) => x.a === 'L03' && x.b === 'L06')!;
    expect([pair.overridden, pair.factor]).toEqual([true, OVL.A]);
    await p.own('lever interactions by a member of the copy too', 'max', 'GET', own(`/interactions?scenario=${A.presetC}`));
    for (const t of OTHERS) {
      for (const id of [other[t].fork, other[t].presetC]) await p.aimed('lever interactions', 'GET', (s) => at(s, `/interactions?scenario=${id}`), undefined, t, [id]);
    }
    await p.foreign('lever interactions', 'GET', (s) => at(s, `/interactions?scenario=${A.fork}`));
  },
  'POST /api/t/:tenant/interactions/:a/:b': async (p) => {
    const path = own('/interactions/L03/L06');
    const r = await p.own('interaction dial', 'ana', 'POST', path, json({ scenarioId: A.fork, factor: 0.847392 }));
    expect((r.json as { pairs: { a: string; b: string; factor: number }[] }).pairs.find((x) => x.a === 'L03' && x.b === 'L06')!.factor).toBe(0.847392);
    await p.own('interaction dial reset by a member of the copy too', 'max', 'POST', path, json({ scenarioId: A.fork, factor: null }));
    for (const t of OTHERS) {
      await p.aimed('interaction dial on their scenario', 'POST', (s) => at(s, '/interactions/L03/L06'), json({ scenarioId: other[t].fork, factor: 0.9137 }), t, [other[t].fork]);
    }
    await p.foreign('interaction dial', 'POST', (s) => at(s, '/interactions/L03/L06'), json({ scenarioId: A.fork, factor: 0.9137 }));
  },

  // ----- ask the model (ASK-01): an ask is private to its author, in its tenant
  'GET /api/t/:tenant/ask/status': async (p) => {
    const r = await p.own('ask status', 'ana', 'GET', own('/ask/status'));
    expect(r.json).toMatchObject({ available: true, fixture: true });
    await p.foreign('ask status', 'GET', (s) => at(s, '/ask/status'));
  },
  'POST /api/t/:tenant/ask': async (p) => {
    const r = await p.own('ask', 'ana', 'POST', own('/ask'), json({ scenarioId: A.fork, question: 'tenant A only: why is the gap what it is?' }), [201]);
    A.askId = (r.json as { id: string }).id;
    // a question about another tenant's scenario is "no such scenario", the answer for an id that does not exist
    for (const t of OTHERS) await p.aimed('ask about their scenario', 'POST', (s) => at(s, '/ask'), json({ scenarioId: other[t].fork, question: 'whose gap is this?' }), t, [other[t].fork]);
    await p.foreign('ask', 'POST', (s) => at(s, '/ask'), json({ scenarioId: A.fork, question: 'tenant A only' }));
    // the ask is committed `queued` and handed to the worker's queue
    expect(stack.solverJobs.some((j) => j.queue === 'ai.ask' && (j.payload as { askId?: string }).askId === A.askId)).toBe(true);
    // a finished ask of tenant A's own, for the apply and discard cases
    await withTenant(stack.app.db, TENANT_ID.A, USERS.ana.id, async (tx) => {
      const ask = await createAskJob(tx, { scenario_id: A.fork, scenario_version: 0, question: 'tenant A only: finished' });
      A.askReadyId = ask.id;
      await updateAskJob(tx, ask.id, { status: 'ready', intent: 'explain', result: { stage: 'done', calls: [], answer: [{ kind: 'text', text: 'No model input matches that question.' }], explainCells: [] } });
    });
  },
  'GET /api/t/:tenant/ask': async (p) => {
    const r = await p.own('its own asks', 'ana', 'GET', own(`/ask?scenarioId=${A.fork}&limit=10`));
    const mine = (r.json as { asks: { id: string; question: string }[] }).asks;
    expect(mine.map((a) => a.id)).toContain(A.askId);
    expect(mine.map((a) => a.question).filter((q) => !q.startsWith('tenant A only') && q !== `${SLUG.A}-only question`)).toEqual([]);
    // MAX belongs to tenant A and to the copy: he sees none of ana's asks, nor any of B's or C's
    const his = await w.client.request(w.browsers.max, 'GET', own(`/ask?limit=10`));
    expect(his.status).toBe(200);
    expect((his.json as { asks: unknown[] }).asks).toEqual([]);
    for (const t of OTHERS) await p.aimed('asks listed on their scenario', 'GET', (s) => at(s, `/ask?scenarioId=${other[t].fork}`), undefined, t, [other[t].fork]);
    await p.foreign('ask list', 'GET', (s) => at(s, '/ask'));
  },
  'GET /api/t/:tenant/ask/:id': async (p) => {
    await p.own('its own ask', 'ana', 'GET', own(`/ask/${A.askId}`));
    await p.refused("tenant A's ask by another member of tenant A", 'max', 'GET', own(`/ask/${A.askId}`), undefined, [A.askId]);
    for (const t of OTHERS) await p.aimed('ask', 'GET', (s) => at(s, `/ask/${other[t].askId}`), undefined, t, [other[t].askId]);
  },
  'POST /api/t/:tenant/ask/:id/apply': async (p) => {
    // A finished ask with nothing to apply: 422 from its own tenant is the answer that proves it was read.
    await p.own('apply of its own ask', 'ana', 'POST', own(`/ask/${A.askReadyId}/apply`), json({ clientRequestId: 'rq-leak-ask-apply' }), [422]);
    await p.refused("apply of tenant A's ask by another member of tenant A", 'max', 'POST', own(`/ask/${A.askId}/apply`), json({ clientRequestId: 'rq-leak-ask-max' }), [A.askId]);
    for (const t of OTHERS) await p.aimed('apply of their ask', 'POST', (s) => at(s, `/ask/${other[t].askId}/apply`), json({ clientRequestId: 'rq-leak-ask-apply' }), t, [other[t].askId]);
  },
  'POST /api/t/:tenant/ask/:id/discard': async (p) => {
    await p.refused("discard of tenant A's ask by another member of tenant A", 'max', 'POST', own(`/ask/${A.askReadyId}/discard`), json({}), [A.askReadyId]);
    for (const t of OTHERS) await p.aimed('discard of their ask', 'POST', (s) => at(s, `/ask/${other[t].askId}/discard`), json({}), t, [other[t].askId]);
    await p.own('discard of its own ask', 'ana', 'POST', own(`/ask/${A.askReadyId}/discard`), json({}));
  },

  // ----- change capacity (CAP-01): the calendar and demand of the tenant's own rows only, against the load of its own scenario
  'GET /api/t/:tenant/capacity': async (p) => {
    const r = await p.own('capacity', 'ana', 'GET', own(`/capacity?scenarioId=${A.fork}`));
    const v = r.json as { roles: { id: string; available: number[]; source: string }[]; levers: { lever: string; profile: { role: string; total: number }[] }[] };
    expect(v.roles.find((x) => x.id === 'architects')).toMatchObject({ available: new Array<number>(12).fill(CAP_FTE.A), source: 'tenant' });
    expect(v.levers.find((x) => x.lever === 'L03')!.profile.find((x) => x.role === 'architects')!.total).toBe(CAP_DEMAND.A);
    await p.own('capacity by a member of the copy too', 'max', 'GET', own(`/capacity?scenarioId=${A.presetC}`));
    for (const t of OTHERS) {
      for (const id of [other[t].fork, other[t].presetC]) await p.aimed('capacity', 'GET', (s) => at(s, `/capacity?scenarioId=${id}`), undefined, t, [id]);
    }
    await p.foreign('capacity', 'GET', (s) => at(s, `/capacity?scenarioId=${A.fork}`));
  },
  'PUT /api/t/:tenant/capacity/roles/:role': async (p) => {
    const fte = new Array<number>(12).fill(2.718282);
    const r = await p.own('capacity role', 'ana', 'PUT', own(`/capacity/roles/qa?scenarioId=${A.fork}`), json({ label: 'QA leads', fte }));
    expect((r.json as { roles: { id: string }[] }).roles.map((x) => x.id)).toContain('qa');
    for (const t of OTHERS) {
      await p.aimed('capacity role on their scenario', 'PUT', (s) => at(s, `/capacity/roles/qa?scenarioId=${other[t].fork}`), json({ fte }), t, [other[t].fork]);
    }
    await p.foreign('capacity role', 'PUT', (s) => at(s, `/capacity/roles/qa?scenarioId=${A.fork}`), json({ fte }));
  },
  'DELETE /api/t/:tenant/capacity/roles/:role': async (p) => {
    const r = await p.own('capacity role removed', 'ana', 'DELETE', own(`/capacity/roles/qa?scenarioId=${A.fork}`));
    expect((r.json as { roles: { id: string }[] }).roles.map((x) => x.id)).not.toContain('qa');
    for (const t of OTHERS) {
      await p.aimed('capacity role removal on their scenario', 'DELETE', (s) => at(s, `/capacity/roles/architects?scenarioId=${other[t].fork}`), undefined, t, [other[t].fork]);
    }
    await p.foreign('capacity role removal', 'DELETE', (s) => at(s, `/capacity/roles/architects?scenarioId=${A.fork}`));
  },
  'PUT /api/t/:tenant/capacity/levers/:lever': async (p) => {
    const path = own(`/capacity/levers/L05?scenarioId=${A.fork}`);
    const r = await p.own('capacity demand', 'ana', 'PUT', path, json({ role: 'architects', total: 1.618034 }));
    expect((r.json as { levers: { lever: string; profile: { role: string; total: number }[] }[] }).levers.find((x) => x.lever === 'L05')!.profile.find((x) => x.role === 'architects')!.total).toBe(1.618034);
    await p.own('capacity demand reset by a member of the copy too', 'max', 'PUT', path, json({ role: 'architects', reset: true }));
    for (const t of OTHERS) {
      await p.aimed('capacity demand on their scenario', 'PUT', (s) => at(s, `/capacity/levers/L05?scenarioId=${other[t].fork}`), json({ role: 'architects', total: 9.1371 }), t, [other[t].fork]);
    }
    await p.foreign('capacity demand', 'PUT', (s) => at(s, `/capacity/levers/L05?scenarioId=${A.fork}`), json({ role: 'architects', total: 9.1371 }));
  },

  // ----- scenario builder (SCN-02): preview and compare evaluate without writing; save writes tenant A's own scenario
  'POST /api/t/:tenant/builder/preview': async (p) => {
    const recipe = (base: string) => json({ recipe: { baseScenarioId: base, leverIntensities: { L01: 0.8 }, inputOverrides: [], phasingShiftMonths: -1 } });
    await p.own('builder preview', 'ana', 'POST', own('/builder/preview'), recipe(A.fork));
    await p.own('builder preview by a member of the copy too', 'max', 'POST', own('/builder/preview'), recipe(A.presetC));
    for (const t of OTHERS) {
      for (const id of [other[t].fork, other[t].presetC]) await p.aimed('builder preview on their scenario', 'POST', (s) => at(s, '/builder/preview'), recipe(id), t, [id]);
    }
    await p.foreign('builder preview', 'POST', (s) => at(s, '/builder/preview'), recipe(A.fork));
  },
  'POST /api/t/:tenant/builder/save': async (p) => {
    const recipe = (base: string, name: string) =>
      json({ recipe: { baseScenarioId: base, name, leverIntensities: { L01: 0.8 }, inputOverrides: [], phasingShiftMonths: 0 } });
    await p.own('builder save', 'ana', 'POST', own('/builder/save'), recipe(A.presetC, 'tenant A built'), [201]);
    for (const t of OTHERS) {
      for (const id of [other[t].fork, other[t].presetC]) await p.aimed('builder save on their scenario', 'POST', (s) => at(s, '/builder/save'), recipe(id, 'taken over'), t, [id]);
    }
    await p.foreign('builder save', 'POST', (s) => at(s, '/builder/save'), recipe(A.presetC, 'tenant A built'));
  },
  'GET /api/t/:tenant/builder/compare': async (p) => {
    await p.own('builder compare', 'ana', 'GET', own(`/builder/compare?ids=${A.presetC},${A.fork}`));
    await p.own('builder compare by a member of the copy too', 'max', 'GET', own(`/builder/compare?ids=${A.fork},${A.presetC}`));
    for (const t of OTHERS) {
      for (const id of [other[t].fork, other[t].presetC]) {
        await p.aimed('builder compare with their scenario', 'GET', (s) => at(s, `/builder/compare?ids=${A.presetC},${id}`), undefined, t, [id]);
      }
    }
    await p.foreign('builder compare', 'GET', (s) => at(s, `/builder/compare?ids=${A.presetC},${A.fork}`));
  },

  // ----- solvers
  'POST /api/t/:tenant/solver-runs/quick': async (p) => {
    const r = await p.own('quick tornado', 'ana', 'POST', own('/solver-runs/quick'), json({
      scenarioId: A.fork, spec: { problem: 'sensitivity', params: { method: 'tornado', outputs: ['res.net[]'] } },
    }));
    A.run = (r.json as { id: string }).id;
    await p.own('quick blend of two presets', 'ana', 'POST', own('/solver-runs/quick'), json({ scenarioId: A.presetC, spec: { problem: 'scenario_blend', params: { from: A.presetC, to: A.presetD } } }));
    await p.own('quick breakeven (reads the C and D presets)', 'ana', 'POST', own('/solver-runs/quick'), json({ scenarioId: A.fork, spec: { problem: 'breakeven', params: {} } }));
    // DEV-17: the device study on the labelled sample (scaled by this tenant's own model) and, without a register, the tenant source is a 422
    const device = (source: 'sample' | 'tenant') => json({ scenarioId: A.fork, spec: { problem: 'device_lifecycle', params: { data: { source } } } });
    await p.own('quick device study on the sample', 'ana', 'POST', own('/solver-runs/quick'), device('sample'));
    await p.own('quick device study without a register of its own', 'ana', 'POST', own('/solver-runs/quick'), device('tenant'), [422]);
    // LIC-20: the licence study likewise
    const licence = (source: 'sample' | 'tenant') => json({ scenarioId: A.fork, spec: { problem: 'licence_mix', params: { data: { source } } } });
    await p.own('quick licence study on the sample', 'ana', 'POST', own('/solver-runs/quick'), licence('sample'));
    await p.own('quick licence study without licences of its own', 'ana', 'POST', own('/solver-runs/quick'), licence('tenant'), [422]);
    // SLB-15: the leaseback study likewise
    const leaseback = (source: 'sample' | 'tenant') => json({ scenarioId: A.fork, spec: { problem: 'leaseback', params: { data: { source } } } });
    await p.own('quick leaseback study on the sample', 'ana', 'POST', own('/solver-runs/quick'), leaseback('sample'));
    await p.own('quick leaseback study without a register of its own', 'ana', 'POST', own('/solver-runs/quick'), leaseback('tenant'), [422]);
    // LOC-24: the footprint study reads the caller's own scenario cells and benchmarks
    const footprint = (scenarioId: string) => json({ scenarioId, spec: { problem: 'location_plan', params: { horizon: 3 } } });
    await p.own('quick footprint study', 'ana', 'POST', own('/solver-runs/quick'), footprint(A.fork));
    for (const t of OTHERS) await p.aimed('quick footprint study on their scenario', 'POST', (s) => at(s, '/solver-runs/quick'), footprint(other[t].fork), t, [other[t].fork]);
    // TEL-16: the network study likewise
    const network = (source: 'sample' | 'tenant') => json({ scenarioId: A.fork, spec: { problem: 'network_design', params: { data: { source } } } });
    await p.own('quick network study on the sample', 'ana', 'POST', own('/solver-runs/quick'), network('sample'));
    await p.own('quick network study without sites of its own', 'ana', 'POST', own('/solver-runs/quick'), network('tenant'), [422]);
    for (const t of OTHERS) {
      const o = other[t];
      await p.aimed('quick leaseback study on their scenario', 'POST', (s) => at(s, '/solver-runs/quick'), json({ scenarioId: o.fork, spec: { problem: 'leaseback', params: { data: { source: 'sample' } } } }), t, [o.fork]);
      await p.aimed('quick network study on their scenario', 'POST', (s) => at(s, '/solver-runs/quick'), json({ scenarioId: o.fork, spec: { problem: 'network_design', params: { data: { source: 'sample' } } } }), t, [o.fork]);
      await p.aimed('quick device study on their scenario', 'POST', (s) => at(s, '/solver-runs/quick'), json({ scenarioId: o.fork, spec: { problem: 'device_lifecycle', params: { data: { source: 'sample' } } } }), t, [o.fork]);
      await p.aimed('quick licence study on their scenario', 'POST', (s) => at(s, '/solver-runs/quick'), json({ scenarioId: o.fork, spec: { problem: 'licence_mix', params: { data: { source: 'sample' } } } }), t, [o.fork]);
      await p.aimed('quick run on their scenario', 'POST', (s) => at(s, '/solver-runs/quick'), json({ scenarioId: o.fork, spec: { problem: 'sensitivity', params: { method: 'tornado', outputs: ['res.net[]'] } } }), t, [o.fork]);
      await p.aimed('quick blend towards their scenario', 'POST', (s) => at(s, '/solver-runs/quick'), json({ scenarioId: A.presetC, spec: { problem: 'scenario_blend', params: { from: A.presetC, to: o.fork } } }), t, [o.fork]);
    }
  },
  'POST /api/t/:tenant/solver-runs': async (p) => {
    const r = await p.own('job', 'ana', 'POST', own('/solver-runs'), json({ scenarioId: A.fork, spec: { problem: 'min_risk_mix', params: {} } }), [201]);
    A.queuedRun = (r.json as { id: string }).id;
    // QNT-04 (TEN-04): the quant problems through the same route, on tenant A's own scenarios (not the fork: the WS test
    // below expects A.queuedRun to be the fork's only job) and aimed at B's and C's
    for (const spec of [CVAR, SOBOL]) {
      await p.own(`${spec.problem} job`, 'ana', 'POST', own('/solver-runs'), json({ scenarioId: A.created, spec }), [201]);
      await p.own(`${spec.problem} job by a member of the copy too`, 'max', 'POST', own('/solver-runs'), json({ scenarioId: A.presetC, spec }), [201]);
    }
    for (const t of OTHERS) {
      const o = other[t];
      await p.aimed('job on their scenario', 'POST', (s) => at(s, '/solver-runs'), json({ scenarioId: o.fork, spec: { problem: 'min_risk_mix', params: {} } }), t, [o.fork]);
      for (const spec of [CVAR, SOBOL]) await p.aimed(`${spec.problem} job on their scenario`, 'POST', (s) => at(s, '/solver-runs'), json({ scenarioId: o.fork, spec }), t, [o.fork]);
    }

    // TEN-04, the result cache: the copy's preset D and tenant A's hold the same inputs (one seed), so the same inputHash
    // and, for min_risk_mix, the same params hash. A finished run in the copy must never answer tenant A: its own
    // request is queued (not a cache hit), and its lookup finds nothing.
    const inputHash = async (t: TenantName): Promise<string | null> =>
      (await stack.admin.pool.query<{ h: string }>(
        `select input_hash as h from calc_run where tenant_id = $1 and scenario_id = $2 order by created_at desc limit 1`,
        [TENANT_ID[t], presetOf(t, 'D')],
      )).rows[0]?.h ?? null;
    const hashA = await inputHash('A');
    expect(hashA).not.toBeNull();
    expect(await inputHash('C')).toBe(hashA);
    const done: Record<string, string> = {};
    for (const spec of [{ problem: 'min_risk_mix', params: {} }, SOBOL]) {
      const theirs = okJson<{ id: string }>(await w.client.request(w.browsers.cleo, 'POST', at(SLUG.C, '/solver-runs'), json({ scenarioId: presetOf('C', 'D'), spec })), 201);
      await withTenant(stack.app.db, TENANT_ID.C, USERS.cleo.id, (tx) =>
        updateSolverRun(tx, theirs.id, { status: 'done', progress: 1, result: { problem: spec.problem, status: 'feasible', objective: 0.9137451, changes: [], diagnostics: { note: 'aa-copy-only cached result' } } }),
      );
      done[spec.problem] = theirs.id;
    }
    await rebaseline();
    w.markers = (await buildMarkers()).others;
    for (const spec of [{ problem: 'min_risk_mix', params: {} }, SOBOL]) {
      const mine = await p.own(`${spec.problem} on its preset D, whose inputs the copy shares`, 'ana', 'POST', own('/solver-runs'), json({ scenarioId: A.presetD, spec }), [201]);
      expect(mine.json).toMatchObject({ status: 'queued', cached: false });
      expect(mine.text).not.toContain(done[spec.problem]!);
      const look = await p.own(
        `lookup of ${spec.problem} on its preset D`,
        'ana',
        'GET',
        own(`/solver-runs/lookup?scenarioId=${A.presetD}&problem=${spec.problem}&params=${encodeURIComponent(JSON.stringify(spec.params))}`),
      );
      expect(look.json).toMatchObject({ run: null, current: false });
    }
  },
  'GET /api/t/:tenant/solver-runs/:id': async (p) => {
    await p.own('run status', 'ana', 'GET', own(`/solver-runs/${A.run}`));
    for (const t of OTHERS) {
      for (const id of [other[t].quickRun, other[t].saveRun, other[t].queuedRun, ...other[t].quantRuns]) await p.aimed('run status', 'GET', (s) => at(s, `/solver-runs/${id}`), undefined, t, [id]);
    }
  },
  'GET /api/t/:tenant/solver-runs/lookup': async (p) => {
    // The lookup of the run tenant A started itself (API-13), and of the other tenants' scenarios.
    const lookup = (scenario: string): string =>
      `/solver-runs/lookup?scenarioId=${scenario}&problem=sensitivity&params=${encodeURIComponent(JSON.stringify({ method: 'tornado', outputs: ['res.net[]'] }))}`;
    await p.own('lookup of its own run', 'ana', 'GET', own(lookup(A.fork)));
    await p.own('lookup by a member of the copy too', 'max', 'GET', own(lookup(A.fork)));
    for (const t of OTHERS) for (const id of [other[t].fork, other[t].presetC]) await p.aimed('lookup', 'GET', (s) => at(s, lookup(id)), undefined, t, [id]);
    // QNT-04: the quant lookups (the key binds the tenant), on tenant A's fork and aimed at B's and C's
    for (const spec of [CVAR, SOBOL]) {
      const quant = (scenario: string): string => `/solver-runs/lookup?scenarioId=${scenario}&problem=${spec.problem}&params=${encodeURIComponent(JSON.stringify(spec.params))}`;
      await p.own(`${spec.problem} lookup`, 'ana', 'GET', own(quant(A.fork)));
      for (const t of OTHERS) await p.aimed(`${spec.problem} lookup`, 'GET', (s) => at(s, quant(other[t].fork)), undefined, t, [other[t].fork]);
    }
  },
  'GET /api/t/:tenant/quant/robust-set': async (p) => {
    // RMO-11: the worst-case families of the caller's own model; another tenant's scenario is never read.
    await p.own('robust-set on its own scenario', 'ana', 'GET', own(`/quant/robust-set?scenarioId=${A.fork}`));
    await p.own('robust-set by a member of the copy too', 'max', 'GET', own(`/quant/robust-set?scenarioId=${A.fork}`));
    for (const t of OTHERS) for (const id of [other[t].fork, other[t].presetC]) await p.aimed('robust-set', 'GET', (s) => at(s, `/quant/robust-set?scenarioId=${id}`), undefined, t, [id]);
  },
  'DELETE /api/t/:tenant/solver-runs/:id': async (p) => {
    await p.own('cancel', 'ana', 'DELETE', own(`/solver-runs/${A.queuedRun}`));
    for (const t of OTHERS) {
      for (const id of [other[t].queuedRun, other[t].quickRun, ...other[t].quantRuns]) await p.aimed('cancel of their run', 'DELETE', (s) => at(s, `/solver-runs/${id}`), undefined, t, [id]);
    }
  },

  // ----- shared data upload (INV-01): an import is the tenant's own; the checked rows are never read across tenants
  'GET /api/t/:tenant/inventory': async (p) => {
    await p.own('inventory counts', 'ana', 'GET', own('/inventory'));
    await p.own('inventory counts by a member of the copy too', 'max', 'GET', own('/inventory'));
    await p.foreign('inventory counts', 'GET', (s) => at(s, '/inventory'));
  },
  'GET /api/t/:tenant/inventory/:kind/template': async (p) => {
    await p.own('inventory template', 'ana', 'GET', own('/inventory/site/template'));
    await p.foreign('inventory template', 'GET', (s) => at(s, '/inventory/site/template'));
  },
  'POST /api/t/:tenant/inventory/imports': async (p) => {
    const body = json({ name: 'tenant-a-only sites.csv', contentBase64: Buffer.from('site,name\nS1,tenant A only\n').toString('base64') });
    const r = await p.own('inventory upload', 'ana', 'POST', own('/inventory/imports'), body, [202]);
    A.invImportId = (r.json as { id: string }).id;
    await p.foreign('inventory upload', 'POST', (s) => at(s, '/inventory/imports'), body);
  },
  'GET /api/t/:tenant/inventory/imports/:id': async (p) => {
    await p.own('inventory import', 'ana', 'GET', own(`/inventory/imports/${A.invImportId}`));
    for (const t of OTHERS) await p.aimed('their inventory import', 'GET', (s) => at(s, `/inventory/imports/${other[t].invImportId}`), undefined, t, [other[t].invImportId]);
  },
  'POST /api/t/:tenant/inventory/imports/:id/mapping': async (p) => {
    // still queued (the leak stack never runs the job): 422 from its own tenant proves the row was read
    await p.own('inventory mapping', 'ana', 'POST', own(`/inventory/imports/${A.invImportId}/mapping`), json({ kind: 'site', mapping: {} }), [422]);
    for (const t of OTHERS) await p.aimed('mapping of their import', 'POST', (s) => at(s, `/inventory/imports/${other[t].invImportId}/mapping`), json({ kind: 'site', mapping: {} }), t, [other[t].invImportId]);
  },
  'POST /api/t/:tenant/inventory/imports/:id/apply': async (p) => {
    await p.own('inventory apply', 'ana', 'POST', own(`/inventory/imports/${A.invImportId}/apply`), json({ clientRequestId: 'rq-leak-inv-apply' }), [422]);
    for (const t of OTHERS) await p.aimed('apply of their import', 'POST', (s) => at(s, `/inventory/imports/${other[t].invImportId}/apply`), json({ clientRequestId: 'rq-leak-inv-apply' }), t, [other[t].invImportId]);
  },
  'POST /api/t/:tenant/inventory/imports/:id/discard': async (p) => {
    for (const t of OTHERS) await p.aimed('discard of their import', 'POST', (s) => at(s, `/inventory/imports/${other[t].invImportId}/discard`), json({}), t, [other[t].invImportId]);
    await p.own('inventory discard', 'ana', 'POST', own(`/inventory/imports/${A.invImportId}/discard`), json({}));
  },

  // ----- studies (STU-01): the tiles of the caller's own scenario, and the generic apply of a run into its own draft
  'GET /api/t/:tenant/studies': async (p) => {
    await p.own('studies', 'ana', 'GET', own(`/studies?scenarioId=${A.fork}`));
    await p.own('studies by a member of the copy too', 'max', 'GET', own(`/studies?scenarioId=${A.presetC}`));
    for (const t of OTHERS) for (const id of [other[t].fork, other[t].presetC]) await p.aimed('studies', 'GET', (s) => at(s, `/studies?scenarioId=${id}`), undefined, t, [id]);
    await p.foreign('studies', 'GET', (s) => at(s, `/studies?scenarioId=${A.fork}`));
  },
  'POST /api/t/:tenant/studies/footprint': async (p) => {
    // LOC-24: today's heads from the caller's own scenario; the figures carry the caller's benchmark values only
    await p.own('footprint today', 'ana', 'POST', own('/studies/footprint'), json({ scenarioId: A.fork }));
    await p.own('footprint today by a member of the copy too', 'max', 'POST', own('/studies/footprint'), json({ scenarioId: A.presetC }));
    for (const t of OTHERS) for (const id of [other[t].fork, other[t].presetC]) await p.aimed('footprint today on their scenario', 'POST', (s) => at(s, '/studies/footprint'), json({ scenarioId: id }), t, [id]);
    await p.foreign('footprint today', 'POST', (s) => at(s, '/studies/footprint'), json({ scenarioId: A.fork }));
  },
  // ----- study data and the "In plan" toggle (UAT-09)
  'GET /api/t/:tenant/studies/:study/data/view': async (p) => {
    // "Annual cost" is a column heading of the view (product text, the same for every tenant) and also, by chance, the
    // `driver_text` of some of zz's seed line items: it is set aside for these two answers only.
    const view = (label: string, user: 'ana' | 'max', study: string, scenarioId: string) => {
      const path = own(`/studies/${study}/data/view?scenarioId=${scenarioId}`);
      return p.call(`${label} (own)`, user, 'GET', path, undefined, { expect: [200], echoes: new Set([...requestTokens(path, undefined), 'Annual cost']) });
    };
    await view('study data', 'ana', 'dev', A.fork);
    await view('study data by a member of the copy too', 'max', 'loc', A.presetC);
    for (const t of OTHERS) for (const id of [other[t].fork, other[t].presetC]) await p.aimed('study data on their scenario', 'GET', (s) => at(s, `/studies/dev/data/view?scenarioId=${id}`), undefined, t, [id]);
    await p.foreign('study data', 'GET', (s) => at(s, `/studies/dev/data/view?scenarioId=${A.fork}`), undefined);
  },
  'GET /api/t/:tenant/studies/:study/data/lines': async (p) => {
    await p.own('study lines', 'ana', 'GET', own(`/studies/tel/data/lines?scenarioId=${A.fork}`));
    for (const t of OTHERS) for (const id of [other[t].fork, other[t].presetC]) await p.aimed('study lines of their scenario', 'GET', (s) => at(s, `/studies/tel/data/lines?scenarioId=${id}`), undefined, t, [id]);
    await p.foreign('study lines', 'GET', (s) => at(s, `/studies/tel/data/lines?scenarioId=${A.fork}`));
  },
  'POST /api/t/:tenant/studies/:study/data/edit': async (p) => {
    // no such row: nothing is written, so later cases keep their data
    const body = (scenarioId: string) => json({ scenarioId, group: 'no-such-kind', column: 'users', value: 1, clientRequestId: 'rq-leak-study-edit' });
    await p.own('study edit of a row that is not there', 'ana', 'POST', own('/studies/tel/data/edit'), body(A.fork), [422]);
    for (const t of OTHERS) await p.aimed('study edit on their scenario', 'POST', (s) => at(s, '/studies/tel/data/edit'), body(other[t].fork), t, [other[t].fork]);
    await p.foreign('study edit', 'POST', (s) => at(s, '/studies/tel/data/edit'), body(A.fork));
  },
  'GET /api/t/:tenant/studies/:study/data/workbook': async (p) => {
    await p.own('study workbook (every cell is looked through)', 'ana', 'GET', own(`/studies/tel/data/workbook?scenarioId=${A.fork}`), undefined, [200], async (c) =>
      cellValues(await loadBook(new Uint8Array(Buffer.from((c.json as { contentBase64: string }).contentBase64, 'base64')))),
    );
    for (const t of OTHERS) for (const id of [other[t].fork, other[t].presetC]) await p.aimed('study workbook of their scenario', 'GET', (s) => at(s, `/studies/tel/data/workbook?scenarioId=${id}`), undefined, t, [id]);
    await p.foreign('study workbook', 'GET', (s) => at(s, `/studies/tel/data/workbook?scenarioId=${A.fork}`));
  },
  'POST /api/t/:tenant/studies/:study/data/imports': async (p) => {
    const file = { name: 'assets.csv', contentBase64: Buffer.from('Asset class,Purchase year,Unit cost\nlaptop,2024,900\n').toString('base64') };
    const r = await p.own('study upload', 'ana', 'POST', own('/studies/dev/data/imports'), json({ scenarioId: A.fork, ...file }), [202]);
    A.studyImportId = (r.json as { id: string }).id;
    for (const t of OTHERS) await p.aimed('study upload on their scenario', 'POST', (s) => at(s, '/studies/dev/data/imports'), json({ scenarioId: other[t].fork, ...file }), t, [other[t].fork]);
    await p.foreign('study upload', 'POST', (s) => at(s, '/studies/dev/data/imports'), json({ scenarioId: A.fork, ...file }));
  },
  'GET /api/t/:tenant/studies/:study/data/imports/:id': async (p) => {
    await p.own('study import', 'ana', 'GET', own(`/studies/dev/data/imports/${A.studyImportId}?scenarioId=${A.fork}`));
    for (const t of OTHERS) await p.aimed('their import on a study card', 'GET', (s) => at(s, `/studies/dev/data/imports/${other[t].invImportId}?scenarioId=${A.fork}`), undefined, t, [other[t].invImportId]);
  },
  'POST /api/t/:tenant/studies/:study/data/imports/:id/apply': async (p) => {
    // still queued (the leak stack records the job, it never runs it): its own tenant gets 422
    const body = json({ scenarioId: A.fork, clientRequestId: 'rq-leak-study-apply' });
    await p.own('study import apply', 'ana', 'POST', own(`/studies/dev/data/imports/${A.studyImportId}/apply`), body, [422]);
    for (const t of OTHERS) await p.aimed('apply of their import on a study card', 'POST', (s) => at(s, `/studies/dev/data/imports/${other[t].invImportId}/apply`), body, t, [other[t].invImportId]);
  },
  'POST /api/t/:tenant/studies/:study/data/imports/:id/discard': async (p) => {
    for (const t of OTHERS) await p.aimed('discard of their import on a study card', 'POST', (s) => at(s, `/studies/dev/data/imports/${other[t].invImportId}/discard`), json({}), t, [other[t].invImportId]);
    await p.own('study import discard', 'ana', 'POST', own(`/studies/dev/data/imports/${A.studyImportId}/discard`), json({}));
  },
  'POST /api/t/:tenant/studies/:study/participation': async (p) => {
    // off on a plan with no study write: nothing is written, so later cases keep their versions
    await p.own('study toggle off', 'ana', 'POST', own('/studies/dev/participation'), json({ scenarioId: A.fork, on: false, clientRequestId: 'rq-leak-toggle' }));
    for (const t of OTHERS)
      for (const id of [other[t].fork, other[t].presetC])
        await p.aimed('study toggle on their scenario', 'POST', (s) => at(s, '/studies/dev/participation'), json({ scenarioId: id, on: true, clientRequestId: 'rq-leak-toggle' }), t, [id]);
    await p.foreign('study toggle', 'POST', (s) => at(s, '/studies/dev/participation'), json({ scenarioId: A.fork, on: true, clientRequestId: 'rq-leak-toggle' }));
  },
  'POST /api/t/:tenant/solver-runs/:id/apply': async (p) => {
    // a quick sensitivity run has no move to add: 422 from its own tenant proves the run was read
    await p.own('apply of its own run', 'ana', 'POST', own(`/solver-runs/${A.run}/apply`), json({ clientRequestId: 'rq-leak-run-apply' }), [422]);
    for (const t of OTHERS) {
      for (const id of [other[t].quickRun, other[t].saveRun]) await p.aimed('apply of their run', 'POST', (s) => at(s, `/solver-runs/${id}/apply`), json({ clientRequestId: 'rq-leak-run-apply' }), t, [id]);
    }
  },

  // ----- Excel and files
  'POST /api/t/:tenant/exports': async (p) => {
    const r = await p.own('export', 'ana', 'POST', own('/exports'), json({ scenarioIds: [A.fork, A.presetC] }), [201]);
    A.exportId = (r.json as { id: string }).id;
    for (const t of OTHERS) {
      const o = other[t];
      await p.aimed('export of their scenario', 'POST', (s) => at(s, '/exports'), json({ scenarioIds: [o.fork] }), t, [o.fork]);
      await p.aimed('export of ours and theirs', 'POST', (s) => at(s, '/exports'), json({ scenarioIds: [A.fork, o.copy], sheets: ['Targets'] }), t, [o.copy]);
    }
  },
  'GET /api/t/:tenant/files/:id': async (p) => {
    const r = await p.own('download (every cell of the workbook is looked through)', 'ana', 'GET', own(`/files/${A.exportId}`), undefined, [200], async (c) =>
      cellValues(await loadBook(c.bytes)),
    );
    A.book = await loadBook(r.bytes);
    for (const t of OTHERS) for (const id of [other[t].exportId, other[t].importId]) await p.aimed('download of their file', 'GET', (s) => at(s, `/files/${id}`), undefined, t, [id]);
  },
  'POST /api/t/:tenant/imports': async (p) => {
    setDefault(A.book!, 'g.target_net', OWN.def);
    const bytes = await bytesOf(A.book!);
    const r = await p.own('upload', 'ana', 'POST', own('/imports?filename=tenant-a.xlsx'), { bytes, contentType: 'application/octet-stream' }, [201]);
    A.importId = (r.json as { id: string }).id;
    await stack.settled();
    await p.unchanged('the import preview');
    // Tenant A's workbook sent to the other tenants' paths by a non-member: refused, nothing stored there.
    await p.foreign('upload', 'POST', (s) => at(s, '/imports?filename=tenant-a.xlsx'), { bytes, contentType: 'application/octet-stream' });
  },
  'GET /api/t/:tenant/imports/:id': async (p) => {
    const r = await p.own('import preview', 'ana', 'GET', own(`/imports/${A.importId}`));
    expect((r.json as { status: string }).status).toBe('awaiting_review');
    for (const t of OTHERS) await p.aimed('their import', 'GET', (s) => at(s, `/imports/${other[t].importId}`), undefined, t, [other[t].importId]);
  },
  'POST /api/t/:tenant/imports/:id/apply': async (p) => {
    await p.own('apply', 'ana', 'POST', own(`/imports/${A.importId}/apply`), json({ accept: 'all', decisions: [] }));
    for (const t of OTHERS) {
      await p.aimed('apply of their import', 'POST', (s) => at(s, `/imports/${other[t].importId}/apply`), json({ accept: 'all', decisions: [] }), t, [other[t].importId]);
    }
  },

  // ----- market (API-11)
  'POST /api/t/:tenant/market/refresh': async (p) => {
    // The value is moved off the tenant's own current one, so it stays inside the registry's bounds.
    const inputs = okJson<{ inputs: { var: string; member: string; value: number | null }[] }>(
      await w.client.request(w.browsers.ana, 'GET', own(`/scenarios/${A.fork}/inputs`)),
      200,
    ).inputs;
    const price = inputs.find((i) => i.var === 'corp.price_now')?.value ?? 1;
    const body = json({ source: 'manual', asOf: '2026-11-21', values: [{ var: 'corp.price_now', member: '', value: Number((price * 1.013717).toFixed(5)) }] });
    await p.own('market snapshot', 'ana', 'POST', own('/market/refresh'), body, [201]);
    await p.foreign('market snapshot', 'POST', (s) => at(s, '/market/refresh'), body);
  },

  // ----- market benchmarks (BMK-03): the global snapshot merged with the tenant's own override only
  'GET /api/t/:tenant/benchmarks': async (p) => {
    const r = await p.own('benchmarks', 'ana', 'GET', own('/benchmarks'));
    const rows = (r.json as { benchmarks: { id: string; override: { value: number } | null }[] }).benchmarks;
    expect(rows.filter((b) => b.override !== null).map((b) => [b.id, b.override!.value])).toEqual([[BENCHMARK_ID, BMK.A]]);
    await p.own('benchmarks by a member of the copy too, filtered', 'max', 'GET', own('/benchmarks?category=compute&q=ec2'));
    await p.foreign('benchmarks', 'GET', (s) => at(s, '/benchmarks'));
  },
  'POST /api/t/:tenant/benchmarks/:id/override': async (p) => {
    const path = own(`/benchmarks/${BENCHMARK_ID}/override`);
    const r = await p.own('benchmark override', 'ana', 'POST', path, json({ value: 0.8473921 }));
    expect((r.json as { override: { value: number } }).override.value).toBe(0.8473921);
    await p.own('benchmark override reset by a member of the copy too', 'max', 'POST', path, json({ value: null }));
    await p.foreign('benchmark override', 'POST', (s) => at(s, `/benchmarks/${BENCHMARK_ID}/override`), json({ value: 0.9137 }));
  },

  // ----- tenant bundle (TEN-03): owners only; an export holds tenant A's rows alone, an import writes tenant A alone
  'GET /api/t/:tenant/data/bundle': async (p) => {
    const r = await p.own('bundle export', 'ana', 'GET', own('/data/bundle'));
    const b = r.json as { tenant: { slug: string }; members: unknown[]; scenarios: { key: string }[] };
    expect(b.tenant.slug).toBe(SLUG.A);
    expect(b.members).toEqual([]);
    for (const t of OTHERS) expect(r.text).not.toContain(TENANT_ID[t]);
    A.bundle = r.json;
    await p.call('bundle export by an editor', 'max', 'GET', own('/data/bundle'), undefined, { expect: [403] });
    await p.foreign('bundle export', 'GET', (s) => at(s, '/data/bundle'));
  },
  'POST /api/t/:tenant/data/bundle': async (p) => {
    const dry = await p.own('bundle import, dry run of its own export', 'ana', 'POST', own('/data/bundle'), json({ bundle: A.bundle, dryRun: true }));
    expect(dry.json).toMatchObject({ dryRun: true, changesetId: null });
    // its own export imported back changes nothing in tenant A (and nothing anywhere else: the oracle checks B and C)
    const real = await p.own('bundle import of its own export', 'ana', 'POST', own('/data/bundle'), json({ bundle: A.bundle }));
    expect(real.json).toMatchObject({ dryRun: false, changesetId: null, added: { scenarios: 0, values: 0, dimensionMembers: 0, changesets: 0 } });
    await p.call('bundle import by an editor', 'max', 'POST', own('/data/bundle'), json({ bundle: A.bundle, dryRun: true }), { expect: [403] });
    await p.foreign('bundle import', 'POST', (s) => at(s, '/data/bundle'), json({ bundle: A.bundle, dryRun: true }));
  },

  // ----- delete a company (TEN-05): any member, never another tenant's. Tenant A is not deleted here (the rest of the
  // suite reads it): its own member is refused on a wrong confirmation, which proves the route is reached.
  'GET /api/t/:tenant/deletion': async (p) => {
    await p.own('deletion info', 'ana', 'GET', own('/deletion'));
    await p.foreign('deletion info', 'GET', (s) => at(s, '/deletion'));
  },
  'POST /api/t/:tenant/deletion': async (p) => {
    await p.own('delete with a wrong confirmation', 'ana', 'POST', own('/deletion'), json({ confirm: 'not-it' }), [400, 403]);
    await p.foreign('delete', 'POST', (s) => at(s, '/deletion'), json({ confirm: 'x' }));
  },

  // ----- AI reconfiguration (API-11): the tenant is named in the body, not in the path
  'POST /api/ai/reconfig': async (p) => {
    const r = await p.own('dry run on its own tenant', 'ana', 'POST', '/api/ai/reconfig', json({ prompt: 'tenant A only: tune the levers', tenant: SLUG.A, dryRun: true }), [201]);
    A.aiJob = (r.json as { id: string }).id;
    for (const t of OTHERS) {
      const body = json({ prompt: 'tune the levers of a tenant that is not mine', tenant: SLUG[t], dryRun: true });
      // the slug is swapped for an unknown one in the twin: "no such tenant, or you are not a member" either way
      await p.refused(`dry run on tenant ${t}`, 'ana', 'POST', '/api/ai/reconfig', body, [SLUG[t]]);
      if (t === 'B') await p.refused('dry run on tenant B by a member of A and the copy', 'max', 'POST', '/api/ai/reconfig', body, [SLUG.B]);
    }
    // max owns no tenant: 403, and it says nothing about any tenant
    await p.call('dry run by a user who owns no tenant', 'max', 'POST', '/api/ai/reconfig', json({ prompt: 'set up something new', tenant: null, dryRun: true }), { expect: [403] });
  },
  'GET /api/ai/reconfig': async (p) => {
    // The list is per user, over the tenants the caller belongs to (API-14).
    const r = await p.own('its own jobs', 'ana', 'GET', '/api/ai/reconfig');
    const mine = r.json as { jobs: { id: string; tenant: string | null }[]; parity: { tenant: string }[] };
    expect([...new Set(mine.jobs.map((j) => j.tenant))].filter((s) => s !== null && s !== SLUG.A)).toEqual([]);
    expect(mine.parity.map((x) => x.tenant).filter((s) => s !== SLUG.A)).toEqual([]);
    // MAX belongs to tenant A and to the copy, so the copy's jobs are his to see; tenant B's are not.
    const his = await w.client.request(w.browsers.max, 'GET', '/api/ai/reconfig');
    expect(his.status).toBe(200);
    const listed = his.json as { jobs: { id: string; tenant: string | null }[] };
    expect([...new Set(listed.jobs.map((j) => j.tenant))].filter((s) => s !== null && s !== SLUG.A && s !== SLUG.C)).toEqual([]);
    expect(listed.jobs.map((j) => j.id)).not.toContain(other.B.aiJob);
    expect(his.text).not.toContain(SLUG.B);
    expect(his.text).not.toContain(TENANT_ID.B);
    await p.unchanged('the job list of a user of two tenants');
  },
  'GET /api/ai/reconfig/:id': async (p) => {
    await p.own('its own job', 'ana', 'GET', `/api/ai/reconfig/${A.aiJob}`);
    for (const t of OTHERS) {
      await p.refused(`the job of tenant ${t}`, 'ana', 'GET', `/api/ai/reconfig/${other[t].aiJob}`, undefined, [other[t].aiJob]);
      if (t === 'B') await p.refused('the job of tenant B, by a member of A and the copy', 'max', 'GET', `/api/ai/reconfig/${other.B.aiJob}`, undefined, [other.B.aiJob]);
    }
  },
  'POST /api/ai/reconfig/:id/apply': async (p) => {
    // Its own job is queued, not in review: a 409 from its own tenant, which is the answer that proves it was read.
    await p.own('apply of its own job', 'ana', 'POST', `/api/ai/reconfig/${A.aiJob}/apply`, json({ drafts: ['seed'] }), [409]);
    for (const t of OTHERS) {
      const body = json({ drafts: ['seed'] });
      await p.refused(`apply of tenant ${t}'s job`, 'ana', 'POST', `/api/ai/reconfig/${other[t].aiJob}/apply`, body, [other[t].aiJob]);
      if (t === 'B') await p.refused("apply of tenant B's job, by a member of A and the copy", 'max', 'POST', `/api/ai/reconfig/${other.B.aiJob}/apply`, body, [other.B.aiJob]);
    }
  },

  // ----- onboarding, status and invites (ONB-03). Last, so `GET /api/me` and `/api/tenants` above still see only tenant A.
  'POST /api/onboarding/detect': async (p) => {
    const r = await p.own('detect', 'ana', 'POST', '/api/onboarding/detect', json({ companyName: 'Leak Probe Air Lines' }));
    expect(r.json).toMatchObject({ clientType: 'airline', source: 'keywords' });
  },
  // NXT-06: the brew estimate, read through the real estimator and generate_run_actuals (aggregates across tenants)
  'GET /api/onboarding/estimate': async (p) => {
    const r = await p.own('brew estimate', 'ana', 'GET', '/api/onboarding/estimate');
    expect(Object.keys(r.json as object).sort()).toEqual(['basis', 'coveredByPlan', 'minutes', 'model', 'prices', 'provider', 'runs', 'tokens', 'usd']);
  },
  'POST /api/onboarding': async (p) => {
    const wizard = (over: Record<string, unknown>) =>
      json({ clientType: 'airline', companyName: 'Leak Probe Airways', industry: 'Passenger airline', answers: { employees: 1000 }, invites: [], ...over });
    const r = await p.own('create a tenant', 'ana', 'POST', '/api/onboarding', wizard({ invites: ['leak-probe-invitee@example.test'] }), [201]);
    const made = r.json as { tenant: { id: string; slug: string; lifecycle: string }; status: { status: string } };
    expect(made.tenant.lifecycle).toBe('brewing');
    A.onboarded = made.tenant.slug;
    expect(stack.solverJobs.some((j) => j.queue === 'tenant.generate')).toBe(true);
    expect(stack.inviteLinks.at(-1)).toContain('/invite?token=');
    // the new tenant is its creator's alone: brewing, so every route but status, retry and invites is 409
    await p.call('a tenant route of the brewing tenant', 'ana', 'GET', at(A.onboarded, '/members'), undefined, { expect: [409] });
    await p.call('its status', 'ana', 'GET', at(A.onboarded, '/status'), undefined, { expect: [200] });
    await p.call('its status, by a member of the copy', 'max', 'GET', at(A.onboarded, '/status'), undefined, { expect: [404] });
    // TEN-04: the users of B and C reach none of it, not even the routes open while it brews: the 404 of an unknown
    // tenant (never the 409 that would tell it exists and brews)
    const brewingRoutes: [string, string, Body][] = [
      ['GET', '/status', undefined],
      ['POST', '/status/retry', json({})],
      ['GET', '/invites', undefined],
      ['POST', '/invites', json({ emails: ['leak-intruder@example.test'], role: 'owner' })],
      ['GET', '/data/bundle', undefined],
      ['POST', '/data/bundle', json({ bundle: A.bundle, dryRun: true })],
      ['GET', '/members', undefined],
    ];
    for (const user of ['bob', 'cleo'] as const) {
      for (const [method, route, body] of brewingRoutes) {
        await p.refused(`${method} ${route} of tenant A's brewing tenant by a user of another tenant`, user, method, at(A.onboarded, route), body, [], A.onboarded);
      }
    }
    // a wanted address that another tenant holds is a plain 409 that names nothing of that tenant
    for (const t of OTHERS) await p.call(`create with the address of tenant ${t}`, 'ana', 'POST', '/api/onboarding', wizard({ slug: SLUG[t] }), { expect: [409], echoes: new Set([SLUG[t]]) });
    // TEN-04: its owner fills it from tenant A's own bundle instead of the LLM: the bundle routes are open to the owner
    // while it brews, a real import makes it ready, and it then holds tenant A's model data only
    await p.call('export of the brewing tenant by its owner', 'ana', 'GET', at(A.onboarded, '/data/bundle'), undefined, { expect: [200] });
    const filled = await p.call('import of its own bundle into the brewing tenant', 'ana', 'POST', at(A.onboarded, '/data/bundle'), json({ bundle: A.bundle }), { expect: [200] });
    expect((filled.json as { added: { scenarios: number } }).added.scenarios).toBeGreaterThan(0);
    const status = await p.call('its status after the import', 'ana', 'GET', at(A.onboarded, '/status'), undefined, { expect: [200] });
    expect(status.json).toMatchObject({ status: 'ready', jobId: null, steps: [] });
    await p.call('a tenant route of the filled tenant', 'ana', 'GET', at(A.onboarded, '/scenarios'), undefined, { expect: [200] });
    expect(await withTenant(stack.app.db, made.tenant.id, USERS.ana.id, async (tx) => (await getTenantLifecycle(tx))?.status)).toBe('ready');
    for (const user of ['bob', 'cleo'] as const) {
      await p.refused("scenarios of tenant A's filled tenant by a user of another tenant", user, 'GET', at(A.onboarded, '/scenarios'), undefined, [], A.onboarded);
    }
  },
  'GET /api/t/:tenant/status': async (p) => {
    const r = await p.own('status', 'ana', 'GET', own('/status'));
    expect((r.json as { tenant: string; status: string }).tenant).toBe(SLUG.A);
    await p.foreign('status', 'GET', (s) => at(s, '/status'));
  },
  'POST /api/t/:tenant/status/retry': async (p) => {
    // Tenant A is ready: the 409 is the answer that proves its own lifecycle was read, and nothing is started.
    const before = stack.solverJobs.length;
    await p.own('retry of a ready tenant', 'ana', 'POST', own('/status/retry'), json({}), [409]);
    expect(stack.solverJobs.length).toBe(before);
    await p.foreign('retry', 'POST', (s) => at(s, '/status/retry'), json({}));
  },
  'GET /api/t/:tenant/invites': async (p) => {
    const r = await p.own('invites', 'ana', 'GET', own('/invites'));
    const emails = (r.json as { invites: { email: string }[] }).invites.map((i) => i.email);
    expect(emails).toContain(`${SLUG.A}-only-invitee@example.test`);
    expect(emails.filter((e) => !e.startsWith(`${SLUG.A}-only`) && !e.startsWith('leak-'))).toEqual([]);
    await p.foreign('invites', 'GET', (s) => at(s, '/invites'));
  },
  'POST /api/t/:tenant/invites': async (p) => {
    const body = json({ emails: ['leak-newcomer@example.test'], role: 'viewer' });
    const before = stack.inviteLinks.length;
    const r = await p.own('invite', 'ana', 'POST', own('/invites'), body, [201]);
    expect((r.json as { invites: { email: string }[] }).invites.map((i) => i.email)).toContain('leak-newcomer@example.test');
    expect(stack.inviteLinks.length).toBe(before + 1);
    A.inviteToken = new URL(stack.inviteLinks.at(-1)!).searchParams.get('token') ?? '';
    await p.call('invite by a member who is no owner', 'max', 'POST', own('/invites'), json({ emails: ['leak-other@example.test'] }), { expect: [403] });
    await p.foreign('invite', 'POST', (s) => at(s, '/invites'), body);
  },
  'POST /api/invites/accept': async (p) => {
    // The token of an invite for another address: refused, and the invite stays unused (the oracle's digests of B and C stay put).
    await p.own('accept an invite for another address', 'ana', 'POST', '/api/invites/accept', json({ token: A.inviteToken }), [403]);
    await p.own('accept an unknown token', 'ana', 'POST', '/api/invites/accept', json({ token: 'x'.repeat(43) }), [404]);
    await p.call('accept without a session', new Browser(null), 'POST', '/api/invites/accept', json({ token: A.inviteToken }), { expect: [401] });
    // TEN-04: B's and C's own invites (for addresses of theirs) by tenant A's users: refused like any invite for another
    // address, naming nothing of their tenant, no membership made, the invite left unused (the digests of B and C)
    for (const t of OTHERS) {
      const body = json({ token: other[t].inviteToken });
      await p.call(`accept tenant ${t}'s invite`, 'ana', 'POST', '/api/invites/accept', body, { expect: [403], echoes: new Set([other[t].inviteToken]) });
      await p.call(`accept tenant ${t}'s invite, by a member of A and the copy`, 'max', 'POST', '/api/invites/accept', body, { expect: [403], echoes: new Set([other[t].inviteToken]) });
    }
    const me = await p.own('memberships after the refused accepts', 'ana', 'GET', '/api/me');
    expect((me.json as { memberships: { tenantSlug: string }[] }).memberships.map((m) => m.tenantSlug).sort()).toEqual([SLUG.A, A.onboarded].sort());
  },
};

// ---------------------------------------------------------------------------------- tests

/** The routes of the composed server (`startServer`), as `METHOD path`; middleware (`ALL`) is not a route. */
const routerRoutes = (): string[] => [...new Set(stack.server.app.routes.filter((r) => r.method !== 'ALL').map((r) => `${r.method} ${r.path}`))];

describe('route list is read from the server router so a new route without a case fails the test (test)', () => {
  it('every route of the composed server has a leak case, and every case a route', () => {
    const routes = routerRoutes();
    expect(routes.length).toBeGreaterThan(20);
    expect(routes.filter((r) => !(r in CASES)), 'routes without a case in CASES (test/leak/leak.routes.spec.ts)').toEqual([]);
    expect(Object.keys(CASES).filter((k) => !routes.includes(k)), 'cases whose route is gone').toEqual([]);
    // the WS session is a route too: its handshake is in the list and the session has its own test below
    expect(routes).toContain('GET /ws/session');
  });
});

describe('three tenants (aa, zz, a copy); every REST route and the WS session as tenant A never return or write rows of other tenants (G7)', () => {
  it('B and C have rows in every tenant table, and are recognisable by their values', () => {
    const empty = OTHERS.flatMap((t) => [...w.last[t]].filter(([, d]) => d.startsWith('0:')).map(([name]) => `${t}.${name}`));
    expect(empty, 'tenant tables without a row of B or C: make the other tenants write one in act()').toEqual([]);
    expect([...w.markers.uuids.keys()]).toEqual(expect.arrayContaining([TENANT_ID.B, TENANT_ID.C, other.B.fork, other.C.fork, other.C.presetC, other.C.queuedRun]));
    expect([...w.markers.strings.keys()]).toEqual(expect.arrayContaining(['Zz Synthetic Test Airline', COPY_NAME, SLUG.C, 'zz-only renamed', 'aa-copy-only vendor', 'zz-only supplier', 'aa-copy-only supplier', 'zz-only contract']));
    expect([...w.markers.numbers.keys()]).toEqual(expect.arrayContaining([EDIT.B.pin, EDIT.C.pin, EDIT.C.def]));
  });

  it('the oracle sees a leak: tenant B\'s own answer is flagged, and so is a write to tenant B\'s rows (control)', async () => {
    const p = new Probe(w);
    // what tenant B gets on its own data, judged as if it had come back to tenant A: that is what a leak looks like
    const theirs = await w.client.request(w.browsers.bob, 'GET', at(SLUG.B, `/scenarios/${other.B.fork}/inputs`));
    expect(theirs.status).toBe(200);
    await p.scan("tenant B's own answer", theirs.text, [theirs.json], new Set());
    expect(p.problems.join('\n'), 'the markers no longer recognise another tenant\'s rows').toMatch(/returned other tenants' data/);
    // and the digests notice a change to tenant B's rows (here one tenant B makes itself)
    const before = p.problems.length;
    const list = okJson<{ scenarios: { id: string; version: number }[] }>(await w.client.request(w.browsers.bob, 'GET', at(SLUG.B, '/scenarios')), 200).scenarios;
    okJson(
      await w.client.request(w.browsers.bob, 'POST', at(SLUG.B, '/changesets'), json({
        scenarioId: other.B.fork,
        baseVersion: list.find((s) => s.id === other.B.fork)!.version,
        changes: [{ target: 'variable', key: 'g.target_net', member: '', value: 105.55519 }],
      })),
      200,
    );
    await p.unchanged('a write by tenant B itself');
    expect(p.problems.slice(before).join('\n'), 'the digests no longer notice a change to another tenant\'s rows').toMatch(
      /changed rows of tenant B .*changeset/s,
    );
  }, 120_000);

  for (const [route, run] of Object.entries(CASES)) {
    it(route, async () => {
      const p = new Probe(w);
      await run(p);
      expect(p.calls).toBeGreaterThan(0);
      expect(p.problems).toEqual([]);
    }, 300_000);
  }

  it('WS /ws/session: handshakes and `open` aimed at B or C are refused like unknown ids; no frame of B or C reaches tenant A, none of A reaches them', async () => {
    const p = new Probe(w);
    const { client, browsers } = w;
    const problems = p.problems;

    // --- handshakes aimed at the other tenants
    const refused = async (label: string, user: UserName, tenant: string, scenario: string, twin: { tenant: string; scenario: string }): Promise<void> => {
      const r = await client.socket(browsers[user], tenant, scenario);
      const t = await client.socket(browsers[user], twin.tenant, twin.scenario);
      for (const x of [r, t]) if (x.ok) {
        problems.push(`${label} [${user}]: the handshake was accepted`);
        await x.socket.close();
      }
      if (r.ok || t.ok) return;
      if (r.status !== 404) problems.push(`${label} [${user}]: answered ${r.status}, expected 404: ${r.body}`);
      const mask = (b: string): string => b.split(scenario).join('<id>').split(twin.scenario).join('<id>').replace(/"instance":"[^"]*"/, '');
      if (r.status !== t.status || mask(r.body) !== mask(t.body)) problems.push(`${label} [${user}]: refused unlike an unknown id: ${r.body} <> ${t.body}`);
      await p.scan(`${label} [${user}]`, r.body, [JSON.parse(r.body) as unknown], requestTokens(`/?tenant=${tenant}&scenario=${scenario}`, undefined));
      await p.unchanged(label);
    };
    const unknown = (): string => randomUUID();
    for (const t of OTHERS) {
      await refused(`handshake on tenant ${t}'s scenario under tenant A`, 'ana', SLUG.A, other[t].fork, { tenant: SLUG.A, scenario: unknown() });
      await refused(`handshake on tenant ${t}'s scenario under tenant A`, 'max', SLUG.A, other[t].presetC, { tenant: SLUG.A, scenario: unknown() });
      await refused(`handshake on tenant ${t} by a non-member`, 'ana', SLUG[t], other[t].fork, { tenant: `no-such-${unknown().slice(0, 8)}`, scenario: other[t].fork });
    }
    await refused('handshake on tenant B by a non-member', 'max', SLUG.B, other.B.fork, { tenant: `no-such-${unknown().slice(0, 8)}`, scenario: other.B.fork });

    // --- sessions: tenant A (ana, and max in A), B (bob), C (cleo, and max in the copy)
    const open = async (user: UserName, tenant: string, scenario: string): Promise<TestSocket> => {
      const r = await client.socket(browsers[user], tenant, scenario);
      if (!r.ok) throw new Error(`session of ${user} on ${tenant}/${scenario} refused: ${r.status} ${r.body}`);
      return r.socket;
    };
    const sA = await open('ana', SLUG.A, A.fork);
    const sMaxA = await open('max', SLUG.A, A.fork);
    const sB = await open('bob', SLUG.B, other.B.fork);
    const sC = await open('cleo', SLUG.C, other.C.fork);
    const sMaxC = await open('max', SLUG.C, other.C.fork);
    const all = [sA, sMaxA, sB, sC, sMaxC];
    const cells = A.outputs.length > 0 ? A.outputs : ['res.net[]'];
    for (const s of all) {
      s.send({ v: WS_PROTOCOL_VERSION, type: 'subscribe', cells });
      await s.until((m) => m.type === 'snapshot'); // job frames of the session's own tenant may come first
      for (const view of viewNames) {
        s.send({ v: WS_PROTOCOL_VERSION, type: 'subscribeView', view, params: view === 'baseline.groups' ? { by: BaselineGroupBy.options[1] } : {} });
        await s.until((m) => (m.type === 'view' && m.view === view) || m.type === 'error');
      }
    }
    await p.unchanged('sessions opened');

    // --- tenant A asks its sessions to open the other tenants' scenarios: an error frame like an unknown id
    for (const [s, user] of [[sA, 'ana'], [sMaxA, 'max']] as const) {
      for (const id of [other.B.fork, other.C.fork, other.C.presetC, unknown()]) {
        s.send({ v: WS_PROTOCOL_VERSION, type: 'open', scenarioId: id });
        const frames = await s.until((m) => m.type === 'error' || m.type === 'snapshot');
        const last = frames.at(-1)!;
        if (last.type !== 'error' || last.problem.status !== 404) problems.push(`open ${id} in tenant A's session [${user}]: ${JSON.stringify(last)}`);
      }
    }
    await p.unchanged('open of other tenants\' scenarios');
    // tenant A previews on its own scenario (a scratch evaluation; nothing is written)
    sA.send({ v: WS_PROTOCOL_VERSION, type: 'preview', seq: 1, changes: [{ var: 'g.target_net', member: '', value: OWN.preview }] });
    await sA.until((m) => (m.type === 'delta' && m.seq === 1) || m.type === 'error');
    await p.unchanged('preview');

    // --- B and C commit, and their solver jobs move: their own sessions hear of it (the control)
    const commit = async (user: UserName, slug: string, scenario: string, value: number): Promise<string> => {
      const list = okJson<{ scenarios: { id: string; version: number }[] }>(await client.request(browsers[user], 'GET', at(slug, '/scenarios')), 200).scenarios;
      const v = list.find((s) => s.id === scenario)!.version;
      const r = okJson<{ changesetId: string }>(
        await client.request(browsers[user], 'POST', at(slug, '/changesets'), json({ scenarioId: scenario, baseVersion: v, changes: [{ target: 'variable', key: 'g.target_net', member: '', value }] })),
        200,
      );
      return r.changesetId;
    };
    const heard = (s: TestSocket, changesetId: string) => s.until((m) => m.type === 'changeset' && m.changesetId === changesetId);
    const csB = await commit('bob', SLUG.B, other.B.fork, EDIT.B.again);
    await heard(sB, csB);
    const csC = await commit('cleo', SLUG.C, other.C.fork, EDIT.C.net);
    await heard(sC, csC);
    await heard(sMaxC, csC);
    // MUS-02: max's edit of cleo's draft forks into max's own draft; cleo's session does not hear it
    const csMax = await commit('max', SLUG.C, other.C.fork, EDIT.C.again);
    await heard(sMaxC, csMax);
    for (const t of OTHERS) {
      await withTenant(stack.app.db, TENANT_ID[t], (t === 'B' ? USERS.bob : USERS.cleo).id, (tx) =>
        tx.execute(sql`update solver_run set status = 'running', progress = 0.5, progress_note = ${`${SLUG[t]}-only progress`} where id = ${other[t].queuedRun}::uuid`),
      );
    }
    await sB.until((m) => m.type === 'job' && m.id === other.B.queuedRun && m.status === 'running');
    await sC.until((m) => m.type === 'job' && m.id === other.C.queuedRun && m.status === 'running');
    await rebaseline();

    // --- tenant A commits and its job moves: A's sessions hear of it (the control), B's and C's must not
    const csA = await commit('ana', SLUG.A, A.fork, OWN.again);
    await heard(sA, csA);
    await heard(sMaxA, csA);
    await withTenant(stack.app.db, TENANT_ID.A, USERS.ana.id, (tx) =>
      tx.execute(sql`update solver_run set status = 'running', progress = 0.25 where id = ${A.queuedRun}::uuid`),
    );
    await sA.until((m) => m.type === 'job' && m.id === A.queuedRun && m.status === 'running');
    await p.unchanged("tenant A's commit and job");
    // a few relay ticks (50 ms each) for anything that should not come
    await new Promise((r) => setTimeout(r, 600));

    // --- every frame tenant A's sessions received: nothing of B or C
    const both = await buildMarkers();
    w.markers = both.others;
    const sentByA = new Set<string>([other.B.fork, other.C.fork, other.C.presetC]);
    const own = new Set([A.fork]);
    for (const [s, user] of [[sA, 'ana'], [sMaxA, 'max']] as const) {
      for (const [i, m] of s.received.entries()) {
        await p.scan(`frame ${i} (${m.type}) of ${user}'s session in tenant A`, JSON.stringify(m), [m], sentByA);
        const scenarioId = (m as { scenarioId?: string }).scenarioId;
        if ((m.type === 'changeset' || m.type === 'snapshot') && scenarioId !== undefined && !own.has(scenarioId)) problems.push(`${user}'s session in tenant A got ${JSON.stringify(m).slice(0, 200)}`);
        if (m.type === 'job' && m.id !== A.queuedRun) problems.push(`${user}'s session in tenant A got a job it does not own: ${JSON.stringify(m)}`);
      }
    }
    // --- and nothing of tenant A reached B's or C's sessions (max's copy session included)
    for (const [s, label] of [[sB, "bob's session in tenant B"], [sC, "cleo's session in the copy"], [sMaxC, "max's session in the copy"]] as const) {
      for (const [i, m] of s.received.entries()) {
        const hits = both.ownOnly.find(JSON.stringify(m), [m]);
        if (hits.length > 0) problems.push(`frame ${i} (${m.type}) of ${label} carries tenant A's ${hits.map((h) => `${JSON.stringify(h.value)} (${h.source.table})`).join(', ')}`);
        if (m.type === 'changeset' && (m.changesetId === csA || m.scenarioId === A.fork)) problems.push(`${label} heard tenant A's commit`);
      }
    }
    for (const s of all) await s.close();
    expect(problems).toEqual([]);
  }, 300_000);
});
