/**
 * ASK-01: `ask_job` (manual migration 0017), one row per "Ask the model" question. Inside `withTenant` only. An ask is
 * private to the person who asked: every function filters on `created_by` = the scope's user as well as on the tenant
 * (RLS is the backstop of the tenant filter; the user filter is this repository's own rule). Business rules (what the
 * result holds, validation, composing the answer) live in the domain; these functions only store and select.
 */
import type { JsonValue } from '@glidepath/domain';
import { and, desc, eq } from 'drizzle-orm';
import { isUuid, iso, jsonb } from './repos/rows';
import { ask_job } from './schema';
import { tenantScope } from './scope';
import type { TenantTx } from './tenant';

export const ASK_STATUS_VALUES = ['queued', 'running', 'ready', 'failed', 'applied', 'discarded'] as const;
export type AskStatusValue = (typeof ASK_STATUS_VALUES)[number];
export const ASK_INTENT_VALUES = ['what_if', 'explain', 'solve', 'unsupported'] as const;
export type AskIntentValue = (typeof ASK_INTENT_VALUES)[number];

/** The longest question stored (the table's CHECK). */
export const ASK_QUESTION_MAX = 500;

type JsonObject = { readonly [key: string]: JsonValue };

export interface AskJobRecord {
  readonly id: string;
  readonly scenario_id: string;
  readonly scenario_version: number;
  readonly created_by: string;
  readonly question: string;
  readonly status: AskStatusValue;
  readonly intent: AskIntentValue | null;
  readonly result: JsonObject;
  readonly error: JsonObject | null;
  readonly usage: JsonObject;
  readonly changeset_id: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface NewAskJob {
  readonly id?: string;
  readonly scenario_id: string;
  readonly scenario_version: number;
  readonly question: string;
}

export interface AskJobPatch {
  readonly status?: AskStatusValue;
  readonly intent?: AskIntentValue | null;
  readonly result?: JsonObject;
  readonly error?: JsonObject | null;
  readonly usage?: JsonObject;
  readonly changeset_id?: string | null;
}

const record = (r: typeof ask_job.$inferSelect): AskJobRecord => ({
  id: r.id,
  scenario_id: r.scenario_id,
  scenario_version: r.scenario_version,
  created_by: r.created_by,
  question: r.question,
  status: r.status as AskStatusValue,
  intent: r.intent as AskIntentValue | null,
  result: r.result as JsonObject,
  error: r.error as JsonObject | null,
  usage: r.usage as JsonObject,
  changeset_id: r.changeset_id,
  created_at: iso(r.created_at),
  updated_at: iso(r.updated_at),
});

/** Insert a `queued` ask of the scope's user. */
export async function createAskJob(tx: TenantTx, input: NewAskJob): Promise<AskJobRecord> {
  const { tenantId, userId } = tenantScope(tx, 'createAskJob');
  const [row] = await tx
    .insert(ask_job)
    .values({
      tenant_id: tenantId,
      id: input.id ?? crypto.randomUUID(),
      scenario_id: input.scenario_id,
      scenario_version: input.scenario_version,
      created_by: userId,
      question: input.question,
      status: 'queued',
    })
    .returning();
  return record(row!);
}

/** One of the user's own asks; another person's, another tenant's or an unknown id is null. */
export async function getAskJob(tx: TenantTx, id: string): Promise<AskJobRecord | null> {
  const { tenantId, userId } = tenantScope(tx, 'getAskJob');
  if (!isUuid(id)) return null;
  const [row] = await tx
    .select()
    .from(ask_job)
    .where(and(eq(ask_job.tenant_id, tenantId), eq(ask_job.created_by, userId), eq(ask_job.id, id)));
  return row ? record(row) : null;
}

export interface AskJobFilter {
  readonly scenarioId?: string;
  /** Newest first; default 10. */
  readonly limit?: number;
}

/** The user's recent asks, newest first. */
export async function listAskJobs(tx: TenantTx, filter: AskJobFilter = {}): Promise<AskJobRecord[]> {
  const { tenantId, userId } = tenantScope(tx, 'listAskJobs');
  if (filter.scenarioId !== undefined && !isUuid(filter.scenarioId)) return [];
  const limit = Math.max(1, Math.min(50, Math.trunc(filter.limit ?? 10)));
  const rows = await tx
    .select()
    .from(ask_job)
    .where(
      and(
        eq(ask_job.tenant_id, tenantId),
        eq(ask_job.created_by, userId),
        filter.scenarioId === undefined ? undefined : eq(ask_job.scenario_id, filter.scenarioId),
      ),
    )
    .orderBy(desc(ask_job.created_at), desc(ask_job.id))
    .limit(limit);
  return rows.map(record);
}

/** Change one of the user's own asks; null when there is none. `updated_at` moves with every change. */
export async function updateAskJob(tx: TenantTx, id: string, patch: AskJobPatch): Promise<AskJobRecord | null> {
  const { tenantId, userId } = tenantScope(tx, 'updateAskJob');
  if (!isUuid(id)) return null;
  const set = {
    ...(patch.status === undefined ? {} : { status: patch.status }),
    ...(patch.intent === undefined ? {} : { intent: patch.intent }),
    ...(patch.result === undefined ? {} : { result: jsonb(patch.result) }),
    ...(patch.error === undefined ? {} : { error: patch.error === null ? null : jsonb(patch.error) }),
    ...(patch.usage === undefined ? {} : { usage: jsonb(patch.usage) }),
    ...(patch.changeset_id === undefined ? {} : { changeset_id: patch.changeset_id }),
    updated_at: new Date(),
  };
  const [row] = await tx
    .update(ask_job)
    .set(set)
    .where(and(eq(ask_job.tenant_id, tenantId), eq(ask_job.created_by, userId), eq(ask_job.id, id)))
    .returning();
  return row ? record(row) : null;
}
