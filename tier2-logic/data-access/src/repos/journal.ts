/**
 * The decision journal (MUS-03): `scenario_run` (manual migration 0016) reads and writes, plus the change facts the
 * run summaries and insights need. Business rules (what a run holds, bursts, diffs, insights) live in the domain;
 * these functions only store and select. Only inside withTenant.
 */
import { sql } from 'drizzle-orm';
import { tenantScope } from '../scope';
import type { TenantTx } from '../tenant';
import { decodeCursor, encodeCursor } from './changesets';
import { isUuid, iso } from './rows';

export const JOURNAL_KIND_VALUES = ['save', 'solver', 'excel_import', 'publish', 'restore', 'auto'] as const;
export type JournalKindValue = (typeof JOURNAL_KIND_VALUES)[number];

/** A journal entry as stored, with the scenario's current label and the author's name. */
export interface ScenarioRunRecord {
  readonly id: string;
  readonly scenario_id: string;
  readonly scenario_label: string;
  readonly scenario_version: number;
  readonly input_hash: string;
  readonly kind: JournalKindValue;
  readonly created_by: string;
  /** app_user.name; null when unknown. */
  readonly created_by_name: string | null;
  readonly created_at: string;
  readonly note: string | null;
  readonly headline: Record<string, number>;
  /** The domain's ChangedSummaryData as stored. */
  readonly changed_summary: Record<string, unknown>;
  /** The scenario's resolved inputs (`<var>|<member>` -> value); null in list pages (not selected). */
  readonly inputs: Record<string, number> | null;
  /** The scenario's own node pins as `<node>|<member>` -> { value, reason }; null in list pages (not selected). */
  readonly node_overrides: Record<string, { value: number; reason: string }> | null;
}

export interface NewScenarioRun {
  readonly scenario_id: string;
  readonly scenario_version: number;
  readonly input_hash: string;
  readonly kind: JournalKindValue;
  readonly created_by: string;
  readonly note: string | null;
  readonly headline: Record<string, number>;
  readonly changed_summary: Record<string, unknown>;
  readonly inputs: Record<string, number>;
  readonly node_overrides: Record<string, { value: number; reason: string }>;
}

interface Raw extends Record<string, unknown> {
  id: string;
  scenario_id: string;
  scenario_label: string;
  scenario_version: number;
  input_hash: string;
  kind: JournalKindValue;
  created_by: string;
  created_by_name: string | null;
  created_at: Date | string;
  at: string;
  note: string | null;
  headline: Record<string, number>;
  changed_summary: Record<string, unknown>;
  inputs: Record<string, number> | null;
  node_overrides: Record<string, { value: number; reason: string }> | null;
}

const toRecord = (r: Raw): ScenarioRunRecord => ({
  id: r.id,
  scenario_id: r.scenario_id,
  scenario_label: r.scenario_label,
  scenario_version: r.scenario_version,
  input_hash: r.input_hash,
  kind: r.kind,
  created_by: r.created_by,
  created_by_name: r.created_by_name,
  created_at: iso(r.created_at),
  note: r.note,
  headline: r.headline,
  changed_summary: r.changed_summary,
  inputs: r.inputs,
  node_overrides: r.node_overrides,
});

const json = (v: unknown) => sql`${JSON.stringify(v)}::jsonb`;

const columns = (withInputs: boolean) => sql`
  r.id::text as id, r.scenario_id::text as scenario_id, s.label as scenario_label, r.scenario_version, r.input_hash,
  r.kind, r.created_by::text as created_by, u.name as created_by_name, r.created_at,
  to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at,
  r.note, r.headline, r.changed_summary, ${withInputs ? sql`r.inputs` : sql`null::jsonb`} as inputs,
  ${withInputs ? sql`r.node_overrides` : sql`null::jsonb`} as node_overrides`;

const FROM = sql`
  from scenario_run r
  join scenario s on s.tenant_id = r.tenant_id and s.id = r.scenario_id
  left join app_user u on u.id = r.created_by`;

/** Insert one run of the current tenant; returns its id. */
export async function insertScenarioRun(tx: TenantTx, run: NewScenarioRun): Promise<string> {
  const { tenantId } = tenantScope(tx, 'insertScenarioRun');
  const res = await tx.execute<{ id: string }>(sql`
    insert into scenario_run (tenant_id, scenario_id, scenario_version, input_hash, kind, created_by, note, headline, changed_summary, inputs, node_overrides)
    values (${tenantId}::uuid, ${run.scenario_id}::uuid, ${run.scenario_version}, ${run.input_hash}, ${run.kind},
            ${run.created_by}::uuid, ${run.note}, ${json(run.headline)}, ${json(run.changed_summary)}, ${json(run.inputs)}, ${json(run.node_overrides)})
    returning id::text as id`);
  return res.rows[0]!.id;
}

/** Move a run (an automatic one, within its edit burst) to a newer state of its scenario; false when there is no such run. */
export async function updateScenarioRun(
  tx: TenantTx,
  id: string,
  next: Pick<NewScenarioRun, 'scenario_version' | 'input_hash' | 'headline' | 'changed_summary' | 'inputs' | 'node_overrides'>,
): Promise<boolean> {
  const { tenantId } = tenantScope(tx, 'updateScenarioRun');
  if (!isUuid(id)) return false;
  const res = await tx.execute(sql`
    update scenario_run set scenario_version = ${next.scenario_version}, input_hash = ${next.input_hash},
      headline = ${json(next.headline)}, changed_summary = ${json(next.changed_summary)}, inputs = ${json(next.inputs)},
      node_overrides = ${json(next.node_overrides)}
    where tenant_id = ${tenantId}::uuid and id = ${id}::uuid`);
  return (res.rowCount ?? 0) > 0;
}

/** Runs of the tenant by id, with their inputs; unknown ids are absent. */
export async function getScenarioRuns(tx: TenantTx, ids: readonly string[]): Promise<ScenarioRunRecord[]> {
  const { tenantId } = tenantScope(tx, 'getScenarioRuns');
  const valid = ids.filter(isUuid);
  if (valid.length === 0) return [];
  const res = await tx.execute<Raw>(sql`select ${columns(true)} ${FROM}
    where r.tenant_id = ${tenantId}::uuid and r.id in (${sql.join(valid.map((v) => sql`${v}::uuid`), sql`, `)})`);
  return res.rows.map(toRecord);
}

export interface LatestRunFilter {
  /** Only this person's runs. */
  readonly createdBy?: string;
  /** Not this run (the one being moved). */
  readonly excludeId?: string;
  /** Only runs created before this one (ISO 8601). */
  readonly before?: string;
}

/** The newest run of a scenario (optionally one person's, before a time), with its inputs; null when none. */
export async function latestScenarioRun(
  tx: TenantTx,
  scenarioId: string,
  filter: LatestRunFilter = {},
): Promise<ScenarioRunRecord | null> {
  const { tenantId } = tenantScope(tx, 'latestScenarioRun');
  if (!isUuid(scenarioId)) return null;
  const res = await tx.execute<Raw>(sql`select ${columns(true)} ${FROM}
    where r.tenant_id = ${tenantId}::uuid and r.scenario_id = ${scenarioId}::uuid
      and (${filter.createdBy ?? null}::uuid is null or r.created_by = ${filter.createdBy ?? null}::uuid)
      and (${filter.excludeId ?? null}::uuid is null or r.id <> ${filter.excludeId ?? null}::uuid)
      and (${filter.before ?? null}::timestamptz is null or r.created_at < ${filter.before ?? null}::timestamptz)
    order by r.created_at desc, r.id desc limit 1`);
  const [r] = res.rows;
  return r ? toRecord(r) : null;
}

export interface JournalFilter {
  readonly scenarioId?: string;
  readonly userId?: string;
  readonly kind?: string;
  /** Text search over note, scenario label, author name and the changed inputs' labels. */
  readonly q?: string;
  readonly cursor?: string | null;
  readonly limit?: number;
}

export interface JournalPage {
  readonly runs: readonly ScenarioRunRecord[];
  readonly nextCursor: string | null;
}

export const DEFAULT_JOURNAL_LIMIT = 50;
export const MAX_JOURNAL_LIMIT = 200;

const likePattern = (q: string): string => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** The tenant's runs, newest first, filtered; keyset-paginated (the same cursor form as the changeset history). */
export async function listScenarioRuns(tx: TenantTx, filter: JournalFilter = {}): Promise<JournalPage> {
  const { tenantId } = tenantScope(tx, 'listScenarioRuns');
  const limit = Math.min(Math.max(1, Math.trunc(filter.limit ?? DEFAULT_JOURNAL_LIMIT)), MAX_JOURNAL_LIMIT);
  const after = filter.cursor ? decodeCursor(filter.cursor) : null;
  if (
    (filter.scenarioId !== undefined && !isUuid(filter.scenarioId)) ||
    (filter.userId !== undefined && !isUuid(filter.userId)) ||
    (filter.kind !== undefined && !(JOURNAL_KIND_VALUES as readonly string[]).includes(filter.kind))
  ) {
    return { runs: [], nextCursor: null };
  }
  const pattern = filter.q === undefined ? null : likePattern(filter.q);
  const res = await tx.execute<Raw>(sql`select ${columns(false)} ${FROM}
    where r.tenant_id = ${tenantId}::uuid
      and (${filter.scenarioId ?? null}::uuid is null or r.scenario_id = ${filter.scenarioId ?? null}::uuid)
      and (${filter.userId ?? null}::uuid is null or r.created_by = ${filter.userId ?? null}::uuid)
      and (${filter.kind ?? null}::text is null or r.kind = ${filter.kind ?? null}::text)
      and (${pattern}::text is null
           or r.note ilike ${pattern} or s.label ilike ${pattern} or u.name ilike ${pattern}
           or (r.changed_summary -> 'top')::text ilike ${pattern})
      and (${after?.at ?? null}::timestamptz is null
           or (r.created_at, r.id) < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
    order by r.created_at desc, r.id desc
    limit ${limit + 1}`);
  const page = res.rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor = res.rows.length > limit && last ? encodeCursor({ at: last.at, id: last.id }) : null;
  return { runs: page.map(toRecord), nextCursor };
}

/** Newest runs of the tenant for the drift series (headline only), oldest first. */
export async function listRunsForDrift(tx: TenantTx, limit = 500): Promise<ScenarioRunRecord[]> {
  const { tenantId } = tenantScope(tx, 'listRunsForDrift');
  const res = await tx.execute<Raw>(sql`select * from (
      select ${columns(false)} ${FROM}
      where r.tenant_id = ${tenantId}::uuid
      order by r.created_at desc, r.id desc limit ${Math.max(1, Math.trunc(limit))}
    ) t order by t.created_at, t.id`);
  return res.rows.map(toRecord);
}

/** The latest applied changeset of a person on a scenario made before `before` (ISO), or null: where an edit burst began. */
export async function lastEditAt(
  tx: TenantTx,
  scenarioId: string,
  userId: string,
  excludeChangesetId?: string,
): Promise<string | null> {
  const { tenantId } = tenantScope(tx, 'lastEditAt');
  if (!isUuid(scenarioId) || !isUuid(userId)) return null;
  const res = await tx.execute<{ at: Date | string }>(sql`
    select max(c.created_at) as at from changeset c
    where c.tenant_id = ${tenantId}::uuid and c.scenario_id = ${scenarioId}::uuid and c.created_by = ${userId}::uuid
      and c.status in ('applied', 'reverted')
      and (${excludeChangesetId ?? null}::uuid is null or c.id <> ${excludeChangesetId ?? null}::uuid)`);
  const at = res.rows[0]?.at;
  return at === null || at === undefined ? null : iso(at);
}

/** Who last changed each cell of a scenario at or after `since` (display name): one row per cell. */
export interface CellAuthor extends Record<string, unknown> {
  readonly key: string;
  readonly member_key: string;
  readonly by: string | null;
}

export async function loadCellAuthors(tx: TenantTx, scenarioId: string, since: string | null): Promise<CellAuthor[]> {
  const { tenantId } = tenantScope(tx, 'loadCellAuthors');
  if (!isUuid(scenarioId)) return [];
  const res = await tx.execute<CellAuthor>(sql`
    select distinct on (ch.key, ch.member_key) ch.key, ch.member_key, u.name as by
    from changeset c
    join change ch on ch.tenant_id = c.tenant_id and ch.changeset_id = c.id
    left join app_user u on u.id = c.created_by
    where c.tenant_id = ${tenantId}::uuid and c.scenario_id = ${scenarioId}::uuid and c.status = 'applied'
      and ch.target in ('scenario_value', 'variable_value')
      and (${since}::timestamptz is null or c.created_at >= ${since}::timestamptz)
    order by ch.key, ch.member_key, c.created_at desc, c.id desc`);
  return res.rows;
}

/** One applied variable change of the tenant (any scenario or the defaults), for the insights. */
export interface VariableChangeRow {
  readonly scenario_id: string | null;
  readonly key: string;
  readonly member_key: string;
  /** The value set; null when the change cleared the cell. */
  readonly to: number | null;
  readonly by: string;
}

export async function loadVariableChanges(tx: TenantTx, limit = 20000): Promise<VariableChangeRow[]> {
  const { tenantId } = tenantScope(tx, 'loadVariableChanges');
  const res = await tx.execute<{
    scenario_id: string | null;
    key: string;
    member_key: string;
    to: unknown;
    by: string;
  }>(sql`
    select c.scenario_id::text as scenario_id, ch.key, ch.member_key, ch.new_value as "to", c.created_by::text as by
    from changeset c
    join change ch on ch.tenant_id = c.tenant_id and ch.changeset_id = c.id
    where c.tenant_id = ${tenantId}::uuid and c.status = 'applied' and ch.op <> 'delete'
      and ch.target in ('scenario_value', 'variable_value')
    order by c.created_at desc, c.id desc, ch.seq
    limit ${Math.max(1, Math.trunc(limit))}`);
  return res.rows.map((r) => ({
    scenario_id: r.scenario_id,
    key: r.key,
    member_key: r.member_key,
    to: typeof r.to === 'number' ? r.to : null,
    by: r.by,
  }));
}
