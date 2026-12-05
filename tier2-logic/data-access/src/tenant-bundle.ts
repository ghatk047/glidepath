import {
  applyBundleImport,
  checkTenantBundle,
  planBundleImport,
  planIsEmpty,
  type ApplyBundle,
  type BundleCounts,
  type BundleImportPlan,
  type BundleSource,
  type ChangesetOrigin,
  type ChangesetStatus,
  type JsonObject,
  type JsonValue,
  type Recompute,
  type ScenarioKind,
  type TenantBundleDoc,
  type TenantBundleState,
  type UserId,
} from '@glidepath/domain';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { iso, num } from './repos/rows';
import { line_item, line_item_lever, scenario, source, tenant } from './schema';
import { tenantScope } from './scope';
import type { TenantTx } from './tenant';
import { createChangesetStore, lineRowJson } from './write/changeset-store';

/**
 * Tenant bundle (TEN-03) in Postgres: read one tenant's own rows into the domain's `TenantBundleState`, and import
 * a bundle into the tenant of the transaction. Every statement runs on the transaction of a live `withTenant` and
 * names the scope's tenant, with RLS on top: no other tenant's row can be read or written. Values and members go
 * through `applyChangeset` (the domain's `applyBundleImport`); the few rows the changeset port has no write for are
 * written here, as the onboarding generate apply writes them: the movable tenant record fields, the sources lines
 * cite, the line-lever links and a new scenario's list position.
 */

const C = (col: unknown) => sql`${col} collate "C"`;

/**
 * The current tenant's own rows (see `TenantBundleState`), or null when the scope's tenant is not visible.
 * Archived scenarios are included; the export decides.
 */
export async function loadTenantBundleState(tx: TenantTx): Promise<TenantBundleState | null> {
  const { tenantId } = tenantScope(tx, 'loadTenantBundleState');
  const t = sql`${tenantId}::uuid`;

  const head = await tx.execute<{
    slug: string; name: string; currency: string; base_year: number; target_year: number; fiscal_calendar: string;
    ticker: string | null; client_type: string | null; industry: string | null; mv_id: string; semver: string;
  }>(sql`
    select t.slug, t.name, t.currency, t.base_year, t.target_year, t.fiscal_calendar, t.ticker, t.client_type, t.industry,
           mv.id::text as mv_id, mv.semver
    from tenant t join model_version mv on mv.id = t.model_version_id
    where t.id = ${t}`);
  const h = head.rows[0];
  if (!h) return null;

  const members = await tx.execute<{ dim_key: string; member_key: string; label: string; attrs: JsonObject | null; sort: number; active: boolean }>(sql`
    select dim_key, member_key, label, attrs, sort, active from dimension_member
    where tenant_id = ${t} order by dim_key collate "C", sort, member_key collate "C"`);

  const lineRows = await tx.select().from(line_item).where(eq(line_item.tenant_id, tenantId)).orderBy(C(line_item.member_key));
  const levers = await tx
    .select({ line: line_item_lever.line_key, lever: line_item_lever.lever_code })
    .from(line_item_lever)
    .where(eq(line_item_lever.tenant_id, tenantId));
  const leversOf = new Map<string, string[]>();
  for (const l of levers) leversOf.set(l.line, [...(leversOf.get(l.line) ?? []), l.lever]);
  const sourceIds = [...new Set(lineRows.map((r) => r.source_id).filter((x): x is string => x !== null))];
  const sources = new Map<string, BundleSource>();
  if (sourceIds.length > 0) {
    const rows = await tx
      .select({ id: source.id, code: source.code, kind: source.kind, title: source.title, url: source.url, as_of: source.as_of })
      .from(source)
      .where(inArray(source.id, sourceIds));
    for (const r of rows) sources.set(r.id, { code: r.code, kind: r.kind, title: r.title, url: r.url, as_of: r.as_of });
  }

  const defaults = await tx.execute<{ var_key: string; member_key: string; value: string; confidence: string | null; note: string | null }>(sql`
    select var_key, member_key, value, confidence, note from variable_value
    where tenant_id = ${t} order by var_key collate "C", member_key collate "C"`);
  const scenarios = await tx.execute<{ id: string; key: string; label: string; kind: ScenarioKind; parent_id: string | null; locked: boolean; archived: boolean }>(sql`
    select id, key, label, kind, parent_id, locked, archived from scenario
    where tenant_id = ${t} order by sort_order nulls last, created_at, key collate "C"`);
  const values = await tx.execute<{ scenario_id: string; var_key: string; member_key: string; value: string }>(sql`
    select scenario_id, var_key, member_key, value from scenario_value
    where tenant_id = ${t} order by scenario_id, var_key collate "C", member_key collate "C"`);
  const overrides = await tx.execute<{ scenario_id: string; node_key: string; member_key: string; value: string; reason: string }>(sql`
    select scenario_id, node_key, member_key, value, reason from node_override
    where tenant_id = ${t} order by scenario_id, node_key collate "C", member_key collate "C"`);
  const changesets = await tx.execute<{ id: string; scenario_id: string | null; origin: ChangesetOrigin; status: ChangesetStatus; summary: JsonValue; created_at: Date }>(sql`
    select id, scenario_id, origin, status, summary, created_at from changeset
    where tenant_id = ${t} order by created_at, id`);

  return {
    tenant: {
      slug: h.slug, name: h.name, currency: h.currency.trim(), baseYear: Number(h.base_year), targetYear: Number(h.target_year),
      fiscalCalendar: h.fiscal_calendar, ticker: h.ticker, clientType: h.client_type, industry: h.industry,
    },
    modelVersion: { id: h.mv_id, semver: h.semver },
    members: members.rows.map((r) => ({ dim: r.dim_key, key: r.member_key, label: r.label, attrs: r.attrs ?? {}, sort: Number(r.sort), active: r.active })),
    lines: lineRows.map((r) => {
      const { source_id: _source, active: _active, ...row } = lineRowJson(r) as Record<string, JsonValue>;
      void _source;
      void _active;
      return {
        key: r.member_key,
        row: row as JsonObject,
        active: r.active,
        source: r.source_id === null ? null : (sources.get(r.source_id) ?? null),
        levers: [...(leversOf.get(r.member_key) ?? [])].sort(),
      };
    }),
    defaults: defaults.rows.map((r) => ({ var: r.var_key, member: r.member_key, value: num(r.value), confidence: r.confidence?.trim() || null, note: r.note })),
    scenarios: scenarios.rows.map((r) => ({ id: r.id, key: r.key, label: r.label, kind: r.kind, parent_id: r.parent_id, locked: r.locked, archived: r.archived })),
    scenarioValues: values.rows.map((r) => ({ scenario_id: r.scenario_id, var: r.var_key, member: r.member_key, value: num(r.value) })),
    overrides: overrides.rows.map((r) => ({ scenario_id: r.scenario_id, node: r.node_key, member: r.member_key, value: num(r.value), reason: r.reason })),
    changesets: changesets.rows.map((r) => ({ id: r.id, scenario_id: r.scenario_id, origin: r.origin, status: r.status, summary: r.summary, created_at: iso(r.created_at) })),
  };
}

export interface ImportTenantBundleOptions<R = undefined> {
  /** The bundle as the contract parsed it (the digest is checked over exactly these fields). */
  readonly bundle: TenantBundleDoc;
  /** The importing user (an owner): changesets' author, a benchmark override's `by`. */
  readonly actor: string;
  /** The target's pinned model (registry bounds, rules, keys). */
  readonly specBundle: ApplyBundle;
  /** Validate and count only: nothing is written. */
  readonly dryRun?: boolean;
  /** The domain's recompute hook for the scenario changesets (calc_run); none by default. */
  readonly recompute?: Recompute<R>;
  readonly newId?: () => string;
  readonly now?: () => Date;
}

/** What an import did (or would do): the contract's `TenantBundleImportResult` field for field. */
export interface TenantBundleImportRecord {
  readonly dryRun: boolean;
  readonly digest: string;
  readonly added: BundleCounts;
  readonly updated: BundleCounts;
  readonly unchanged: BundleCounts;
  readonly changesetId: string | null;
  readonly warnings: string[];
}

/** Finds the sources the plan's lines cite in the tenant (by code), creating the missing ones; code → id. */
async function ensureSources(tx: TenantTx, tenantId: string, wanted: readonly BundleSource[], newId: () => string): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  if (wanted.length === 0) return ids;
  const codes = wanted.map((s) => s.code);
  const found = await tx
    .select({ id: source.id, code: source.code })
    .from(source)
    .where(and(eq(source.tenant_id, tenantId), inArray(source.code, codes)));
  for (const r of found) if (!ids.has(r.code)) ids.set(r.code, r.id);
  const missing = wanted.filter((s) => !ids.has(s.code));
  const kinds = new Set<string>(source.kind.enumValues);
  for (const s of missing) {
    const id = newId();
    await tx.insert(source).values({
      tenant_id: tenantId, id, code: s.code, kind: (kinds.has(s.kind) ? s.kind : 'spec') as 'spec', title: s.title, url: s.url, as_of: s.as_of,
    });
    ids.set(s.code, id);
  }
  return ids;
}

/** Makes each listed line's lever links exactly its codes (mapping source `rule`, as the seed and generate write them). */
async function writeLeverLinks(tx: TenantTx, tenantId: string, links: BundleImportPlan['leverLinks']): Promise<void> {
  for (const l of links) {
    await tx.delete(line_item_lever).where(and(eq(line_item_lever.tenant_id, tenantId), eq(line_item_lever.line_key, l.line)));
    if (l.levers.length > 0) {
      await tx
        .insert(line_item_lever)
        .values(l.levers.map((code) => ({ tenant_id: tenantId, line_key: l.line, lever_code: code, mapping_source: 'rule' as const })))
        .onConflictDoNothing();
    }
  }
}

/**
 * Imports `bundle` into the tenant of `tx`: checks it (`checkTenantBundle`: format, version, digest, model version,
 * references; `BundleInvalidError` otherwise), plans it against the tenant's rows (`planBundleImport`) and, unless
 * `dryRun` or there is nothing to change, writes it. A throw anywhere rolls back with the caller's transaction.
 * Null when the scope's tenant is not visible.
 */
export async function importTenantBundle<R = undefined>(tx: TenantTx, options: ImportTenantBundleOptions<R>): Promise<TenantBundleImportRecord | null> {
  const { tenantId } = tenantScope(tx, 'importTenantBundle');
  const newId = options.newId ?? (() => crypto.randomUUID());
  const clock = options.now ?? (() => new Date());
  const target = await loadTenantBundleState(tx);
  if (target === null) return null;
  const check = checkTenantBundle(options.bundle, { modelSemver: target.modelVersion.semver });
  const plan = planBundleImport(options.bundle, target, { actor: options.actor });
  const result = (changesetId: string | null, dryRun: boolean): TenantBundleImportRecord => ({
    dryRun,
    digest: plan.digest,
    added: plan.added,
    updated: plan.updated,
    unchanged: plan.unchanged,
    changesetId,
    warnings: [...check.warnings, ...plan.warnings],
  });
  if (options.dryRun === true) return result(null, true);
  if (planIsEmpty(plan)) return result(null, false);

  // ---- the tenant record's movable fields (slug and name stay)
  const p = plan.tenantPatch;
  const set: Partial<typeof tenant.$inferInsert> = {
    ...(p.currency === undefined ? {} : { currency: p.currency }),
    ...(p.baseYear === undefined ? {} : { base_year: p.baseYear }),
    ...(p.targetYear === undefined ? {} : { target_year: p.targetYear }),
    ...(p.fiscalCalendar === undefined ? {} : { fiscal_calendar: p.fiscalCalendar }),
    ...(p.ticker === undefined ? {} : { ticker: p.ticker }),
    ...(p.clientType === undefined ? {} : { client_type: p.clientType }),
    ...(p.industry === undefined ? {} : { industry: p.industry }),
  };
  if (Object.keys(set).length > 0) await tx.update(tenant).set(set).where(eq(tenant.id, tenantId));

  const sourceIds = await ensureSources(tx, tenantId, plan.sources, newId);
  const [pin] = await tx.select({ id: tenant.model_version_id }).from(tenant).where(eq(tenant.id, tenantId));
  if (!pin) throw new Error('data-access: the tenant of this transaction is not visible');

  const applied = await applyBundleImport(createChangesetStore(tx), plan, {
    actor: options.actor as UserId,
    bundle: options.specBundle,
    modelVersionId: pin.id,
    sourceIds,
    afterMembers: () => writeLeverLinks(tx, tenantId, plan.leverLinks),
    ...(options.recompute === undefined ? {} : { recompute: options.recompute }),
    newId,
    now: () => clock().toISOString(),
  });

  // ---- new scenarios go to the end of the list, in bundle order
  if (applied.created.length > 0) {
    const [row] = await tx
      .select({ max: sql<number | null>`max(${scenario.sort_order})` })
      .from(scenario)
      .where(eq(scenario.tenant_id, tenantId));
    const start = (row?.max ?? -1) + 1;
    const created = [...applied.created].sort((a, b) => (plan.order[a] ?? 0) - (plan.order[b] ?? 0));
    for (const [i, key] of created.entries()) {
      await tx
        .update(scenario)
        .set({ sort_order: start + i })
        .where(and(eq(scenario.tenant_id, tenantId), eq(scenario.id, applied.scenarioIds[key]!)));
    }
  }
  return result(applied.changesetId, false);
}
