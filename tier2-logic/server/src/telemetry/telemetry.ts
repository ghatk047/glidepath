import { AdminTelemetry, TELEMETRY_DAYS_MAX, TelemetryViewReport } from '@glidepath/api-contract';
import type { TelemetryAccepted, TelemetryPath, TelemetryQuery } from '@glidepath/api-contract';
import type { Db } from '@glidepath/data-access';
import type { Logger } from '../app/logger';
import { ApiError } from '../app/problem';
import { createRateLimiter } from '../routes/onboarding/rate-limit';
import {
  TELEMETRY_BODY_MAX_CHARS,
  TELEMETRY_DEFAULT_DAYS,
  TELEMETRY_KEEP_DAYS,
  TELEMETRY_MAX_NEW_VIEWS_PER_HOUR,
  TELEMETRY_MAX_REPORTS_PER_MINUTE,
  TELEMETRY_NOW_WINDOW_SECONDS,
  TELEMETRY_RECENT_VIEWS_MAX,
  TELEMETRY_START_MAX_AGE_MS,
} from './config';
import { recentViews, recordPageView, usageByPage, usageByUser, viewsNow } from './store';
import type { ViewRow } from './store';

/**
 * UAT usage telemetry (manual migration 0021): which page each signed-in user was on and for how long. Self-hosted,
 * in this database; nothing but the user id, the route key, the company slug and the times is recorded. Telemetry never
 * fails the app: a report that cannot be written is logged and answered as not recorded.
 */

const iso = (d: Date | string): string => new Date(d).toISOString();

/** `?days=`: the window, default {@link TELEMETRY_DEFAULT_DAYS}, at most the contract's maximum. */
export const windowDays = (q: TelemetryQuery): number => Math.min(q.days ?? TELEMETRY_DEFAULT_DAYS, TELEMETRY_DAYS_MAX);

/** One per app instance: at most {@link TELEMETRY_MAX_REPORTS_PER_MINUTE} reports per user per minute. */
export function createReportLimiter(now: () => number) {
  return createRateLimiter({ max: TELEMETRY_MAX_REPORTS_PER_MINUTE, windowMs: 60_000, now });
}

/** The raw body of `POST /api/telemetry/view`: at most {@link TELEMETRY_BODY_MAX_CHARS} characters (413), then JSON (400). */
export function parseReportBody(text: string): unknown {
  if (text.length > TELEMETRY_BODY_MAX_CHARS) {
    throw new ApiError({ status: 413, title: 'Payload too large', detail: 'A page view report is a few hundred bytes.' });
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw ApiError.badRequest('The body is not JSON.');
  }
}

/** A start time inside what the SQL function accepts: never in the future, never more than ~2 days back. */
export function clampStart(startedAt: string, now: Date): string {
  const t = new Date(startedAt).getTime();
  return new Date(Math.min(now.getTime(), Math.max(now.getTime() - TELEMETRY_START_MAX_AGE_MS, t))).toISOString();
}

/**
 * `POST /api/telemetry/view`: validates the body (422 through the contract) and writes the signed-in user's view.
 * `limited` says the user is over their per-minute cap: nothing is written. A database failure is logged, not thrown.
 */
export async function reportView(db: Db, userId: string, body: unknown, limited: boolean, now: Date, log: Logger): Promise<TelemetryAccepted> {
  const parsed = TelemetryViewReport.parse(body);
  if (limited) return { recorded: false };
  const view = { ...parsed, startedAt: clampStart(parsed.startedAt, now) };
  try {
    const recorded = await recordPageView(db, userId, view, { maxNewPerHour: TELEMETRY_MAX_NEW_VIEWS_PER_HOUR, keepDays: TELEMETRY_KEEP_DAYS });
    return { recorded };
  } catch (err) {
    log.warn('telemetry: a page view was not recorded', { err });
    return { recorded: false };
  }
}

/** Sessions of the latest views: oldest step first inside a session, the session with the newest step first. */
export function groupPaths(rows: readonly ViewRow[]): TelemetryPath[] {
  const sessions = new Map<string, ViewRow[]>();
  for (const r of rows) {
    const key = `${r.email}\u0000${r.sessionId}`;
    const list = sessions.get(key);
    if (list) list.push(r);
    else sessions.set(key, [r]);
  }
  const t = (r: ViewRow) => new Date(r.startedAt).getTime();
  return [...sessions.values()]
    .map((list) => [...list].sort((a, b) => t(a) - t(b)))
    .sort((a, b) => t(b.at(-1)!) - t(a.at(-1)!))
    .map((steps) => ({
      email: steps[0]!.email,
      name: steps[0]!.name,
      sessionId: steps[0]!.sessionId,
      startedAt: iso(steps[0]!.startedAt),
      steps: steps.map((s) => ({ route: s.route, tenant: s.tenant, at: iso(s.startedAt), seconds: s.seconds })),
    }));
}

/** `GET /api/admin/telemetry`: per user, per page, the latest click paths and who is on which page now. */
export async function adminTelemetry(db: Db, query: TelemetryQuery, now: Date): Promise<AdminTelemetry> {
  const days = windowDays(query);
  const [users, pages, views, current] = await Promise.all([
    usageByUser(db, days),
    usageByPage(db, days),
    recentViews(db, days, TELEMETRY_RECENT_VIEWS_MAX),
    viewsNow(db, TELEMETRY_NOW_WINDOW_SECONDS),
  ]);
  return AdminTelemetry.parse({
    days,
    generatedAt: now.toISOString(),
    nowWindowSeconds: TELEMETRY_NOW_WINDOW_SECONDS,
    users: users.map((u) => ({ email: u.email, name: u.name, lastSeenAt: iso(u.lastSeen), sessions: u.sessions, views: u.views, totalSeconds: u.seconds })),
    pages: pages.map((p) => ({
      route: p.route,
      views: p.views,
      users: p.users,
      totalSeconds: p.seconds,
      avgSeconds: Math.round((p.seconds / Math.max(1, p.views)) * 10) / 10,
    })),
    paths: groupPaths(views),
    now: current.map((n) => ({ email: n.email, name: n.name, route: n.route, tenant: n.tenant, since: iso(n.startedAt), seconds: n.seconds })),
  });
}
