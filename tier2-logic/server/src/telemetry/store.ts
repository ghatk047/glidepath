import type { TelemetryViewReport } from '@glidepath/api-contract';
import { sql } from '@glidepath/data-access';
import type { Executor } from '../auth/store';

/**
 * SQL of the usage telemetry (manual migration 0021). Writes go through the SECURITY DEFINER function
 * `record_page_view`; the reads are plain SELECTs of the global `page_view` and `app_user` tables (SELECT-only for the
 * app role), reachable only from the administrators' route. Values travel as bind parameters.
 */

export interface RecordCaps {
  readonly maxNewPerHour: number;
  readonly keepDays: number;
}

/** True when the view was written (created or raised), false when a cap or another user's id dropped it. */
export async function recordPageView(ex: Executor, userId: string, v: TelemetryViewReport, caps: RecordCaps): Promise<boolean> {
  const r = await ex.execute<{ ok: boolean }>(
    sql`select record_page_view(${userId}::uuid, ${v.viewId}::uuid, ${v.sessionId}, ${v.tenant}::text, ${v.route},
      ${v.startedAt}::timestamptz, ${v.seconds}::integer, ${caps.maxNewPerHour}::integer, make_interval(days => ${caps.keepDays}::integer)) as ok`,
  );
  return r.rows[0]?.ok === true;
}

type Ts = Date | string;

export interface UserUsageRow {
  email: string;
  name: string;
  lastSeen: Ts;
  sessions: number;
  views: number;
  seconds: number;
}
export interface PageUsageRow {
  route: string;
  views: number;
  users: number;
  seconds: number;
}
export interface ViewRow {
  email: string;
  name: string;
  sessionId: string;
  route: string;
  tenant: string | null;
  startedAt: Ts;
  seconds: number;
}
export interface NowRow {
  email: string;
  name: string;
  route: string;
  tenant: string | null;
  startedAt: Ts;
  seconds: number;
}

export async function usageByUser(ex: Executor, days: number): Promise<UserUsageRow[]> {
  const r = await ex.execute<{ email: string; name: string; last_seen: Ts; sessions: number; views: number; seconds: number }>(
    sql`select u.email::text as email, u.name, max(v.updated_at) as last_seen,
        count(distinct v.session_id)::integer as sessions, count(*)::integer as views, coalesce(sum(v.seconds), 0)::integer as seconds
      from page_view v join app_user u on u.id = v.user_id
      where v.started_at >= now() - make_interval(days => ${days}::integer)
      group by u.id, u.email, u.name
      order by max(v.updated_at) desc, u.email::text collate "C"`,
  );
  return r.rows.map((x) => ({ email: x.email, name: x.name, lastSeen: x.last_seen, sessions: Number(x.sessions), views: Number(x.views), seconds: Number(x.seconds) }));
}

export async function usageByPage(ex: Executor, days: number): Promise<PageUsageRow[]> {
  const r = await ex.execute<{ route: string; views: number; users: number; seconds: number }>(
    sql`select v.route, count(*)::integer as views, count(distinct v.user_id)::integer as users, coalesce(sum(v.seconds), 0)::integer as seconds
      from page_view v
      where v.started_at >= now() - make_interval(days => ${days}::integer)
      group by v.route
      order by count(*) desc, v.route collate "C"`,
  );
  return r.rows.map((x) => ({ route: x.route, views: Number(x.views), users: Number(x.users), seconds: Number(x.seconds) }));
}

/** The latest `limit` views in the window, newest first. */
export async function recentViews(ex: Executor, days: number, limit: number): Promise<ViewRow[]> {
  const r = await ex.execute<{ email: string; name: string; session_id: string; route: string; tenant_slug: string | null; started_at: Ts; seconds: number }>(
    sql`select u.email::text as email, u.name, v.session_id, v.route, v.tenant_slug, v.started_at, v.seconds
      from page_view v join app_user u on u.id = v.user_id
      where v.started_at >= now() - make_interval(days => ${days}::integer)
      order by v.started_at desc, v.id
      limit ${limit}::integer`,
  );
  return r.rows.map((x) => ({
    email: x.email,
    name: x.name,
    sessionId: x.session_id,
    route: x.route,
    tenant: x.tenant_slug,
    startedAt: x.started_at,
    seconds: Number(x.seconds),
  }));
}

/** Each person's latest view, when it was reported within `windowSeconds`. */
export async function viewsNow(ex: Executor, windowSeconds: number): Promise<NowRow[]> {
  const r = await ex.execute<{ email: string; name: string; route: string; tenant_slug: string | null; started_at: Ts; seconds: number }>(
    sql`select email, name, route, tenant_slug, started_at, seconds from (
        select distinct on (v.user_id) u.email::text as email, u.name, v.route, v.tenant_slug, v.started_at, v.seconds, v.updated_at
        from page_view v join app_user u on u.id = v.user_id
        where v.updated_at >= now() - make_interval(secs => ${windowSeconds}::integer)
        order by v.user_id, v.updated_at desc
      ) latest order by updated_at desc, email collate "C"`,
  );
  return r.rows.map((x) => ({ email: x.email, name: x.name, route: x.route, tenant: x.tenant_slug, startedAt: x.started_at, seconds: Number(x.seconds) }));
}
