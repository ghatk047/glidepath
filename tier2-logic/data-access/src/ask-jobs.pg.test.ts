import { getTestDatabaseUrl } from '@glidepath/pg-local';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAskJob, getAskJob, listAskJobs, updateAskJob } from './ask-jobs';
import { createDb } from './db';
import type { DbHandle } from './db';
import { migrate } from './migrate';
import { TenantScopeError } from './scope';
import { withTenant } from './tenant';
import type { TenantTx } from './tenant';
import { createAppRoleDb } from './testing/app-db';
import { ANA, BOB, SCN, TENANT_A, TENANT_B, seedMinimal, twinB } from './testing/minimal-seed';
import { createOwnedDatabase } from './testing/owner-db';
import type { OwnedDatabase } from './testing/owner-db';
import { app_user, tenant_membership } from './schema';

/** ASK-01: the ask_job repository on pg-local, as glidepath_app under RLS (minimal two-tenant seed). An ask is private to its author. */

let owned: OwnedDatabase;
let owner: DbHandle;
let app: DbHandle;
const CARL = '00000000-0000-4000-8000-0000000000c1';

beforeAll(async () => {
  const adminUrl = await getTestDatabaseUrl();
  owned = await createOwnedDatabase(adminUrl);
  await migrate(owned.url);
  owner = createDb(owned.url);
  await seedMinimal(owner.db);
  await owner.db.insert(app_user).values({ id: CARL, email: 'carl@example.test', name: 'Carl' });
  await withTenant(owner.db, TENANT_A, ANA, (tx) => tx.insert(tenant_membership).values({ tenant_id: TENANT_A, user_id: CARL, role: 'editor' }));
  app = createAppRoleDb(adminUrl, owned.database);
}, 120_000);

afterAll(async () => {
  await app?.close();
  await owner?.close();
  await owned?.drop();
});

const asA = <T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> => withTenant(app.db, TENANT_A, ANA, fn);
const asCarl = <T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> => withTenant(app.db, TENANT_A, CARL, fn);
const asB = <T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> => withTenant(app.db, TENANT_B, BOB, fn);
const GC = SCN.root!;

describe('ask_job repository', () => {
  it('refuses a call outside withTenant, before any SQL', async () => {
    const kept = await asA(async (tx) => tx);
    await expect(createAskJob(kept, { scenario_id: GC, scenario_version: 0, question: 'q' })).rejects.toBeInstanceOf(TenantScopeError);
    await expect(getAskJob(kept, GC)).rejects.toBeInstanceOf(TenantScopeError);
    await expect(listAskJobs(kept)).rejects.toBeInstanceOf(TenantScopeError);
    await expect(updateAskJob(kept, GC, { status: 'running' })).rejects.toBeInstanceOf(TenantScopeError);
  });

  it('creates a queued ask of the user, reads it, patches it and moves updated_at', async () => {
    const made = await asA((tx) => createAskJob(tx, { scenario_id: GC, scenario_version: 3, question: 'what if we start earlier?' }));
    expect(made).toMatchObject({ status: 'queued', intent: null, error: null, changeset_id: null, created_by: ANA, scenario_version: 3, result: {}, usage: {} });
    const done = await asA((tx) =>
      updateAskJob(tx, made.id, { status: 'ready', intent: 'what_if', result: { stage: 'preview', answer: [] }, usage: { source: 'fixture' } }),
    );
    expect(done).toMatchObject({ status: 'ready', intent: 'what_if', result: { stage: 'preview', answer: [] }, usage: { source: 'fixture' } });
    expect(Date.parse(done!.updated_at)).toBeGreaterThanOrEqual(Date.parse(made.updated_at));
    expect(await asA((tx) => getAskJob(tx, made.id))).toEqual(done);
    const failed = await asA((tx) => updateAskJob(tx, made.id, { status: 'failed', error: { title: 'Could not read the reply', detail: 'x' } }));
    expect(failed?.error).toEqual({ title: 'Could not read the reply', detail: 'x' });
  });

  it('an ask is private to its author: another user of the same tenant sees, lists and changes nothing', async () => {
    const mine = await asA((tx) => createAskJob(tx, { scenario_id: GC, scenario_version: 0, question: 'private to ana' }));
    expect(await asCarl((tx) => getAskJob(tx, mine.id))).toBeNull();
    expect((await asCarl((tx) => listAskJobs(tx, { scenarioId: GC }))).map((r) => r.id)).not.toContain(mine.id);
    expect(await asCarl((tx) => updateAskJob(tx, mine.id, { status: 'discarded' }))).toBeNull();
    expect((await asA((tx) => getAskJob(tx, mine.id)))?.status).toBe('queued');
    const hers = await asCarl((tx) => createAskJob(tx, { scenario_id: GC, scenario_version: 0, question: 'carl asks' }));
    expect((await asA((tx) => listAskJobs(tx, {}))).map((r) => r.id)).not.toContain(hers.id);
  });

  it('another tenant sees nothing, and a malformed id is not found without a query', async () => {
    const a = await asA((tx) => createAskJob(tx, { scenario_id: GC, scenario_version: 0, question: 'tenant a only' }));
    expect(await asB((tx) => getAskJob(tx, a.id))).toBeNull();
    expect(await asB((tx) => updateAskJob(tx, a.id, { status: 'discarded' }))).toBeNull();
    expect(await asB((tx) => listAskJobs(tx, {}))).toEqual([]);
    expect(await asA((tx) => getAskJob(tx, 'not-a-uuid'))).toBeNull();
    expect(await asA((tx) => listAskJobs(tx, { scenarioId: 'nope' }))).toEqual([]);
  });

  it('lists newest first and honours the limit', async () => {
    for (const q of ['one', 'two', 'three']) await asB((tx) => createAskJob(tx, { scenario_id: twinOfRootB(), scenario_version: 0, question: q }));
    const rows = await asB((tx) => listAskJobs(tx, { limit: 2 }));
    expect(rows.map((r) => r.question)).toEqual(['three', 'two']);
  });

  it('the table refuses a question over 500 characters and an unknown status', async () => {
    await expect(asA((tx) => createAskJob(tx, { scenario_id: GC, scenario_version: 0, question: 'x'.repeat(501) }))).rejects.toThrow();
    const made = await asA((tx) => createAskJob(tx, { scenario_id: GC, scenario_version: 0, question: 'ok' }));
    await expect(asA((tx) => updateAskJob(tx, made.id, { status: 'bogus' as never }))).rejects.toThrow();
  });
});

const twinOfRootB = (): string => twinB(SCN.root!);
