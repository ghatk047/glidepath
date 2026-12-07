/**
 * The numbers of the UAT usage telemetry (manual migration 0021, contract telemetry.ts). Operational limits and report
 * windows, not business numbers; they live here and nowhere else (the SQL function takes the caps as arguments).
 * The contract holds the shared bounds (`TELEMETRY_DAYS_MAX`, `TELEMETRY_SECONDS_MAX`).
 */

/** `GET /api/admin/telemetry`: the window when `?days=` is absent. */
export const TELEMETRY_DEFAULT_DAYS = 14;
/** A person counts as "on a page now" while their view was reported within this many seconds (heartbeat is 30 s). */
export const TELEMETRY_NOW_WINDOW_SECONDS = 120;
/** The click paths show at most this many of the latest views overall, grouped into their sessions. */
export const TELEMETRY_RECENT_VIEWS_MAX = 200;
/** Loose cap: new views one user may start per hour (further reports are dropped, never an error). */
export const TELEMETRY_MAX_NEW_VIEWS_PER_HOUR = 600;
/** Loose cap: reports (starts, heartbeats and last reports) one user may send per minute. */
export const TELEMETRY_MAX_REPORTS_PER_MINUTE = 120;
/** Rows older than this are deleted when the same user writes a new one. */
export const TELEMETRY_KEEP_DAYS = 120;
/** A report body is about 250 bytes; anything over this is refused with 413 before it is parsed. */
export const TELEMETRY_BODY_MAX_CHARS = 1_024;
/** A view's start is clamped into [now - this, now] before it is written (client clocks drift; the SQL accepts 2 days back). */
export const TELEMETRY_START_MAX_AGE_MS = 47 * 3_600_000;
