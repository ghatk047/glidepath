// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { apiRoutes, type AdminUser } from '@glidepath/api-contract';
import { coreRouteFixtures, peopleRouteFixtures } from '@glidepath/api-contract/testing';
import { sortByLastSeen } from '../admin/People';
import { createAppRouter } from '../app/router';
import { createDataClient, createServerState } from '../data';
import { holdInviteToken } from '../onboarding/storage';

/**
 * NXT-05 through the real router with msw answering as tier 2 would: a signed-in viewer who has not registered is sent
 * to `/register` (from the landing, and before an invite or wizard draft resumes), gives a name, and comes back; the
 * Feedback button on the landing; the People tab of the administrators' page.
 */

const BASE = 'http://tier2.test';
const fx = coreRouteFixtures;
const url = (path: string) => `${BASE}${path}`;
const FORM = 'https://forms.example.org/r/abc';
const NEW_EMAIL = 'new.visitor@example.test';
const unregistered = { ...fx.me.response, user: { ...fx.me.response.user, email: NEW_EMAIL, name: NEW_EMAIL }, registered: false };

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

/** `/api/me` answers `unregistered` until a name is PUT, then the registered answer; records the bodies. */
function serveRegistration(extra: Record<string, unknown> = {}) {
  const puts: unknown[] = [];
  let me: Record<string, unknown> = { ...unregistered, ...extra };
  server.use(
    http.get(url(apiRoutes.me.path), () => HttpResponse.json(me)),
    http.get(url(apiRoutes.tenants.path), () => HttpResponse.json(fx.tenants.response)),
    http.put(url(apiRoutes.meProfile.path), async ({ request }) => {
      const body = (await request.json()) as { name: string };
      puts.push(body);
      me = { ...fx.me.response, user: { ...unregistered.user, name: body.name.trim() }, ...extra };
      return HttpResponse.json(me);
    }),
  );
  return puts;
}

describe('/register (NXT-05)', () => {
  it('the landing sends an unregistered viewer to /register: welcome, address read-only, one name field, no password; Continue registers and returns to the landing', async () => {
    const puts = serveRegistration();
    const router = mount('/');
    expect(await screen.findByRole('heading', { level: 1, name: 'Welcome to Glidepath' })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/register');
    expect(document.querySelector('[data-register-email]')!.textContent).toBe(NEW_EMAIL);
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    const name = screen.getByRole('textbox', { name: 'Your name' }) as HTMLInputElement;
    expect(name.value).toBe('');
    expect(screen.getByText(/No password needed/)).toBeTruthy();
    const go = screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.change(name, { target: { value: '   ' } });
    expect(go.disabled).toBe(true);
    expect(name.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(name, { target: { value: '  Ada Lovelace ' } });
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    await screen.findByRole('region', { name: 'Pick an existing company' });
    expect(router.state.location.pathname).toBe('/');
    expect(puts).toEqual([{ name: 'Ada Lovelace' }]);
  });

  it('a pending invite waits for registration: / goes to /register first, then on to /invite', async () => {
    serveRegistration();
    server.use(http.post(url(apiRoutes.inviteAccept.path), () => new Promise<Response>(() => undefined)));
    holdInviteToken('tok-123', false);
    const router = mount('/');
    await screen.findByRole('heading', { level: 1, name: 'Welcome to Glidepath' });
    expect(router.state.location.pathname).toBe('/register');
    fireEvent.change(screen.getByRole('textbox', { name: 'Your name' }), { target: { value: 'Ada' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/invite'));
    expect(router.state.location.search).toEqual({ token: 'tok-123' });
  });

  it('a registered viewer stays on the landing; a tier 2 refusal shows its detail; signed out, the page says to sign in', async () => {
    server.use(
      http.get(url(apiRoutes.me.path), () => HttpResponse.json(fx.me.response)),
      http.get(url(apiRoutes.tenants.path), () => HttpResponse.json(fx.tenants.response)),
    );
    const router = mount('/');
    await screen.findByRole('region', { name: 'Pick an existing company' });
    expect(router.state.location.pathname).toBe('/');
    cleanup();

    serveRegistration();
    server.use(
      http.put(url(apiRoutes.meProfile.path), () =>
        HttpResponse.json(
          { type: 'about:blank', title: 'Validation failed', status: 422, detail: 'name: One line only' },
          { status: 422, headers: { 'content-type': 'application/problem+json' } },
        ),
      ),
    );
    mount('/register');
    fireEvent.change(await screen.findByRole('textbox', { name: 'Your name' }), { target: { value: 'Ada' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect((await screen.findByRole('alert')).textContent).toBe('name: One line only');
    cleanup();

    server.use(
      http.get(url(apiRoutes.me.path), () =>
        HttpResponse.json(
          { type: 'about:blank', title: 'Unauthorized', status: 401, detail: 'Sign in first.' },
          { status: 401, headers: { 'content-type': 'application/problem+json' } },
        ),
      ),
    );
    mount('/register');
    expect((await screen.findByRole('alert')).textContent).toMatch(/Sign in first/);
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('Feedback on the landing (NXT-05)', () => {
  it('hidden without a form; with one, a link that opens it in a new tab with name, email, the no-tenant label and the page', async () => {
    server.use(
      http.get(url(apiRoutes.me.path), () => HttpResponse.json(fx.me.response)),
      http.get(url(apiRoutes.tenants.path), () => HttpResponse.json(fx.tenants.response)),
    );
    mount('/');
    await screen.findByRole('region', { name: 'Pick an existing company' });
    expect(screen.queryByRole('link', { name: /feedback/i })).toBeNull();
    cleanup();

    server.use(
      http.get(url(apiRoutes.me.path), () =>
        HttpResponse.json({ ...fx.me.response, feedbackUrl: FORM, feedbackTenantLabels: { '-': 'Landing page / tenant picker' } }),
      ),
    );
    mount('/');
    const link = (await screen.findByRole('link', { name: 'Feedback' })) as HTMLAnchorElement;
    expect(link.target).toBe('_blank');
    expect(link.rel).toBe('noopener noreferrer');
    const href = new URL(link.href);
    expect(`${href.origin}${href.pathname}`).toBe(FORM);
    expect(Object.fromEntries(href.searchParams)).toEqual({
      name: fx.me.response.user.name,
      email: fx.me.response.user.email,
      tenant: 'Landing page / tenant picker',
      page: `${window.location.origin}/`,
    });
  });
});

describe('People tab of /admin/access (NXT-05)', () => {
  it('lists everyone from GET /api/admin/users, newest visit first, flips the order on the Last seen header; 403 shows the refusal', async () => {
    const users = peopleRouteFixtures.adminUsersList.response.users as AdminUser[];
    server.use(
      http.get(url(apiRoutes.me.path), () => HttpResponse.json({ ...fx.me.response, admin: true })),
      http.get(url(apiRoutes.tenants.path), () => HttpResponse.json(fx.tenants.response)),
      http.get(url(apiRoutes.adminDomainAccessList.path), () => HttpResponse.json({ rules: [] })),
      http.get(url(apiRoutes.adminUsersList.path), () => HttpResponse.json({ users: [...users].reverse() })),
    );
    mount('/admin/access');
    fireEvent.click(await screen.findByRole('tab', { name: 'People' }));
    const table = await screen.findByRole('table');
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(users.length + 1));
    const rows = () => [...table.querySelectorAll<HTMLElement>('tbody tr')].map((r) => r.dataset['person']);
    expect(rows()).toEqual(['owner@example.com', 'new.visitor@example.test']);
    const first = table.querySelector('tbody tr')!;
    expect(first.textContent).toMatch(/Pat Owner.*owner@example\.com.*2026-12-04 10:00.*2026-12-04 10:04.*1/);
    expect(table.querySelector('[data-person="new.visitor@example.test"]')!.textContent).toMatch(/Not yet—0$/);
    fireEvent.click(within(table).getByRole('button', { name: /Last seen/ }));
    // never seen stays last either way
    expect(rows()).toEqual(['owner@example.com', 'new.visitor@example.test']);
    expect(within(table).getByRole('columnheader', { name: /Last seen/ }).getAttribute('aria-sort')).toBe('ascending');
  });

  it('sortByLastSeen: newest or oldest first, never seen last, then by address', () => {
    const u = (email: string, lastSeenAt: string | null): AdminUser => ({
      email, name: email, registered: true, registeredAt: null, lastSeenAt, createdAt: null, companies: 0,
    });
    const list = [u('c@x.test', null), u('a@x.test', '2026-12-01T00:00:00.000Z'), u('b@x.test', '2026-12-03T00:00:00.000Z'), u('d@x.test', null)];
    expect(sortByLastSeen(list, 'desc').map((x) => x.email)).toEqual(['b@x.test', 'a@x.test', 'c@x.test', 'd@x.test']);
    expect(sortByLastSeen(list, 'asc').map((x) => x.email)).toEqual(['a@x.test', 'b@x.test', 'c@x.test', 'd@x.test']);
  });

  it('a non-administrator sees the refusal', async () => {
    server.use(
      http.get(url(apiRoutes.me.path), () => HttpResponse.json(fx.me.response)),
      http.get(url(apiRoutes.tenants.path), () => HttpResponse.json(fx.tenants.response)),
      http.get(url(apiRoutes.adminDomainAccessList.path), () =>
        HttpResponse.json({ type: 'about:blank', title: 'Forbidden', status: 403, detail: 'no' }, { status: 403, headers: { 'content-type': 'application/problem+json' } }),
      ),
      http.get(url(apiRoutes.adminUsersList.path), () =>
        HttpResponse.json({ type: 'about:blank', title: 'Forbidden', status: 403, detail: 'no' }, { status: 403, headers: { 'content-type': 'application/problem+json' } }),
      ),
    );
    mount('/admin/access');
    fireEvent.click(await screen.findByRole('tab', { name: 'People' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Only a platform administrator can see this.');
  });
});
