import { createHash } from 'node:crypto';
import { clientConfig } from '@glidepath/pg-local';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANA, BOB, SLUG_B, TENANT_A, TENANT_B } from '../../src/testing/minimal-seed';
import {
  APP_ROLE, APP_WRITABLE_GLOBAL_TABLES, DEFINER_FUNCTIONS, crossTenantForeignKeys, quoteIdent, rlsViolations, specTables, tenantReferences, tenantTables,
} from './catalog';
import type { Query, TenantTable } from './catalog';
import { INVITE_EMAILS, INVITE_TOKENS, openLeakDb } from './seed';
import type { LeakDb } from './seed';

/**
 * G7, catalog side (DATA-10): row-level security on every tenant table, read from the live catalog of
 * a fully migrated database (generated and manual migrations), then probed as glidepath_app with two
 * seeded tenants. Tables are discovered (schema.json scope + any table with a tenant_id column), so a
 * table added later is checked without touching this file.
 */

let db: LeakDb;
let tables: TenantTable[];

beforeAll(async () => {
  db = await openLeakDb();
  tables = (await tenantTables(db.adminQuery)).tables;
}, 180_000);

afterAll(async () => {
  await db?.close();
});

const message = (e: unknown): string => {
  const x = e as { message?: string; cause?: { message?: string } };
  return `${x?.message ?? String(e)} ${x?.cause?.message ?? ''}`;
};

/** Runs `sql` in a savepoint that is always rolled back: the outcome, never the effect. */
async function probe(q: Query, sql: string, values?: unknown[]): Promise<{ rowCount: number | null; rows: Record<string, unknown>[] } | { error: string }> {
  await q('savepoint probe');
  try {
    return await q(sql, values);
  } catch (e) {
    return { error: message(e) };
  } finally {
    await q('rollback to savepoint probe');
  }
}

describe('G7 row-level security catalog check (pg-local, fully migrated)', () => {
  it('catalog: every scope=tenant table has relrowsecurity and relforcerowsecurity; glidepath_app has no BYPASSRLS (G7)', async () => {
    const spec = specTables();
    const specTenant = [...spec].filter(([, scope]) => scope !== 'global').map(([name]) => name);
    const names = tables.map((t) => t.name);
    // discovery: every schema.json tenant table, the tenant root, and the manual stored_object (tenant_id column)
    expect(names).toEqual(expect.arrayContaining([...specTenant, 'tenant', 'stored_object']));
    expect(tables.find((t) => t.name === 'tenant')?.key).toBe('id');

    const rls = await db.adminQuery(
      `select x.name, c.relrowsecurity, c.relforcerowsecurity from unnest($1::text[]) x(name) join pg_class c on c.oid = x.name::regclass`,
      [tables.map((t) => t.sql)],
    );
    expect(rls.rows).toHaveLength(tables.length);
    for (const r of rls.rows) expect(r, String(r.name)).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true });
    const role = await db.adminQuery(`select rolsuper, rolbypassrls from pg_roles where rolname = $1`, [APP_ROLE]);
    expect(role.rows).toEqual([{ rolsuper: false, rolbypassrls: false }]);

    // the whole rule set: tenant policy per granted command, no widening policy, no TRUNCATE, FK guards, views, roles
    expect(await rlsViolations(db.adminQuery)).toEqual([]);
  });

  it('the check fails a tenant table without RLS, FORCE or a tenant policy, a widening policy, TRUNCATE, an unguarded FK or reference column, a definer view or a matview, and a BYPASSRLS app role', async () => {
    const owner = new pg.Client(clientConfig(db.owned.url));
    await owner.connect();
    const q: Query = (text, values) => owner.query(text, values);
    const probeTable = async (): Promise<string[]> => (await rlsViolations(q)).filter((v) => v.startsWith('leak_probe'));
    const noPolicy = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'].map(
      (c) => `leak_probe: no permissive policy limits ${c} by ${APP_ROLE} to tenant_id = app.tenant_id`,
    );
    try {
      await q('begin');
      // a tenant table as a careless manual migration would add it: found by its tenant_id column
      await q(`create table leak_probe (tenant_id uuid not null, note text)`);
      await q(`grant select, insert, update, delete on leak_probe to ${APP_ROLE}`);
      expect(await probeTable()).toEqual([
        'leak_probe: row level security is not enabled',
        'leak_probe: row level security is not forced (FORCE ROW LEVEL SECURITY)',
        ...noPolicy,
      ]);
      await q('alter table leak_probe enable row level security');
      await q('alter table leak_probe force row level security');
      // RLS on but no policy (deny all): still a violation, the table has no tenant policy
      expect(await probeTable()).toEqual(noPolicy);
      await q(`create policy wide on leak_probe for all to public using (true) with check (true)`);
      await q(`create policy tenant_isolation on leak_probe for all to public
                 using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
                 with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`);
      expect(await probeTable()).toEqual([
        `leak_probe: permissive policy wide may let ${APP_ROLE} reach rows of other tenants (USING true, WITH CHECK true)`,
      ]);
      await q('drop policy wide on leak_probe');
      // a SELECT policy for the pre-tenant reads must switch off once a tenant is set
      await q(`create policy no_tenant on leak_probe for select to public using (nullif(current_setting('app.user_id', true), '')::uuid is not null)`);
      expect(await probeTable()).toHaveLength(1);
      await q('drop policy no_tenant on leak_probe');
      expect(await probeTable()).toEqual([]);

      await q(`grant truncate on leak_probe to ${APP_ROLE}`);
      expect(await probeTable()).toEqual([`leak_probe: ${APP_ROLE} has TRUNCATE (TRUNCATE ignores row level security)`]);
      await q(`revoke truncate on leak_probe from ${APP_ROLE}`);

      // DATA-12: a reference column with no FK and no policy would carry any tenant's scenario id
      await q('alter table leak_probe add column scenario_id uuid');
      const unguarded = `leak_probe: column scenario_id references scenario with no composite (tenant_id, scenario_id) foreign key and no restrictive same-tenant policy (a row could carry another tenant's id)`;
      expect(await probeTable()).toEqual([unguarded]);
      // scenario's primary key is (id): this FK would accept another tenant's scenario
      await q('alter table leak_probe add constraint leak_probe_scenario_id_fkey foreign key (scenario_id) references scenario (id)');
      const fk = 'leak_probe: foreign key leak_probe_scenario_id_fkey (scenario_id) -> scenario does not carry the tenant and has no restrictive same-tenant policy (FK checks bypass RLS)';
      expect(await probeTable()).toEqual([fk]);
      await q(`create policy leak_probe_scenario_id_same_tenant on leak_probe as restrictive for all to public using (true)
                 with check (leak_probe.scenario_id is null or exists (select 1 from scenario r where r.id = leak_probe.scenario_id and r.tenant_id = leak_probe.tenant_id))`);
      expect(await probeTable()).toEqual([]);
      // without any FK, the policy alone guards the column
      await q('alter table leak_probe drop constraint leak_probe_scenario_id_fkey');
      expect(await probeTable()).toEqual([]);
      // a guard on INSERT only would let an UPDATE write another tenant's id
      await q('drop policy leak_probe_scenario_id_same_tenant on leak_probe');
      await q(`create policy leak_probe_scenario_id_same_tenant on leak_probe as restrictive for insert to public
                 with check (leak_probe.scenario_id is null or exists (select 1 from scenario r where r.id = leak_probe.scenario_id and r.tenant_id = leak_probe.tenant_id))`);
      expect(await probeTable()).toEqual([unguarded]);
      await q('drop policy leak_probe_scenario_id_same_tenant on leak_probe');
      // the composite (tenant_id, scenario_id) FK of DATA-12 guards it as well
      await q('alter table leak_probe add constraint leak_probe_scenario_id_fkey foreign key (tenant_id, scenario_id) references scenario (tenant_id, id)');
      expect(await probeTable()).toEqual([]);
      // a uuid column whose target cannot be told from its name or a foreign key
      await q('alter table leak_probe add column widget_id uuid');
      expect(await probeTable()).toEqual([
        'leak_probe: uuid column widget_id references no known table (name it <table>_id or list it in REFERENCE_NAMES)',
      ]);
      await q('alter table leak_probe drop column widget_id');

      // views the app can read over tenant tables: only security_invoker views keep RLS
      await q(`create view leak_probe_v as select * from leak_probe`);
      await q(`create view leak_probe_vv as select * from v_inputs_resolved`);
      await q(`create materialized view leak_probe_mv as select tenant_id from scenario with no data`);
      await q(`grant select on leak_probe_v, leak_probe_vv, leak_probe_mv to ${APP_ROLE}`);
      expect(await probeTable()).toEqual([
        `leak_probe_mv: materialized view over tenant tables readable by ${APP_ROLE} (no row level security on it)`,
        `leak_probe_v: view over tenant tables readable by ${APP_ROLE} without security_invoker (reads as its owner)`,
        `leak_probe_vv: view over tenant tables readable by ${APP_ROLE} without security_invoker (reads as its owner)`,
      ]);
      await q('alter view leak_probe_v set (security_invoker = true)');
      await q('alter view leak_probe_vv set (security_invoker = true)');
      await q('drop materialized view leak_probe_mv');
      expect(await probeTable()).toEqual([]);
      expect(await rlsViolations(q)).toEqual([]);
    } finally {
      await q('rollback');
      await owner.end();
    }

    // the role (superuser only; rolled back, so no other session ever sees it)
    await db.adminQuery('begin');
    try {
      await db.adminQuery(`alter role ${APP_ROLE} bypassrls`);
      expect(await rlsViolations(db.adminQuery)).toEqual([`${APP_ROLE}: has BYPASSRLS`]);
    } finally {
      await db.adminQuery('rollback');
    }
  });

  it('DATA-12 self-test: the check fails when a same-tenant guard of the migrations (composite FK or restrictive policy) is dropped', async () => {
    const owner = new pg.Client(clientConfig(db.owned.url));
    await owner.connect();
    const q: Query = (text, values) => owner.query(text, values);
    const unguarded = (t: string, c: string, ref: string): string =>
      `${t}: column ${c} references ${ref} with no composite (tenant_id, ${c}) foreign key and no restrictive same-tenant policy (a row could carry another tenant's id)`;
    try {
      await q('begin');
      expect(await rlsViolations(q)).toEqual([]);
      await q('alter table solver_run drop constraint solver_run_scenario_id_fkey');
      await q('alter table changeset drop constraint changeset_reverts_id_fkey');
      await q('drop policy variable_value_source_id_same_tenant on variable_value');
      await q('drop policy export_job_scenario_ids_same_tenant on export_job');
      await q('drop policy import_job_export_job_id_same_tenant on import_job');
      expect((await rlsViolations(q)).sort()).toEqual(
        [
          unguarded('solver_run', 'scenario_id', 'scenario'),
          unguarded('changeset', 'reverts_id', 'changeset'),
          unguarded('variable_value', 'source_id', 'source'),
          unguarded('export_job', 'scenario_ids', 'scenario'),
          unguarded('import_job', 'export_job_id', 'export_job'),
        ].sort(),
      );
    } finally {
      await q('rollback');
      await owner.end();
    }
  });

  it('DATA-12: every reference between tenant tables, as glidepath_app in tenant A: pointing a row of A at a row of tenant B is refused; at its own rows it is accepted', async () => {
    const { references, unresolved } = await tenantReferences(db.adminQuery, tables);
    expect(unresolved).toEqual([]);
    const names = references.map((r) => `${r.table.name}.${r.column}`);
    // the columns the DATA-10 leak suite found unguarded, among others
    expect(names).toEqual(
      expect.arrayContaining([
        'solver_run.scenario_id', 'solver_run.result_scenario_id', 'changeset.scenario_id', 'changeset.reverts_id', 'scenario.parent_id',
        'scenario_value.scenario_id', 'scenario_value.changeset_id', 'variable_value.changeset_id', 'variable_value.source_id',
        'node_override.scenario_id', 'calc_run.scenario_id', 'market_snapshot.source_id', 'market_snapshot.applied_changeset_id',
        'import_job.export_job_id', 'import_job.changeset_id', 'ai_reconfig_job.changeset_id', 'export_job.scenario_ids',
        'change.changeset_id', 'line_item.source_id',
      ]),
    );
    const idOf = async (ref: TenantTable, tenantId: string): Promise<string> => {
      const r = await db.adminQuery(`select id::text as id from ${ref.sql} where ${quoteIdent(ref.key)} = $1::uuid order by id limit 1`, [tenantId]);
      expect(r.rows, `${ref.name}: the leak seed needs a row of ${tenantId}`).toHaveLength(1);
      return String(r.rows[0]!.id);
    };
    const client = await db.app.pool.connect();
    const q: Query = (text, values) => client.query(text, values);
    try {
      await q('begin');
      await q(`select set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)`, [TENANT_A, ANA]);
      // composite FKs are DEFERRABLE INITIALLY DEFERRED (checked at COMMIT): check each statement at once here
      await q('set constraints all immediate');
      for (const r of references) {
        // one row of A (all of them could collide on a primary key that holds the column)
        const set = (id: string): [string, unknown[]] => [`update ${r.table.sql} set ${quoteIdent(r.column)} = ${r.array ? 'array[$1::uuid]' : '$1::uuid'} where ctid = (select ctid from ${r.table.sql} where ${quoteIdent(r.table.key)} = $2::uuid limit 1)`, [id, TENANT_A]];
        const what = `${r.table.name}.${r.column} -> ${r.ref.name}`;
        const foreign = await probe(q, ...set(await idOf(r.ref, TENANT_B)));
        expect(foreign, `${what} of tenant B`).toMatchObject({
          error: expect.stringMatching(/violates foreign key constraint|new row violates row-level security policy/),
        });
        const own = await probe(q, ...set(await idOf(r.ref, TENANT_A)));
        expect('rowCount' in own && Number(own.rowCount) > 0, `${what} of tenant A: ${JSON.stringify(own)}`).toBe(true);
      }
      await q('rollback');

      // deferred: the same write is refused at COMMIT, and nothing of it stays
      const before = await db.adminQuery(`select scenario_id::text as s from solver_run where tenant_id = $1::uuid order by id`, [TENANT_A]);
      const scenarioB = await idOf(tables.find((t) => t.name === 'scenario')!, TENANT_B);
      await q('begin');
      await q(`select set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)`, [TENANT_A, ANA]);
      await q('update solver_run set scenario_id = $1::uuid where tenant_id = $2::uuid', [scenarioB, TENANT_A]);
      await expect(q('commit')).rejects.toThrow(/violates foreign key constraint "solver_run_scenario_id_fkey"/);
      expect((await db.adminQuery(`select scenario_id::text as s from solver_run where tenant_id = $1::uuid order by id`, [TENANT_A])).rows).toEqual(before.rows);
    } finally {
      client.release();
    }
  });

  it('every tenant table (catalog), as glidepath_app in tenant A: no row of tenant B is read, changed or deleted, and every row written with tenant B\'s id is refused; without a tenant nothing is visible', async () => {
    // the seed is not vacuous: both tenants have rows in every tenant table
    for (const t of tables) {
      const n = await db.adminQuery(
        `select count(*) filter (where ${quoteIdent(t.key)} = $1::uuid)::int as a, count(*) filter (where ${quoteIdent(t.key)} = $2::uuid)::int as b from ${t.sql}`,
        [TENANT_A, TENANT_B],
      );
      const { a, b } = n.rows[0] as { a: number; b: number };
      expect(a > 0 && b > 0, `${t.name}: the leak seed (test/leak/seed.ts) needs rows of both tenants (A ${a}, B ${b})`).toBe(true);
    }
    const privileges = new Map<string, Record<string, boolean>>();
    for (const t of tables) {
      const p = await db.adminQuery(
        `select has_table_privilege($2, $1, 'INSERT') as "INSERT", has_table_privilege($2, $1, 'UPDATE') as "UPDATE", has_table_privilege($2, $1, 'DELETE') as "DELETE"`,
        [t.sql, APP_ROLE],
      );
      privileges.set(t.name, p.rows[0] as Record<string, boolean>);
    }
    const fks = await crossTenantForeignKeys(db.adminQuery, tables);
    expect(fks.map((f) => `${f.table.name}.${f.columns.join(',')}`)).toEqual(expect.arrayContaining(['change.changeset_id', 'line_item.source_id']));

    const client = await db.app.pool.connect();
    const q: Query = (text, values) => client.query(text, values);
    try {
      await q('begin');
      await q(`select set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)`, [TENANT_A, ANA]);
      expect((await q('select current_user as u')).rows[0]?.u).toBe(APP_ROLE);
      for (const t of tables) {
        const k = quoteIdent(t.key);
        const can = privileges.get(t.name)!;
        const refused = (outcome: Awaited<ReturnType<typeof probe>>, privilege: string, what: string) => {
          expect('error' in outcome, `${t.name}: ${what} was not refused`).toBe(true);
          const err = (outcome as { error: string }).error;
          expect(err, `${t.name}: ${what}`).toMatch(can[privilege] ? /new row violates row-level security policy/ : /permission denied/);
        };
        const untouched = (outcome: Awaited<ReturnType<typeof probe>>, privilege: string, what: string) => {
          if (can[privilege]) expect(outcome, `${t.name}: ${what}`).toMatchObject({ rowCount: 0 });
          else expect(outcome, `${t.name}: ${what}`).toMatchObject({ error: expect.stringMatching(/permission denied/) });
        };
        const own = await probe(q, `select count(*)::int as n from ${t.sql} where ${k} = $1::uuid`, [TENANT_A]);
        expect('rows' in own && Number(own.rows[0]?.n) > 0, `${t.name}: tenant A sees its own rows`).toBe(true);
        expect(await probe(q, `select count(*)::int as n from ${t.sql} where ${k} = $1::uuid`, [TENANT_B]), t.name).toMatchObject({ rows: [{ n: 0 }] });
        expect(await probe(q, `select count(*)::int as n from ${t.sql} where ${k} <> $1::uuid`, [TENANT_A]), t.name).toMatchObject({ rows: [{ n: 0 }] });
        untouched(await probe(q, `update ${t.sql} set ${k} = ${k} where ${k} = $1::uuid`, [TENANT_B]), 'UPDATE', 'update of tenant B rows');
        untouched(await probe(q, `delete from ${t.sql} where ${k} = $1::uuid`, [TENANT_B]), 'DELETE', 'delete of tenant B rows');
        // Postgres checks the RLS WITH CHECK before NOT NULL and other constraints: the bare key is enough
        refused(await probe(q, `insert into ${t.sql} (${k}) values ($1::uuid)`, [TENANT_B]), 'INSERT', 'insert with tenant B\'s id');
        refused(await probe(q, `update ${t.sql} set ${k} = $1::uuid where ${k} = $2::uuid`, [TENANT_B, TENANT_A]), 'UPDATE', 'moving a row of A to tenant B');
      }
      // a row of A that points at a row of B through a foreign key (FK checks bypass RLS) is refused too
      for (const fk of fks) {
        const target = await db.adminQuery(
          `select ${fk.refColumns.map(quoteIdent).join(', ')} from ${fk.ref.sql} where ${quoteIdent(fk.ref.key)} = $1::uuid limit 1`,
          [TENANT_B],
        );
        const values = fk.refColumns.map((c) => target.rows[0]![c]);
        const cols = [fk.table.key, ...fk.columns].map(quoteIdent).join(', ');
        const params = [TENANT_A, ...values];
        const outcome = await probe(q, `insert into ${fk.table.sql} (${cols}) values (${params.map((_, i) => `$${i + 1}`).join(', ')})`, params);
        expect(outcome, `${fk.table.name}.${fk.columns.join(',')} -> tenant B's ${fk.ref.name}`).toMatchObject({
          error: expect.stringMatching(/new row violates row-level security policy/),
        });
      }
      await q('rollback');

      // no tenant and no user set: every tenant table is empty to the app role
      await q('begin');
      await q(`select set_config('app.tenant_id', '', true), set_config('app.user_id', '', true)`);
      for (const t of tables) {
        expect(await probe(q, `select count(*)::int as n from ${t.sql}`), t.name).toMatchObject({ rows: [{ n: 0 }] });
      }
      await q('rollback');
    } finally {
      client.release();
    }
  });

  // ------------------------------------------------------------------------------------------------ TEN-04

  it('TEN-04: every table with a tenant_id (tenant_invite and the M6 tables) is found, with RLS enabled and forced and a tenant_isolation policy', async () => {
    const names = tables.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['tenant_invite', 'stored_object', 'tenant', 'tenant_membership']));
    const withTenantId = await db.adminQuery(
      `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r', 'p') and n.nspname = 'public'
          and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and a.attnum > 0 and not a.attisdropped)
        order by 1`,
    );
    expect(withTenantId.rows.length).toBeGreaterThan(15);
    expect(names).toEqual(expect.arrayContaining(withTenantId.rows.map((r) => String(r.name))));
    const policies = await db.adminQuery(
      `select c.relname as name, c.relrowsecurity as rls, c.relforcerowsecurity as forced,
              exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'tenant_isolation') as isolation
         from pg_class c where c.oid = any($1::regclass[])`,
      [withTenantId.rows.map((r) => `public.${String(r.name)}`)],
    );
    for (const r of policies.rows) expect(r, String(r.name)).toMatchObject({ rls: true, forced: true, isolation: true });
  });

  it('TEN-04: global tables (market_benchmark, app_user, the model definitions) are SELECT-only to glidepath_app; only the auth tables are writable; the check fails a writable global table', async () => {
    const globals = await db.adminQuery(
      `select c.relname as name, has_table_privilege($1, c.oid, 'SELECT') as sel,
              has_table_privilege($1, c.oid, 'INSERT') or has_table_privilege($1, c.oid, 'UPDATE') or has_table_privilege($1, c.oid, 'DELETE')
                or has_table_privilege($1, c.oid, 'TRUNCATE') as writes
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p') and not (c.relname = any($2::text[]))
        order by 1`,
      [APP_ROLE, tables.filter((t) => t.schema === 'public').map((t) => t.name)],
    );
    const writable = globals.rows.filter((r) => r.writes).map((r) => String(r.name));
    expect(writable.sort()).toEqual([...APP_WRITABLE_GLOBAL_TABLES].sort());
    expect(globals.rows.find((r) => r.name === 'market_benchmark')).toMatchObject({ sel: true, writes: false });
    expect(globals.rows.find((r) => r.name === 'app_user')).toMatchObject({ sel: true, writes: false });

    const owner = new pg.Client(clientConfig(db.owned.url));
    await owner.connect();
    const q: Query = (text, values) => owner.query(text, values);
    try {
      await q('begin');
      await q(`grant insert, update on market_benchmark to ${APP_ROLE}`);
      await q(`create table leak_global (id text primary key)`);
      await q(`grant select, delete on leak_global to ${APP_ROLE}`);
      expect((await rlsViolations(q)).sort()).toEqual([
        `leak_global: non-tenant table, but ${APP_ROLE} has DELETE (only ${APP_WRITABLE_GLOBAL_TABLES.join(', ')} may be written by the app)`,
        `market_benchmark: non-tenant table, but ${APP_ROLE} has INSERT (only ${APP_WRITABLE_GLOBAL_TABLES.join(', ')} may be written by the app)`,
        `market_benchmark: non-tenant table, but ${APP_ROLE} has UPDATE (only ${APP_WRITABLE_GLOBAL_TABLES.join(', ')} may be written by the app)`,
      ]);
    } finally {
      await q('rollback');
      await owner.end();
    }
  });

  it('TEN-04: the SECURITY DEFINER functions are exactly DEFINER_FUNCTIONS (create_tenant, accept_invite, access_provision_user, the access_domain_* of manual 0010 and register_user, touch_user, list_users_for_admin of 0011, generate_run_actuals of 0012), each with a fixed search_path, no PUBLIC execute, not owned by the app; glidepath_app cannot create in public; the check fails a careless definer function', async () => {
    const fns = await db.adminQuery(
      `select p.proname as name, p.proconfig as config, has_function_privilege('public', p.oid, 'EXECUTE') as public_exec,
              has_function_privilege($1, p.oid, 'EXECUTE') as app_exec, pg_has_role($1, p.proowner, 'MEMBER') as app_owns
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where p.prosecdef and n.nspname not in ('pg_catalog', 'information_schema') order by 1`,
      [APP_ROLE],
    );
    expect(fns.rows.map((r) => r.name)).toEqual([...DEFINER_FUNCTIONS].sort());
    for (const f of fns.rows) {
      expect(f, String(f.name)).toMatchObject({ config: ['search_path=pg_catalog, public, pg_temp'], public_exec: false, app_exec: true, app_owns: false });
    }
    expect((await db.adminQuery(`select has_schema_privilege($1, 'public', 'CREATE') as can`, [APP_ROLE])).rows).toEqual([{ can: false }]);

    const owner = new pg.Client(clientConfig(db.owned.url));
    await owner.connect();
    const q: Query = (text, values) => owner.query(text, values);
    const sig = 'leak_definer()';
    try {
      await q('begin');
      await q(`create function leak_definer() returns int language sql security definer as 'select 1'`);
      expect((await rlsViolations(q)).filter((v) => v.startsWith(sig)).sort()).toEqual([
        `${sig}: SECURITY DEFINER function PUBLIC may execute`,
        `${sig}: SECURITY DEFINER function not reviewed for tenant isolation (list it in DEFINER_FUNCTIONS once it is)`,
        `${sig}: SECURITY DEFINER function without a fixed search_path (SET search_path = pg_catalog, ..., pg_temp)`,
      ]);
      await q(`alter function leak_definer() set search_path = public, pg_catalog`);
      await q(`revoke all on function leak_definer() from public`);
      expect((await rlsViolations(q)).filter((v) => v.startsWith(sig)).sort()).toEqual([
        `${sig}: SECURITY DEFINER function not reviewed for tenant isolation (list it in DEFINER_FUNCTIONS once it is)`,
        `${sig}: search_path public, pg_catalog does not end with pg_temp (unlisted, pg_temp is searched first)`,
        `${sig}: search_path public, pg_catalog does not start with pg_catalog`,
      ]);
      await q('drop function leak_definer()');
      expect(await rlsViolations(q)).toEqual([]);
    } finally {
      await q('rollback');
      await owner.end();
    }
    // the app able to plant objects on the definer functions' search_path (superuser only; rolled back)
    await db.adminQuery('begin');
    try {
      await db.adminQuery(`grant create on schema public to ${APP_ROLE}`);
      const v = await rlsViolations(db.adminQuery);
      expect(v.sort()).toEqual(DEFINER_FUNCTIONS.map((f) => expect.stringMatching(new RegExp(`^${f}\\(.*\\): ${APP_ROLE} may create objects in schema public on its search_path$`))));
    } finally {
      await db.adminQuery('rollback');
    }
  });

  it('TEN-04: the definer functions, called by glidepath_app in tenant A, never read tenant B: errors name nothing of it, a caught error leaves the caller in tenant A, a temp table cannot stand in for a real one', async () => {
    const hash = (t: string): string => createHash('sha256').update(t, 'utf8').digest('hex');
    const pgError = async (p: Promise<unknown>): Promise<{ code: string; text: string }> => {
      try {
        await p;
      } catch (e) {
        const x = e as { code?: string; message?: string; detail?: string; hint?: string };
        return { code: x.code ?? '', text: `${x.message ?? ''} ${x.detail ?? ''} ${x.hint ?? ''}` };
      }
      throw new Error('expected a Postgres error');
    };
    const secretsOfB = [TENANT_B, 'Tenant B', INVITE_EMAILS.B, hash(INVITE_TOKENS.B)];
    const client = await db.app.pool.connect();
    const q: Query = (text, values) => client.query(text, values);
    const settings = async () =>
      (await q(`select current_setting('app.tenant_id', true) as t, current_setting('app.user_id', true) as u, current_setting('glidepath.definer', true) as d`)).rows[0];
    try {
      await q('begin');
      await q(`select set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true), set_config('glidepath.definer', 'caller', true)`, [TENANT_A, ANA]);

      // create_tenant with tenant B's slug: refused, naming only the slug the caller sent; settings back after the savepoint
      await q('savepoint s');
      const taken = await pgError(q(`select create_tenant($1, 'Hijack', null, null, $2)`, [SLUG_B, ANA]));
      await q('rollback to savepoint s');
      expect(taken.code).toBe('23505');
      for (const secret of secretsOfB) expect(taken.text).not.toContain(secret);
      expect(await settings()).toEqual({ t: TENANT_A, u: ANA, d: 'caller' });

      // a successful create_tenant returns only the new id; the caller stays in tenant A and sees no other tenant row
      await q('savepoint s');
      const made = (await q(`select create_tenant('leak-made', 'Leak made', null, null, $1) as id`, [ANA])).rows[0]?.id;
      expect(String(made)).toMatch(/^[0-9a-f-]{36}$/);
      expect(await settings()).toEqual({ t: TENANT_A, u: ANA, d: 'caller' });
      expect((await q(`select id from tenant`)).rows).toEqual([{ id: TENANT_A }]);
      await q('rollback to savepoint s');

      // accept_invite with tenant B's token for another address: 42501, nothing of B in the error, no membership, settings back
      await q('savepoint s');
      const wrong = await pgError(q(`select * from accept_invite($1, $2)`, [hash(INVITE_TOKENS.B), BOB]));
      await q('rollback to savepoint s');
      expect(wrong.code).toBe('42501');
      for (const secret of secretsOfB) expect(wrong.text).not.toContain(secret);
      expect(await settings()).toEqual({ t: TENANT_A, u: ANA, d: 'caller' });

      // a temp table named like the invites table is never consulted (pg_temp is last on the function's search_path)
      await q('savepoint s');
      const temp = await pgError(
        (async () => {
          await q(`create temp table tenant_invite (like public.tenant_invite including defaults)`);
          await q(`insert into pg_temp.tenant_invite (id, tenant_id, email, role, token_hash, expires_at)
                   values (gen_random_uuid(), $1, 'ana@example.test', 'owner', $2, now() + interval '1 day')`, [TENANT_B, hash('planted-token')]);
          await q(`select * from accept_invite($1, $2)`, [hash('planted-token'), ANA]);
        })(),
      );
      await q('rollback to savepoint s');
      // the planted row is not seen (no such invite); without the TEMP privilege the plant itself is refused
      const canTemp = (await db.adminQuery(`select has_database_privilege($1, current_database(), 'TEMP') as can`, [APP_ROLE])).rows[0]?.can;
      expect(temp.code).toBe(canTemp ? 'P0002' : '42501');

      // access_provision_user: an existing address returns its id and changes nothing; the caller's tenant is kept
      const before = (await db.adminQuery(`select name from app_user where id = $1`, [BOB])).rows;
      const provisioned = (await q(`select access_provision_user('bob@example.test', 'Renamed by tenant A') as id`)).rows[0]?.id;
      expect(provisioned).toBe(BOB);
      expect(await settings()).toEqual({ t: TENANT_A, u: ANA, d: 'caller' });
      expect((await q(`select count(*)::int as n from tenant_membership where tenant_id <> $1`, [TENANT_A])).rows).toEqual([{ n: 0 }]);
      await q('rollback');
      expect((await db.adminQuery(`select name from app_user where id = $1`, [BOB])).rows).toEqual(before);

      // the definers' own read policies show the app nothing, whatever it sets
      await q('begin');
      await q(`select set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)`, [TENANT_A, ANA]);
      for (const flag of ['create_tenant', 'accept_invite', 'access_domain_sync', 'list_users_for_admin', 'generate_run_actuals', 'count_tenants_created_by']) {
        await q(`select set_config('glidepath.definer', $1, true)`, [flag]);
        expect((await q(`select count(*)::int as n from tenant where id <> $1`, [TENANT_A])).rows, flag).toEqual([{ n: 0 }]);
        expect((await q(`select count(*)::int as n from tenant_invite where tenant_id <> $1`, [TENANT_A])).rows, flag).toEqual([{ n: 0 }]);
        expect((await q(`select count(*)::int as n from tenant_membership where tenant_id <> $1`, [TENANT_A])).rows, flag).toEqual([{ n: 0 }]);
      }
      await q('rollback');
    } finally {
      await q('rollback').catch(() => undefined);
      client.release();
    }
  });
});
