/**
 * STU-01: what the Studies home reads from tier 3. Inside `withTenant`. A study is a solver problem, so its latest run is
 * the newest `solver_run` of the scenario with `spec->>'problem'` = the study's problem (index `solver_run_problem_idx`,
 * manual migration 0019); a study's write is a changeset whose first change note starts `study:<id>:`.
 */
import type { JsonValue } from '@glidepath/domain';
import { sql } from 'drizzle-orm';
import { isUuid } from './repos/rows';
import { tenantScope } from './scope';
import type { TenantTx } from './tenant';
import type { SolverRunRecord } from './jobs/solver-runs';
import { getSolverRun } from './jobs/solver-runs';

/** The newest run on the scenario of each given problem (any status but queued-and-cancelled noise is left to the view). */
export async function latestRunsByProblem(tx: TenantTx, scenarioId: string, problems: readonly string[]): Promise<SolverRunRecord[]> {
  const { tenantId } = tenantScope(tx, 'latestRunsByProblem');
  if (!isUuid(scenarioId) || problems.length === 0) return [];
  const res = await tx.execute<{ id: string }>(sql`
    select distinct on (spec->>'problem') id::text as id
      from solver_run
     where tenant_id = ${tenantId}::uuid and scenario_id = ${scenarioId}::uuid
       and spec->>'problem' in (${sql.join(problems.map((p) => sql`${p}`), sql`, `)})
     order by spec->>'problem', created_at desc`);
  const out: SolverRunRecord[] = [];
  for (const r of res.rows) {
    const run = await getSolverRun(tx, r.id);
    if (run !== null) out.push(run);
  }
  return out;
}

export interface StudyChangesetRow {
  readonly changesetId: string;
  readonly at: string;
  readonly note: string;
  /** The inputs it set: variable changes only, value as written. */
  readonly writes: readonly { readonly var: string; readonly member: string; readonly value: number }[];
}

/** The study changesets of a scenario, newest first (at most `limit`). */
export async function listStudyChangesets(tx: TenantTx, scenarioId: string, limit = 50): Promise<StudyChangesetRow[]> {
  const { tenantId } = tenantScope(tx, 'listStudyChangesets');
  if (!isUuid(scenarioId)) return [];
  const res = await tx.execute<{ id: string; at: Date | string; note: string; key: string | null; member: string | null; value: JsonValue | null }>(sql`
    select cs.id::text as id, cs.created_at as at, first.note as note, c.key as key, c.member_key as member, c.new_value as value
      from (
        select cs0.id, cs0.created_at, ch0.messages->>'note' as note
          from changeset cs0
          join change ch0 on ch0.tenant_id = cs0.tenant_id and ch0.changeset_id = cs0.id and ch0.seq = 0
         where cs0.tenant_id = ${tenantId}::uuid and cs0.scenario_id = ${scenarioId}::uuid and cs0.status = 'applied'
           and ch0.messages->>'note' like 'study:%'
         order by cs0.created_at desc limit ${Math.max(1, Math.min(200, Math.trunc(limit)))}::int
      ) first
      join changeset cs on cs.id = first.id
      left join change c on c.tenant_id = cs.tenant_id and c.changeset_id = cs.id and c.target in ('scenario_value', 'variable_value') and c.op <> 'delete'
     order by cs.created_at desc, c.seq`);
  const by = new Map<string, { changesetId: string; at: string; note: string; writes: { var: string; member: string; value: number }[] }>();
  for (const r of res.rows) {
    const e = by.get(r.id) ?? { changesetId: r.id, at: r.at instanceof Date ? r.at.toISOString() : new Date(String(r.at)).toISOString(), note: r.note, writes: [] };
    if (r.key !== null && typeof r.value === 'number') e.writes.push({ var: r.key, member: r.member ?? '', value: r.value });
    by.set(r.id, e);
  }
  return [...by.values()];
}
