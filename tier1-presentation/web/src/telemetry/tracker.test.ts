import { describe, expect, it } from 'vitest';
import type { TelemetryViewReport } from '@glidepath/api-contract';
import { createTracker } from './tracker';

function setup(visible = true) {
  let t = Date.parse('2026-12-04T10:00:00.000Z');
  let vis = visible;
  let n = 0;
  const sent: TelemetryViewReport[] = [];
  const tracker = createTracker({
    now: () => t,
    newId: () => `view-${++n}`,
    sessionId: 'tab-session-1',
    send: (r) => sent.push(r),
    visible: () => vis,
  });
  return {
    tracker,
    sent,
    advance: (s: number) => void (t += s * 1000),
    setVisible: (v: boolean) => void (vis = v),
  };
}
const cockpit = { route: 'cockpit', tenant: 'aa' };
const levers = { route: 'levers', tenant: 'aa' };

describe('dwell tracker', () => {
  it('reports a view when it begins (0 s) and again with the seconds seen when the next page opens', () => {
    const { tracker, sent, advance } = setup();
    tracker.navigate(cockpit);
    expect(sent).toEqual([
      { viewId: 'view-1', sessionId: 'tab-session-1', route: 'cockpit', tenant: 'aa', startedAt: '2026-12-04T10:00:00.000Z', seconds: 0 },
    ]);
    advance(42);
    tracker.navigate(levers);
    expect(sent.map((r) => [r.viewId, r.route, r.seconds])).toEqual([
      ['view-1', 'cockpit', 0],
      ['view-1', 'cockpit', 42],
      ['view-2', 'levers', 0],
    ]);
    expect(sent[2]!.startedAt).toBe('2026-12-04T10:00:42.000Z');
  });

  it('heartbeats report the cumulative seconds while visible', () => {
    const { tracker, sent, advance } = setup();
    tracker.navigate(cockpit);
    advance(30);
    tracker.heartbeat();
    advance(30);
    tracker.heartbeat();
    expect(sent.map((r) => r.seconds)).toEqual([0, 30, 60]);
  });

  it('counts only visible time: a hidden tab pauses the clock, showing it resumes the same view', () => {
    const { tracker, sent, advance } = setup();
    tracker.navigate(cockpit);
    advance(10);
    tracker.hide();
    advance(600);
    tracker.heartbeat(); // hidden: nothing
    tracker.show();
    advance(5);
    tracker.stop();
    expect(sent.map((r) => [r.viewId, r.seconds])).toEqual([
      ['view-1', 0],
      ['view-1', 10],
      ['view-1', 15],
    ]);
  });

  it('a view opened in a hidden tab starts counting when the tab is shown', () => {
    const { tracker, sent, advance, setVisible } = setup(false);
    tracker.navigate(cockpit);
    advance(100);
    setVisible(true);
    tracker.show();
    advance(7);
    tracker.stop();
    expect(sent.map((r) => r.seconds)).toEqual([0, 7]);
  });

  it('the same page again is not a new view; hiding twice reports once', () => {
    const { tracker, sent, advance } = setup();
    tracker.navigate(cockpit);
    advance(3);
    tracker.navigate({ ...cockpit });
    tracker.hide();
    tracker.hide();
    tracker.stop();
    expect(sent.map((r) => [r.viewId, r.seconds])).toEqual([
      ['view-1', 0],
      ['view-1', 3],
    ]);
    // another company is another view
    tracker.navigate(cockpit);
    tracker.navigate({ route: 'cockpit', tenant: 'bb' });
    expect(new Set(sent.map((r) => r.viewId)).size).toBe(3);
  });

  it('a page that is not tracked ends the current view and starts none', () => {
    const { tracker, sent, advance } = setup();
    tracker.navigate(cockpit);
    advance(20);
    tracker.navigate(null);
    advance(500);
    tracker.heartbeat();
    tracker.stop();
    expect(sent.map((r) => r.seconds)).toEqual([0, 20]);
  });

  it('caps one view at the contract maximum', () => {
    const { tracker, sent, advance } = setup();
    tracker.navigate(cockpit);
    advance(2 * 86_400);
    tracker.stop();
    expect(sent.at(-1)!.seconds).toBe(86_400);
  });
});
