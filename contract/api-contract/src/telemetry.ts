import { z } from 'zod';
import { Timestamp } from './ids';

/**
 * Self-hosted usage telemetry for the UAT (manual migration 0021 `page_view`; no third-party analytics).
 *
 * - `POST /api/telemetry/view`   `TelemetryViewReport`  → `TelemetryAccepted`  (any signed-in user; CSRF like every mutation)
 * - `GET /api/admin/telemetry`   `TelemetryQuery`       → `AdminTelemetry`     (PLATFORM_ADMIN_EMAILS only, else 403)
 *
 * One row per view of a page (an app module or a screen, never a field or a lever): the browser reports the view's
 * own id with its start, again while the tab is visible, and once more when the tab is hidden or closed, each time
 * with the seconds seen so far. The server keeps the largest. Only the user's id, the route, the company slug and
 * the times are stored.
 */

/** Longest route key (a module id or screen name) and its pattern; manual migration 0021 says the same. */
export const TELEMETRY_ROUTE_MAX = 40;
/** Most seconds one view can hold (a day); a longer one is a tab left open. */
export const TELEMETRY_SECONDS_MAX = 86_400;
/** Largest `?days=` window of the administrators' report. */
export const TELEMETRY_DAYS_MAX = 90;

/** A module id or screen name: lower-case letters, digits and dashes. */
export const TelemetryRoute = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'A route key');
/** Random id of one browser tab's visit (`sessionStorage`). */
export const TelemetrySessionId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'A session id');
/** The company slug of the page, when it is inside one. */
export const TelemetryTenant = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,30}[A-Za-z0-9]$/, 'A company slug');

/** Body of `POST /api/telemetry/view`: the view so far. Nothing else is accepted. */
export const TelemetryViewReport = z
  .object({
    /** Random id of this view (one per navigation), chosen by the browser. */
    viewId: z.uuid(),
    sessionId: TelemetrySessionId,
    route: TelemetryRoute,
    tenant: TelemetryTenant.nullable(),
    /** When the view began. */
    startedAt: Timestamp,
    /** Seconds the tab was visible on the page so far. */
    seconds: z.number().int().min(0).max(TELEMETRY_SECONDS_MAX),
  })
  .strict();
export type TelemetryViewReport = z.infer<typeof TelemetryViewReport>;

/** Answer of `POST /api/telemetry/view`: false when the report was dropped (a cap or a bad id); never an error for the page. */
export const TelemetryAccepted = z.object({ recorded: z.boolean() });
export type TelemetryAccepted = z.infer<typeof TelemetryAccepted>;

/** Query of `GET /api/admin/telemetry`: how many days back (default 14, at most 90). */
export const TelemetryQuery = z.object({
  days: z.coerce.number().int().min(1).max(TELEMETRY_DAYS_MAX).optional(),
});
export type TelemetryQuery = z.infer<typeof TelemetryQuery>;

/** One person's use in the window. */
export const TelemetryUser = z.object({
  email: z.string(),
  name: z.string(),
  lastSeenAt: Timestamp,
  sessions: z.number().int().nonnegative(),
  views: z.number().int().nonnegative(),
  totalSeconds: z.number().int().nonnegative(),
});
export type TelemetryUser = z.infer<typeof TelemetryUser>;

/** One page (route key) in the window. */
export const TelemetryPage = z.object({
  route: z.string(),
  views: z.number().int().nonnegative(),
  users: z.number().int().nonnegative(),
  totalSeconds: z.number().int().nonnegative(),
  avgSeconds: z.number().nonnegative(),
});
export type TelemetryPage = z.infer<typeof TelemetryPage>;

/** One step of a click path. */
export const TelemetryStep = z.object({
  route: z.string(),
  tenant: z.string().nullable(),
  at: Timestamp,
  seconds: z.number().int().nonnegative(),
});
export type TelemetryStep = z.infer<typeof TelemetryStep>;

/** The steps of one browser-tab session, oldest first. */
export const TelemetryPath = z.object({
  email: z.string(),
  name: z.string(),
  sessionId: z.string(),
  startedAt: Timestamp,
  steps: z.array(TelemetryStep),
});
export type TelemetryPath = z.infer<typeof TelemetryPath>;

/** Someone whose last view was reported inside the "now" window. */
export const TelemetryNow = z.object({
  email: z.string(),
  name: z.string(),
  route: z.string(),
  tenant: z.string().nullable(),
  since: Timestamp,
  seconds: z.number().int().nonnegative(),
});
export type TelemetryNow = z.infer<typeof TelemetryNow>;

/** Answer of `GET /api/admin/telemetry`. */
export const AdminTelemetry = z.object({
  /** The window the numbers cover. */
  days: z.number().int().positive(),
  generatedAt: Timestamp,
  /** A user counts as on a page while their view was reported within this many seconds. */
  nowWindowSeconds: z.number().int().positive(),
  /** Most recently seen first. */
  users: z.array(TelemetryUser),
  /** Most viewed first. */
  pages: z.array(TelemetryPage),
  /** The latest sessions (their most recent views, capped overall), newest first. */
  paths: z.array(TelemetryPath),
  now: z.array(TelemetryNow),
});
export type AdminTelemetry = z.infer<typeof AdminTelemetry>;
