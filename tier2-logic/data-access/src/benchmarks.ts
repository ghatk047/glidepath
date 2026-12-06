/**
 * Market benchmarks (BMK-02): the global `market_benchmark` snapshot (manual migration 0009) and a tenant's own
 * values for it, members of the data-only tenant dimension `bmk_override` (@glidepath/domain BMK_OVERRIDE_DIM).
 *
 * - `loadMarketBenchmarks(db, rows)`: the seed loader. Owner role (the app role may only SELECT the table);
 *   upserts by id and writes only rows whose content differs, so a rerun changes nothing.
 * - `listBenchmarks(tx)` / `getBenchmark(tx, id)`: inside withTenant. Every global row with this tenant's override
 *   (RLS on dimension_member shows no other tenant's) and the value in use (`effective`).
 * - `setBenchmarkOverride(tx, ...)`: inside withTenant. Sets or resets the override as one structural change
 *   through `applyChangeset` (audited, versioned), on the request's transaction.
 */
import {
  BMK_OVERRIDE_DIM,
  applyChangeset,
  benchmarkOverrideChange,
  benchmarkOverrideOf,
  effectiveBenchmarkValue,
} from '@glidepath/domain';
import type { ApplyOptions, ChangesetDraft, JsonObject, UserId } from '@glidepath/domain';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db } from './db';
import { tenantScope } from './scope';
import type { TenantTx } from './tenant';
import { createChangesetStore } from './write/changeset-store';

/** One benchmark of the snapshot as the loader takes it (market.json row; contract MarketBenchmark shape). */
export interface MarketBenchmarkSeedRow {
  readonly id: string;
  readonly category: string;
  readonly name: string;
  readonly value: number;
  readonly unit: string;
  readonly region: string;
  readonly source: { readonly title: string; readonly url: string };
  readonly asOf: string;
  readonly confidence: string;
  /** Filter facets (country, role, level, delivery, component); empty object when absent. */
  readonly facets?: Readonly<Record<string, string>>;
  /** `published` (default) or `derived`. */
  readonly method?: string;
  /** How a derived value was computed; null for published values. */
  readonly derivation?: string | null;
  /** Documentation of the row; not in the contract. */
  readonly note?: string | null;
}

export interface MarketBenchmarkLoadReport {
  /** Rows in the snapshot. */
  readonly total: number;
  /** Rows that did not exist. */
  readonly inserted: number;
  /** Rows whose content changed. */
  readonly updated: number;
}

/** A tenant's override as read: the value, who set it (display name) and when. */
export interface BenchmarkOverrideRecord {
  readonly value: number;
  readonly by: string;
  readonly at: string;
}

/** A global benchmark merged with the current tenant's override. */
export interface MarketBenchmarkRecord {
  readonly id: string;
  readonly category: string;
  readonly name: string;
  readonly value: number;
  readonly unit: string;
  readonly region: string;
  readonly source: { readonly title: string; readonly url: string };
  readonly asOf: string;
  readonly confidence: string;
  readonly note: string | null;
  readonly facets: Readonly<Record<string, string>>;
  readonly method: string;
  readonly derivation: string | null;
  readonly override: BenchmarkOverrideRecord | null;
  /** The override's value when set, else `value`. */
  readonly effective: number;
}

/** The benchmark id is not in the global snapshot. */
export class BenchmarkNotFoundError extends Error {
  readonly code = 'BENCHMARK_NOT_FOUND';
  constructor(readonly id: string) {
    super(`no market benchmark "${id}"`);
    this.name = 'BenchmarkNotFoundError';
  }
}

/** Shown as the author of an override whose user can no longer be read. */
const UNKNOWN_AUTHOR = 'a tenant member';

// ---------------------------------------------------------------------------------- loader (owner)

/**
 * Upserts the snapshot into `market_benchmark` with the owner role `db` (DATABASE_URL_MIGRATE). Idempotent: a
 * row is written only when it is new or its content differs (`updated_at` moves only then). Rows of earlier
 * snapshots that `rows` no longer holds are kept: tenant overrides point at their ids. One statement.
 */
export async function loadMarketBenchmarks(db: Db, rows: readonly MarketBenchmarkSeedRow[]): Promise<MarketBenchmarkLoadReport> {
  if (rows.length === 0) return { total: 0, inserted: 0, updated: 0 };
  const ids = new Set<string>();
  for (const r of rows) {
    if (ids.has(r.id)) throw new Error(`market benchmarks: id "${r.id}" appears twice`);
    ids.add(r.id);
    if (!Number.isFinite(r.value)) throw new Error(`market benchmarks: ${r.id} has no finite value`);
  }
  const values = sql.join(
    rows.map(
      (r) =>
        sql`(${r.id}, ${r.category}, ${r.name}, ${String(r.value)}::numeric, ${r.unit}, ${r.region}, ${r.source.title}, ${r.source.url}, ${r.asOf}::date, ${r.confidence}, ${r.note ?? null}::text, ${JSON.stringify(r.facets ?? {})}::jsonb, ${r.method ?? 'published'}, ${r.derivation ?? null}::text)`,
    ),
    sql`, `,
  );
  const res = await db.execute<{ inserted: boolean }>(sql`
    insert into market_benchmark as b
      (id, category, name, value, unit, region, source_title, source_url, as_of, confidence, note, facets, method, derivation)
    values ${values}
    on conflict (id) do update set
      (category, name, value, unit, region, source_title, source_url, as_of, confidence, note, facets, method, derivation,
       updated_at) =
      (excluded.category, excluded.name, excluded.value, excluded.unit, excluded.region, excluded.source_title,
       excluded.source_url, excluded.as_of, excluded.confidence, excluded.note, excluded.facets, excluded.method,
       excluded.derivation, now())
    where (b.category, b.name, b.value, b.unit, b.region, b.source_title, b.source_url, b.as_of, b.confidence, b.note,
           b.facets, b.method, b.derivation)
      is distinct from (excluded.category, excluded.name, excluded.value, excluded.unit, excluded.region,
                        excluded.source_title, excluded.source_url, excluded.as_of, excluded.confidence, excluded.note,
                        excluded.facets, excluded.method, excluded.derivation)
    returning (xmax = 0) as inserted`);
  const inserted = res.rows.filter((r) => r.inserted).length;
  return { total: rows.length, inserted, updated: res.rows.length - inserted };
}

// ---------------------------------------------------------------------------------- reads (tenant)

interface Raw extends Record<string, unknown> {
  id: string;
  category: string;
  name: string;
  value: string;
  unit: string;
  region: string;
  source_title: string;
  source_url: string;
  as_of: string;
  confidence: string;
  note: string | null;
  facets: Record<string, string> | null;
  method: string;
  derivation: string | null;
  override: JsonObject | null;
  author: string | null;
}

async function select(tx: TenantTx, tenantId: string, where: SQL): Promise<MarketBenchmarkRecord[]> {
  const res = await tx.execute<Raw>(sql`
    select b.id, b.category, b.name, b.value::text as value, b.unit, b.region, b.source_title, b.source_url,
           to_char(b.as_of, 'YYYY-MM-DD') as as_of, b.confidence, b.note, b.facets, b.method, b.derivation, m.attrs as override, u.name as author
      from market_benchmark b
      left join dimension_member m
        on m.tenant_id = ${tenantId}::uuid and m.dim_key = ${BMK_OVERRIDE_DIM} and m.member_key = b.id and m.active
      left join app_user u on u.id::text = m.attrs ->> 'by'
     where ${where}
     order by b.category collate "C", b.name collate "C", b.id collate "C"`);
  return res.rows.map((r) => {
    const value = Number(r.value);
    const o = benchmarkOverrideOf(r.override ?? undefined);
    const override = o === null ? null : { value: o.value, by: r.author ?? UNKNOWN_AUTHOR, at: o.at };
    return {
      id: r.id,
      category: r.category,
      name: r.name,
      value,
      unit: r.unit,
      region: r.region,
      source: { title: r.source_title, url: r.source_url },
      asOf: r.as_of,
      confidence: r.confidence,
      note: r.note,
      facets: r.facets ?? {},
      method: r.method,
      derivation: r.derivation,
      override,
      effective: effectiveBenchmarkValue(value, override),
    };
  });
}

/** Every global benchmark with the current tenant's override (category, name, id order). */
export async function listBenchmarks(tx: TenantTx): Promise<MarketBenchmarkRecord[]> {
  const { tenantId } = tenantScope(tx, 'listBenchmarks');
  return select(tx, tenantId, sql`true`);
}

/** One global benchmark with the current tenant's override; null when the id is not in the snapshot. */
export async function getBenchmark(tx: TenantTx, id: string): Promise<MarketBenchmarkRecord | null> {
  const { tenantId } = tenantScope(tx, 'getBenchmark');
  return (await select(tx, tenantId, sql`b.id = ${id}`))[0] ?? null;
}

// ---------------------------------------------------------------------------------- override (tenant)

export interface SetBenchmarkOverrideInput<R = undefined> {
  /** The benchmark id (market_benchmark.id). */
  readonly id: string;
  /** The tenant's value, or null to go back to the published one. */
  readonly value: number | null;
  /** The user who sets it (changeset.created_by, audit_log.actor, the override's author). */
  readonly actor: UserId;
  /** The pinned model's bundle: what `applyChangeset` checks a draft against. */
  readonly bundle: ApplyOptions<R>['bundle'];
  /** Step 6 of applyChangeset; none by default (the change moves no number). */
  readonly recompute?: ApplyOptions<R>['recompute'];
  /** Idempotent retries (contract `clientRequestId`). */
  readonly clientRequestId?: string;
  /** The time of the change, ISO 8601; default now. */
  readonly now?: () => string;
}

export interface SetBenchmarkOverrideResult {
  /** The benchmark as it is now, with the tenant's override. */
  readonly benchmark: MarketBenchmarkRecord;
  /** The changeset written; null when nothing changed (or a replay of an applied request). */
  readonly changesetId: string | null;
}

/**
 * Sets (a number) or resets (null) the current tenant's override of benchmark `id`: one structural change on
 * `bmk_override`, origin `ui`, on the tenant defaults, through `applyChangeset` in a savepoint of `tx`. A reset
 * without an override, or the value it already has, writes nothing. Throws BenchmarkNotFoundError for an id the
 * snapshot does not hold.
 */
export async function setBenchmarkOverride<R = undefined>(
  tx: TenantTx,
  input: SetBenchmarkOverrideInput<R>,
): Promise<SetBenchmarkOverrideResult> {
  tenantScope(tx, 'setBenchmarkOverride');
  const before = await getBenchmark(tx, input.id);
  if (before === null) throw new BenchmarkNotFoundError(input.id);
  const store = createChangesetStore(tx);
  const now = input.now ?? (() => new Date().toISOString());
  const at = now();
  // The tenant-defaults version: one past the last changeset's base (bases run 0, 1, ...: the count of changesets).
  const { current, base } = await store.transaction(async (t) => {
    const history = await t.changesSince(null, 0);
    return {
      current: (await t.loadMemberRows(BMK_OVERRIDE_DIM, [input.id])).get(input.id) ?? null,
      base: history.length === 0 ? 0 : history[history.length - 1]!.base_scenario_version + 1,
    };
  });
  const change = benchmarkOverrideChange({ id: input.id, label: before.name, current, value: input.value, by: input.actor, at });
  if (change === null) return { benchmark: before, changesetId: null };
  const draft: ChangesetDraft = { origin: 'ui', scenario_id: null, base_scenario_version: base, changes: [change] };
  const applied = await applyChangeset(store, draft, {
    actor: input.actor,
    bundle: input.bundle,
    now: () => at,
    ...(input.recompute === undefined ? {} : { recompute: input.recompute }),
    ...(input.clientRequestId === undefined ? {} : { clientRequestId: input.clientRequestId }),
  });
  const after = await getBenchmark(tx, input.id);
  return { benchmark: after!, changesetId: applied.replayed ? null : applied.changesetId };
}
