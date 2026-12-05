// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { apiRoutes } from '@glidepath/api-contract';
import { coreRouteFixtures, createMockSession, presetSnapshot, specFixtures } from '@glidepath/api-contract/testing';
import { createDataClient, createServerState } from '../data';
import { createSessionClient } from '../session';
import { createAppRouter } from './router';

/**
 * A URL naming a tenant the viewer is not a member of (or that does not exist): a plain not-found screen with their
 * own tenants and the setup wizard, and no session socket, so no endless reconnect on the refused handshake.
 */

const BASE = 'http://tier2.test';
const row = coreRouteFixtures.tenants.response.tenants[0]!;
const mine = [
  { ...row, slug: 'ua', name: 'Example United' },
  { ...row, slug: 'zz', name: 'Example Zed' },
];

const server = setupServer();
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'bypass' });
  window.scrollTo = () => undefined;
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => server.close());

const notFound = () =>
  HttpResponse.json(
    { type: 'about:blank', title: 'Not found', status: 404, detail: 'No such tenant, or you are not a member of it.' },
    { status: 404, headers: { 'content-type': 'application/problem+json' } },
  );

async function mount(path: string) {
  server.use(
    http.get(`${BASE}${apiRoutes.tenants.path}`, () => HttpResponse.json({ tenants: mine })),
    http.get(`${BASE}${apiRoutes.scenarios.path}`, ({ params }) =>
      params['tenant'] === 'ua'
        ? HttpResponse.json({ scenarios: [{ ...coreRouteFixtures.scenarios.response.scenarios[0]!, id: 's-ua' }], defaultScenarioId: 's-ua' })
        : notFound(),
    ),
  );
  const sessions: { tenant: string; closed: boolean }[] = [];
  const presets = specFixtures.scenarios.scenarios;
  const mock = createMockSession({ snapshots: presets.map((p) => presetSnapshot(p.key)) });
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }), {
    client: createDataClient({ baseUrl: BASE }),
    serverState: createServerState(),
    createSession: (tenant, scenario) => {
      const s = { tenant, closed: false };
      sessions.push(s);
      const client = createSessionClient({
        tenant,
        scenario,
        origin: 'ws://localhost:8080',
        connect: mock.connect,
        requestFrame: (cb) => void setTimeout(cb, 0),
        random: () => 0,
      });
      const close = client.close;
      return { ...client, close: () => ((s.closed = true), close()) };
    },
  });
  render(<RouterProvider router={router} />);
  const until = async (check: () => void) => {
    for (let i = 0; ; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 5));
      });
      try {
        check();
        return;
      } catch (e) {
        if (i > 100) throw e;
      }
    }
  };
  return { router, sessions, until };
}

describe('a tenant that is not the viewer\'s', () => {
  it('a module URL shows the not-found screen with the viewer\'s tenants and the wizard, and keeps no session open', async () => {
    const t = await mount('/xx/s-1/cockpit');
    await t.until(() => expect(screen.getByRole('heading', { name: 'No such company' })).toBeTruthy());
    const list = screen.getByRole('list', { name: 'Your companies' });
    expect(within(list).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Example United', '/ua'],
      ['Example Zed', '/zz'],
    ]);
    expect(screen.getByRole('link', { name: 'Set up a company' }).getAttribute('href')).toBe('/start');
    // Any socket opened before tier 2's list answered is closed: nothing is left to reconnect.
    expect(t.sessions.every((s) => s.closed)).toBe(true);
    expect(document.querySelector('.gp-app')).toBeNull();
  });

  it('a tenant of the viewer\'s keeps its session and shows no not-found screen', async () => {
    const t = await mount('/ua/s-ua/cockpit');
    await t.until(() => expect(t.sessions.length).toBe(1));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.queryByRole('heading', { name: 'No such company' })).toBeNull();
    expect(t.sessions[0]).toEqual({ tenant: 'ua', closed: false });
  });

  it('/:tenant opens the tenant\'s default scenario on its Cockpit; an unknown one shows the not-found screen', async () => {
    const a = await mount('/ua');
    await a.until(() => expect(a.router.state.location.pathname).toBe('/ua/s-ua/cockpit'));
    cleanup();
    const b = await mount('/xx');
    await b.until(() => expect(screen.getByRole('heading', { name: 'No such company' })).toBeTruthy());
    expect(b.router.state.location.pathname).toBe('/xx');
    expect(b.sessions).toEqual([]);
  });
});
