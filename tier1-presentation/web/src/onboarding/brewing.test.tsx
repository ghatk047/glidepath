// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import axe from 'axe-core';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { apiRoutes, type TenantStatusResponse } from '@glidepath/api-contract';
import {
  coreRouteFixtures,
  createMockSession,
  onboardingRouteFixtures as ofx,
  presetSnapshot,
  specFixtures,
} from '@glidepath/api-contract/testing';
import { createSessionClient } from '../session';
import { createAppRouter, type AppServices } from '../app/router';
import { createDataClient, createServerState } from '../data';
import { elapsedLabel, etaLabel } from './Brewing';
import { INVITE_KEY } from './storage';

/**
 * ONB-07 brewing screen, the 409 tenantBrewing redirect and the invite page, through the real router
 * with msw answering as tier 2 (the contract's onboarding fixtures; tenant `nb` is fictional).
 */

const BASE = 'http://tier2.test';
const fx = coreRouteFixtures;
const url = (path: string) => `${BASE}${path}`;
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

const problem = (status: number, detail: string, type = 'about:blank') =>
  HttpResponse.json(
    { type, title: 'Problem', status, detail },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

const brewing = ofx.tenantStatus.response as TenantStatusResponse;
const nbRow = { ...ofx.onboardingCreate.response.tenant };
const presets = specFixtures.scenarios.scenarios;
const signIn = { requestLink: vi.fn<(email: string) => Promise<void>>(async () => undefined) };

/** The mock WS session (as the app tree test): tenant screens mount, nothing else is needed. */
const createSession: AppServices['createSession'] = (tenant, scenario) =>
  createSessionClient({
    tenant,
    scenario,
    origin: 'ws://localhost:8080',
    connect: createMockSession({ snapshots: presets.map((p) => presetSnapshot(p.key)) }).connect,
    requestFrame: () => undefined,
    random: () => 0,
  });

/** Tenant screens fetch much more than these tests look at: anything else is a quiet 404. */
const rest = () => http.all(`${BASE}/*`, () => problem(404, 'Not in this test.'));

function mount(path: string, services: Partial<AppServices> = {}) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }), {
    client: createDataClient({ baseUrl: BASE }),
    serverState: createServerState(),
    createSession,
    signIn,
    timing: { detectDelayMs: 5, brewPollMs: 15 },
    ...services,
  });
  render(<RouterProvider router={router} />);
  return router;
}

describe('ONB-07 routes', () => {
  it('/:tenant/brewing is its own route (a static segment outranks /:tenant/:scenario)', async () => {
    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/nb/brewing'] }));
    await router.load();
    expect(router.state.matches.at(-1)!.routeId).toBe('/$tenant/brewing');
    expect(router.state.location.pathname).toBe('/nb/brewing');
  });

  it('/invite keeps its token through the strict search of the root', async () => {
    const router = createAppRouter(
      createMemoryHistory({ initialEntries: ['/invite?token=tok_0123456789abcdef0123'] }),
    );
    await router.load();
    expect(router.state.matches.at(-1)!.routeId).toBe('/invite');
    expect(router.state.location.search).toMatchObject({ token: 'tok_0123456789abcdef0123' });
  });

  it('elapsed time is m:ss from the start tier 2 recorded', () => {
    expect(elapsedLabel('2026-12-04T10:00:00.000Z', Date.parse('2026-12-04T10:04:07.000Z'))).toBe(
      '4:07',
    );
    expect(elapsedLabel(null, 0)).toBe('0:00');
  });

  it('time left is tier 2\'s estimate from the clock: whole minutes rounded up, then under a minute', () => {
    const at = '2026-12-04T10:12:00.000Z';
    const now = (iso: string) => Date.parse(iso);
    expect(etaLabel(at, now('2026-12-04T10:00:30.000Z'))).toBe('About 12 min left');
    expect(etaLabel(at, now('2026-12-04T10:10:59.000Z'))).toBe('About 2 min left');
    expect(etaLabel(at, now('2026-12-04T10:11:00.000Z'))).toBe('About 1 min left');
    expect(etaLabel(at, now('2026-12-04T10:11:30.000Z'))).toBe('Under a minute left');
    expect(etaLabel(at, now('2026-12-04T10:20:00.000Z'))).toBe('Under a minute left');
    expect(etaLabel(null, 0)).toBeNull();
  });
});

describe('ONB-07 brewing screen', () => {
  it('shows each step as tier 2 names it, the elapsed time and the mail note; polls, then opens the Cockpit when ready', async () => {
    let polls = 0;
    server.use(rest());
    server.use(
      http.get(url(apiRoutes.me.path), () => HttpResponse.json(fx.me.response)),
      // tier 2's list follows the lifecycle: ready once the status says so
      http.get(url(apiRoutes.tenants.path), () =>
        HttpResponse.json({ tenants: [{ ...nbRow, lifecycle: polls < 3 ? 'brewing' : 'ready' }] }),
      ),
      http.get(url(apiRoutes.tenantStatus.path), () => {
        polls += 1;
        return HttpResponse.json(
          polls < 3
            ? brewing
            : {
                ...brewing,
                status: 'ready',
                steps: brewing.steps.map((s) => ({ ...s, state: 'done' })),
              },
        );
      }),
      http.get(url(apiRoutes.scenarios.path), () =>
        HttpResponse.json({ scenarios: presets, defaultScenarioId: presets[1]!.id }),
      ),
    );
    const router = mount('/nb/brewing');
    expect(await screen.findByText('Company profile')).toBeTruthy();
    expect(screen.getByText('Baseline lines').closest('li')!.getAttribute('data-state')).toBe(
      'running',
    );
    expect(screen.getByText('Org & workforce').closest('li')!.getAttribute('data-state')).toBe(
      'pending',
    );
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Brewing Northbank');
    expect(document.querySelector('[data-elapsed]')?.textContent).toMatch(/^Elapsed (\d+:)?\d+:\d\d$/);
    // UAT-5: the big timer; the fixture's estimate is in the past by now, so it counts up, running over
    const timer = document.querySelector<HTMLElement>('[data-timer]')!;
    expect(timer.getAttribute('role')).toBe('timer');
    expect(timer.dataset['timer']).toBe('over');
    expect(timer.querySelector('[data-timer-main]')!.textContent).toMatch(/^\+(\d+:)?\d+:\d\d$/);
    expect(timer.textContent).toContain('running over the estimate');
    // the fixture's estimate is in the past by now
    expect(document.querySelector('[data-eta]')?.textContent).toBe('Under a minute left');
    expect(document.querySelector('[data-mail-note]')?.textContent).toMatch(
      /e-mail you when it is ready/,
    );
    const result = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(
      result.violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => v.id),
    ).toEqual([]);
    await waitFor(
      () => expect(router.state.location.pathname).toBe(`/nb/${presets[1]!.id}/cockpit`),
      { timeout: 3000 },
    );
    expect(polls).toBeGreaterThanOrEqual(3);
  }, 15_000);

  it('failed: the step and tier 2’s reason, and Retry for an owner restarts the brew', async () => {
    const failed: TenantStatusResponse = {
      ...brewing,
      status: 'failed',
      steps: brewing.steps.map((s) => (s.key === 'baseline' ? { ...s, state: 'failed' } : s)),
      error: { step: 'baseline', message: 'The model answered nothing usable.' },
      jobId: null,
    };
    let retried = 0;
    server.use(
      http.get(url(apiRoutes.tenants.path), () =>
        HttpResponse.json({ tenants: [{ ...nbRow, lifecycle: 'failed' }] }),
      ),
      http.get(url(apiRoutes.tenantStatus.path), () =>
        HttpResponse.json(retried ? ofx.tenantStatusRetry.response : failed),
      ),
      http.post(url(apiRoutes.tenantStatusRetry.path), () => {
        retried += 1;
        return HttpResponse.json(ofx.tenantStatusRetry.response);
      }),
    );
    mount('/nb/brewing');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/At Baseline lines/);
    expect(alert.textContent).toMatch(/answered nothing usable/);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(retried).toBe(1));
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Brewing Northbank'),
    );
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('failed, not an owner: no Retry, says an owner can retry', async () => {
    server.use(
      http.get(url(apiRoutes.tenants.path), () =>
        HttpResponse.json({ tenants: [{ ...nbRow, role: 'editor', lifecycle: 'failed' }] }),
      ),
      http.get(url(apiRoutes.tenantStatus.path), () =>
        HttpResponse.json({
          ...brewing,
          status: 'failed',
          error: { step: null, message: 'The job queue did not take the setup.' },
        }),
      ),
    );
    mount('/nb/brewing');
    expect((await screen.findByRole('alert')).textContent).toMatch(/job queue did not take/);
    expect(screen.getByText('An owner can retry this setup.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('a tenant route that answers 409 tenantBrewing sends the screen to the brewing route', async () => {
    server.use(rest());
    server.use(
      http.get(url(apiRoutes.me.path), () => HttpResponse.json(fx.me.response)),
      // the list predates the brew (no lifecycle): only the 409 tells
      http.get(url(apiRoutes.tenants.path), () =>
        HttpResponse.json({ tenants: [{ ...nbRow, lifecycle: undefined }] }),
      ),
      http.get(url(apiRoutes.scenarios.path), () =>
        problem(409, 'Still brewing.', '/problems/tenant-brewing'),
      ),
      http.get(url(apiRoutes.tenantStatus.path), () => HttpResponse.json(brewing)),
    );
    const router = mount(`/nb/${presets[0]!.id}/cockpit`);
    await waitFor(() => expect(router.state.location.pathname).toBe('/nb/brewing'), {
      timeout: 3000,
    });
  });

  it('the tenant switcher shows a brewing badge for another tenant and opens the landing, whose card follows the brew (UAT-08)', async () => {
    const zz = { ...fx.tenants.response.tenants[0]!, slug: 'zz' };
    server.use(rest());
    server.use(
      http.get(url(apiRoutes.me.path), () => HttpResponse.json(fx.me.response)),
      http.get(url(apiRoutes.tenants.path), () => HttpResponse.json({ tenants: [zz, nbRow] })),
      http.get(url(apiRoutes.scenarios.path), () =>
        HttpResponse.json({ scenarios: presets, defaultScenarioId: null }),
      ),
    );
    const router = mount(`/zz/${presets[0]!.id}/cockpit`);
    const btn = await screen.findByRole(
      'button',
      { name: /1 brewing, switch airline/ },
      { timeout: 3000 },
    );
    expect(btn.getAttribute('data-badge')).toBe('brewing');
    // the monogram is the company switcher: the landing at `/` (no in-tenant Airlines screen any more)
    fireEvent.click(btn);
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    const card = await waitFor(() => {
      const a = document.querySelector('[data-company="nb"]');
      expect(a).not.toBeNull();
      return a!;
    }, { timeout: 3000 });
    expect(card.getAttribute('data-lifecycle')).toBe('brewing');
    expect(card.getAttribute('href')).toBe('/nb');
  });

  it('an old /:tenant/:scenario/airlines link opens the same scenario on the Cockpit (UAT-08)', async () => {
    const zz = { ...fx.tenants.response.tenants[0]!, slug: 'zz' };
    server.use(rest());
    server.use(
      http.get(url(apiRoutes.me.path), () => HttpResponse.json(fx.me.response)),
      http.get(url(apiRoutes.tenants.path), () => HttpResponse.json({ tenants: [zz, nbRow] })),
      http.get(url(apiRoutes.scenarios.path), () =>
        HttpResponse.json({ scenarios: presets, defaultScenarioId: null }),
      ),
    );
    const router = mount(`/zz/${presets[0]!.id}/airlines`);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/zz/${presets[0]!.id}/cockpit`), { timeout: 3000 });
  });
});

describe('invite page (/invite?token=)', () => {
  const token = ofx.inviteAccept.body.token;

  it('signed in: accepts the invite and opens the tenant’s Cockpit', async () => {
    let accepted: unknown = null;
    server.use(rest());
    server.use(
      http.get(url(apiRoutes.me.path), () => HttpResponse.json(fx.me.response)),
      http.post(url(apiRoutes.inviteAccept.path), async ({ request }) => {
        accepted = await request.json();
        return HttpResponse.json(ofx.inviteAccept.response);
      }),
      http.get(url(apiRoutes.tenants.path), () =>
        HttpResponse.json({ tenants: [{ ...fx.tenants.response.tenants[0]!, slug: 'zz' }] }),
      ),
      http.get(url(apiRoutes.scenarios.path), () =>
        HttpResponse.json({ scenarios: presets, defaultScenarioId: presets[0]!.id }),
      ),
    );
    const router = mount(`/invite?token=${token}`);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/zz/${presets[0]!.id}/cockpit`),
    );
    expect(accepted).toEqual({ token });
  });

  it('signed in, the tenant is still brewing: opens its brewing screen', async () => {
    server.use(
      http.get(url(apiRoutes.me.path), () => HttpResponse.json(fx.me.response)),
      http.post(url(apiRoutes.inviteAccept.path), () =>
        HttpResponse.json({
          ...ofx.inviteAccept.response,
          membership: {
            ...ofx.inviteAccept.response.membership,
            tenantSlug: 'nb',
            tenantName: 'Northbank',
          },
        }),
      ),
      http.get(url(apiRoutes.tenants.path), () => HttpResponse.json({ tenants: [nbRow] })),
      http.get(url(apiRoutes.tenantStatus.path), () => HttpResponse.json(brewing)),
    );
    const router = mount(`/invite?token=${token}`);
    await waitFor(() => expect(router.state.location.pathname).toBe('/nb/brewing'));
  });

  it.each([
    [403, /for another e-mail address/],
    [404, /does not exist/],
    [409, /already used/],
    [410, /expired/],
  ] as const)('a %i refusal gets its friendly line', async (status, line) => {
    server.use(
      http.get(url(apiRoutes.me.path), () => HttpResponse.json(fx.me.response)),
      http.post(url(apiRoutes.inviteAccept.path), () => problem(status, 'Refused.')),
    );
    mount(`/invite?token=${token}`);
    expect((await screen.findByRole('alert')).textContent).toMatch(line);
    expect(screen.getByRole('link', { name: 'Go to Glidepath' })).toBeTruthy();
  });

  it('signed out: asks for a sign-in, keeps the token, and accepts once signed in', async () => {
    let signedIn = false;
    server.use(rest());
    server.use(
      http.get(url(apiRoutes.me.path), () =>
        signedIn ? HttpResponse.json(fx.me.response) : problem(401, 'Sign in first.'),
      ),
      http.post(url(apiRoutes.inviteAccept.path), () =>
        HttpResponse.json(ofx.inviteAccept.response),
      ),
      http.get(url(apiRoutes.tenants.path), () =>
        HttpResponse.json({ tenants: [{ ...fx.tenants.response.tenants[0]!, slug: 'zz' }] }),
      ),
      http.get(url(apiRoutes.scenarios.path), () =>
        HttpResponse.json({ scenarios: presets, defaultScenarioId: presets[0]!.id }),
      ),
    );
    const router = mount(`/invite?token=${token}`);
    const field = await screen.findByLabelText('Work e-mail');
    expect(screen.getByText(/address the invite was sent to/)).toBeTruthy();
    fireEvent.change(field, { target: { value: 'analyst@example.com' } });
    fireEvent.submit(field.closest('form')!);
    expect(await screen.findByText('Check your mail')).toBeTruthy();
    expect(localStorage.getItem(INVITE_KEY)).toBe(token);
    // the link signed this browser in (another tab); back here, focus re-checks and accepts
    signedIn = true;
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/zz/${presets[0]!.id}/cockpit`),
    );
    expect(localStorage.getItem(INVITE_KEY)).toBeNull();
  });

  it('the sign-in link lands on /: a pending invite token resumes the invite page', async () => {
    localStorage.setItem(INVITE_KEY, token);
    server.use(
      http.get(url(apiRoutes.me.path), () => HttpResponse.json(fx.me.response)),
      http.post(url(apiRoutes.inviteAccept.path), () => problem(410, 'Gone.')),
    );
    const router = mount('/');
    await waitFor(() => expect(router.state.location.pathname).toBe('/invite'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/expired/);
  });
});
