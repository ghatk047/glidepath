import { TELEMETRY_SECONDS_MAX, type TelemetryViewReport } from '@glidepath/api-contract';

/**
 * The dwell logic of the UAT usage telemetry, free of the DOM and the router so it can be tested with a fake clock.
 *
 * One tracked page = one view: a random id, the route key, the company slug (or null) and when it began. The tracker
 * reports the view when it begins (0 seconds), every heartbeat while the tab is visible, and when the tab is hidden,
 * the page is left or the tab is closed, each time with the seconds the tab was visible on it so far (cumulative: tier 2
 * keeps the largest, so a lost or repeated report does no harm). Only visible time counts: hiding the tab pauses the
 * clock, showing it resumes the same view. A route that is not tracked (the usage page itself, a not-found screen)
 * ends the current view and starts none.
 */

/** What is tracked about a page: a module id or screen name, and the company slug when it is in one. */
export interface TrackedView {
  readonly route: string;
  readonly tenant: string | null;
}

export interface TrackerDeps {
  /** Wall-clock milliseconds. */
  now(): number;
  /** A fresh random view id (a UUID). */
  newId(): string;
  /** Random id of this browser tab's visit. */
  sessionId: string;
  /** Sends one report; failures are the sender's to swallow. */
  send(report: TelemetryViewReport): void;
  /** True while the tab is visible. */
  visible(): boolean;
}

export interface Tracker {
  /** The page changed: finish the current view, start `view` (null: nothing is tracked here). Same page: no-op. */
  navigate(view: TrackedView | null): void;
  /** The tab became hidden (or the page is being left): pause the clock and report. */
  hide(): void;
  /** The tab became visible again: resume the clock. */
  show(): void;
  /** Periodic report while visible. */
  heartbeat(): void;
  /** Report the current view once more (page unload) and stop timing it. */
  stop(): void;
}

interface Current {
  readonly id: string;
  readonly view: TrackedView;
  readonly startedAt: number;
  /** Visible milliseconds before `since`. */
  active: number;
  /** When the current visible stretch began; null while hidden. */
  since: number | null;
  /** Seconds of the last report; null before the first. */
  sent: number | null;
}

export function createTracker(deps: TrackerDeps): Tracker {
  let cur: Current | null = null;

  const seconds = (c: Current): number => {
    const ms = c.active + (c.since === null ? 0 : Math.max(0, deps.now() - c.since));
    return Math.min(TELEMETRY_SECONDS_MAX, Math.round(ms / 1000));
  };

  const report = (c: Current): void => {
    const s = seconds(c);
    if (c.sent === s) return;
    c.sent = s;
    deps.send({
      viewId: c.id,
      sessionId: deps.sessionId,
      route: c.view.route,
      tenant: c.view.tenant,
      startedAt: new Date(c.startedAt).toISOString(),
      seconds: s,
    });
  };

  const pause = (c: Current): void => {
    if (c.since === null) return;
    c.active += Math.max(0, deps.now() - c.since);
    c.since = null;
  };

  return {
    navigate(view) {
      if (cur && view && cur.view.route === view.route && cur.view.tenant === view.tenant) return;
      if (cur) {
        pause(cur);
        report(cur);
        cur = null;
      }
      if (!view) return;
      const now = deps.now();
      cur = { id: deps.newId(), view, startedAt: now, active: 0, since: deps.visible() ? now : null, sent: null };
      report(cur);
    },
    hide() {
      if (!cur) return;
      pause(cur);
      report(cur);
    },
    show() {
      if (cur && cur.since === null) cur.since = deps.now();
    },
    heartbeat() {
      if (cur && cur.since !== null) report(cur);
    },
    stop() {
      if (!cur) return;
      pause(cur);
      report(cur);
      cur = null;
    },
  };
}
