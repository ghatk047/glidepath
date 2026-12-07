import { describe, expect, it } from 'vitest';
import { telemetryRouteFixtures } from './fixtures/m6';
import { AdminTelemetry, TELEMETRY_DAYS_MAX, TELEMETRY_SECONDS_MAX, TelemetryQuery, TelemetryViewReport } from './telemetry';
import { apiRoutes, telemetryRoutes } from './routes';

describe('telemetry.spec: UAT usage telemetry', () => {
  it('lists POST /api/telemetry/view and GET /api/admin/telemetry, both in apiRoutes, one fixture each that round-trips', () => {
    expect(Object.values(telemetryRoutes).map((r) => `${r.method} ${r.path} ${r.status}`)).toEqual([
      'POST /api/telemetry/view 202',
      'GET /api/admin/telemetry 200',
    ]);
    for (const id of Object.keys(telemetryRoutes)) expect(apiRoutes).toHaveProperty(id);
    expect(Object.keys(telemetryRouteFixtures).sort()).toEqual(Object.keys(telemetryRoutes).sort());
    const b = telemetryRouteFixtures.telemetryView.body;
    expect(TelemetryViewReport.parse(b)).toEqual(b);
    const r = telemetryRouteFixtures.adminTelemetry.response;
    expect(AdminTelemetry.parse(r)).toEqual(r);
  });

  it('a report holds only the view: a uuid, a session id, a route key, a slug or null, a start and bounded seconds', () => {
    const ok = telemetryRouteFixtures.telemetryView.body;
    expect(TelemetryViewReport.safeParse({ ...ok, tenant: null }).success).toBe(true);
    expect(TelemetryViewReport.safeParse({ ...ok, seconds: TELEMETRY_SECONDS_MAX }).success).toBe(true);
    for (const bad of [
      { seconds: TELEMETRY_SECONDS_MAX + 1 },
      { seconds: -1 },
      { seconds: 1.5 },
      { viewId: 'not-a-uuid' },
      { sessionId: 'short' },
      { route: '/levers?x=1' },
      { route: 'Levers' },
      { route: 'x'.repeat(41) },
      { tenant: 'a b' },
      { startedAt: 'yesterday' },
      { email: 'pat@example.com' },
    ]) {
      expect(TelemetryViewReport.safeParse({ ...ok, ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('?days is a whole number of 1 to 90, optional', () => {
    expect(TelemetryQuery.parse({})).toEqual({});
    expect(TelemetryQuery.parse({ days: '7' })).toEqual({ days: 7 });
    for (const days of ['0', String(TELEMETRY_DAYS_MAX + 1), '1.5', 'x']) {
      expect(TelemetryQuery.safeParse({ days }).success, days).toBe(false);
    }
  });
});
