// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { apiRoutes } from '@glidepath/api-contract';
import { coreRouteFixtures, telemetryRouteFixtures } from '@glidepath/api-contract/testing';
import { createAppRouter } from '../app/router';
import { createDataClient, createServerState } from '../data';
import { duration } from './copy';

/** The usage page (UAT telemetry) through the real router with msw answering as tier 2 would. */

const BASE = 'http://tier2.test';
const fx = coreRouteFixtures;
const url = (path: string) => `${BASE}${path}`;
const report = telemetryRouteFixtures.adminTelemetry.response;
const refused = () =>
  HttpResponse.json({ type: 'about:blank', title: 'Forbidden', status: 403, detail: 'no' }, { status: 403, headers: { 'content-type': 'application/problem+json' } });

const server = setupServer();
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  window.scrollTo = () => undefined;
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  sessionStorage.clear();
  localStorage.clear();
});
afterAll(() => server.close());

function mount(path: string) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }), {
    client: createDataClient({ baseUrl: BASE }),
    serverState: createServerState(),
    createSession: () => {
      throw new Error('no tenant session in these tests');
    },
    signIn: { requestLink: async () => undefined },
  });
  render(<RouterProvider router={router} />);
  return router;
}

describe('/admin/usage', () => {
  it('shows who is on a page now, the people, the pages and the click paths; the period is asked of tier 2', async () => {
    const asked: (string | null)[] = [];
    server.use(
      http.get(url(apiRoutes.me.path), () => HttpResponse.json({ ...fx.me.response, admin: true })),
      http.get(url(apiRoutes.adminTelemetry.path), ({ request }) => {
        asked.push(new URL(request.url).searchParams.get('days'));
        return HttpResponse.json(report);
      }),
    );
    mount('/admin/usage');
    const now = await screen.findByText(/On a page now · 1/);
    expect(now).toBeTruthy();
    expect(document.querySelector('[data-now="owner@example.com"]')!.textContent).toMatch(/Pat Owner.*levers.*zz/);

    const users = await screen.findByRole('table');
    expect(users.querySelector('[data-user="owner@example.com"]')!.textContent).toMatch(/Pat Owner.*owner@example\.com.*2026-12-04 10:04.*1.*2.*2m 42s/);

    fireEvent.click(screen.getByRole('tab', { name: 'Pages' }));
    const pages = await screen.findByRole('table');
    expect([...pages.querySelectorAll<HTMLElement>('tbody tr')].map((r) => r.dataset['page'])).toEqual(['cockpit', 'levers']);

    fireEvent.click(screen.getByRole('tab', { name: 'Click paths' }));
    const steps = [...document.querySelectorAll<HTMLElement>('[data-step]')].map((s) => s.dataset['step']);
    expect(steps).toEqual(['cockpit', 'levers']);

    fireEvent.change(document.querySelector('[data-days]')!, { target: { value: '7' } });
    await waitFor(() => expect(asked).toContain('7'));
    expect(asked[0]).toBe('14');
  });

  it('an empty period says so; a non-administrator sees the refusal', async () => {
    server.use(
      http.get(url(apiRoutes.me.path), () => HttpResponse.json({ ...fx.me.response, admin: true })),
      http.get(url(apiRoutes.adminTelemetry.path), () => HttpResponse.json({ ...report, users: [], pages: [], paths: [], now: [] })),
    );
    mount('/admin/usage');
    expect(await screen.findByText('No page views in this period yet.')).toBeTruthy();
    expect(screen.getByText('Nobody has been active in the last couple of minutes.')).toBeTruthy();
    cleanup();

    server.use(http.get(url(apiRoutes.adminTelemetry.path), refused));
    mount('/admin/usage');
    expect((await screen.findByRole('alert')).textContent).toBe('Only a platform administrator can see this.');
  });

  it('the landing links an administrator to the usage page, nobody else', async () => {
    server.use(
      http.get(url(apiRoutes.me.path), () => HttpResponse.json({ ...fx.me.response, admin: true })),
      http.get(url(apiRoutes.tenants.path), () => HttpResponse.json(fx.tenants.response)),
    );
    mount('/');
    const link = await screen.findByRole('link', { name: 'Usage' });
    expect(link.getAttribute('href')).toBe('/admin/usage');
    expect(within(document.body).getByRole('link', { name: 'Access' }).getAttribute('href')).toBe('/admin/access');
    cleanup();
    server.use(http.get(url(apiRoutes.me.path), () => HttpResponse.json(fx.me.response)));
    mount('/');
    await screen.findByRole('region', { name: 'Pick an existing company' });
    expect(screen.queryByRole('link', { name: 'Usage' })).toBeNull();
  });
});

describe('duration', () => {
  it('seconds, minutes, hours', () => {
    expect([0, 42, 95, 3600, 3725].map(duration)).toEqual(['0s', '42s', '1m 35s', '1h 0m', '1h 2m']);
  });
});
