import { useEffect, useRef } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { readCsrfCookie, CSRF_HEADER } from '../data/csrf-fetch';
import { viewOf } from './route';
import { createTracker, type Tracker } from './tracker';
import { apiRoutes, type TelemetryViewReport } from '@glidepath/api-contract';

/** How often a visible tab reports the view it is on; tier 2's "on a page now" window is a few times longer. */
export const HEARTBEAT_MS = 30_000;
const SESSION_KEY = 'gp_tab';

/** Random id of this browser tab's visit: `sessionStorage` (one per tab), else a per-load one. */
export function tabSessionId(): string {
  const fresh = () => globalThis.crypto.randomUUID();
  try {
    const kept = globalThis.sessionStorage.getItem(SESSION_KEY);
    if (kept) return kept;
    const id = fresh();
    globalThis.sessionStorage.setItem(SESSION_KEY, id);
    return id;
  } catch {
    return fresh();
  }
}

/**
 * Sends one report to `POST /api/telemetry/view`. `fetch` with `keepalive` (it survives the page unloading, and unlike
 * `navigator.sendBeacon` it can carry the `x-csrf-token` header tier 2 requires of every mutation). Signed out (no CSRF
 * cookie): nothing is sent. Any failure is swallowed: telemetry never disturbs the app.
 */
export function sendReport(report: TelemetryViewReport): void {
  try {
    const token = readCsrfCookie(globalThis.document?.cookie ?? '');
    if (token === null) return;
    void globalThis
      .fetch(apiRoutes.telemetryView.path, {
        method: 'POST',
        keepalive: true,
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', [CSRF_HEADER]: token },
        body: JSON.stringify(report),
      })
      .catch(() => undefined);
  } catch {
    /* ignore */
  }
}

/**
 * Renders nothing. Follows the router's resolved location, reports the page the viewer is on (an app module or a
 * screen, see route.ts) with the seconds the tab was visible on it, and pauses while the tab is hidden.
 */
export function UsageTracker({ send = sendReport }: { send?: (r: TelemetryViewReport) => void }) {
  const view = useRouterState({
    select: (s) => {
      const v = viewOf(s.matches.at(-1));
      return v ? `${v.route}\u0000${v.tenant ?? ''}` : '';
    },
  });
  const tracker = useRef<Tracker | null>(null);
  const sender = useRef(send);
  sender.current = send;

  useEffect(() => {
    const t = createTracker({
      now: () => Date.now(),
      newId: () => globalThis.crypto.randomUUID(),
      sessionId: tabSessionId(),
      send: (r) => sender.current(r),
      visible: () => globalThis.document?.visibilityState !== 'hidden',
    });
    tracker.current = t;
    const onVisibility = () => (globalThis.document.visibilityState === 'hidden' ? t.hide() : t.show());
    const onHide = () => t.hide();
    const onShow = () => {
      if (globalThis.document.visibilityState !== 'hidden') t.show();
    };
    globalThis.document.addEventListener('visibilitychange', onVisibility);
    globalThis.addEventListener('pagehide', onHide);
    globalThis.addEventListener('pageshow', onShow);
    const timer = globalThis.setInterval(() => t.heartbeat(), HEARTBEAT_MS);
    return () => {
      globalThis.clearInterval(timer);
      globalThis.document.removeEventListener('visibilitychange', onVisibility);
      globalThis.removeEventListener('pagehide', onHide);
      globalThis.removeEventListener('pageshow', onShow);
      t.stop();
      tracker.current = null;
    };
  }, []);

  useEffect(() => {
    if (!view) return tracker.current?.navigate(null);
    const [route = '', tenant = ''] = view.split('\u0000');
    tracker.current?.navigate({ route, tenant: tenant === '' ? null : tenant });
  }, [view]);

  return null;
}
