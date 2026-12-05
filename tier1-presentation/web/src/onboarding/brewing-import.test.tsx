// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import axe from 'axe-core';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  apiRoutes,
  type MembershipRole,
  type TenantBundleImportRequest,
  type TenantBundleImportResult,
  type TenantStatusResponse,
} from '@glidepath/api-contract';
import {
  coreRouteFixtures,
  createMockSession,
  onboardingRouteFixtures as ofx,
  presetSnapshot,
  specFixtures,
  tenancyRouteFixtures,
} from '@glidepath/api-contract/testing';
import { createSessionClient } from '../session';
import { createAppRouter, type AppServices } from '../app/router';
import { createDataClient, createServerState } from '../data';

/**
 * TEN-05: "Import a bundle instead" on the brewing screen. An owner opens the shared import widget there; a real
 * import marks the tenant ready, the poll sees it and the Cockpit opens. Other roles do not get the entry.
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

const brewing = ofx.tenantStatus.response as TenantStatusResponse;
const nbRow = { ...ofx.onboardingCreate.response.tenant };
const presets = specFixtures.scenarios.scenarios;
const BUNDLE = tenancyRouteFixtures.tenantBundleExport.response;
const DRY = tenancyRouteFixtures.tenantBundleImport.response as TenantBundleImportResult;
const APPLIED: TenantBundleImportResult = { ...DRY, dryRun: false, changesetId: 'cs-imp-1' as never };

const createSession: AppServices['createSession'] = (tenant, scenario) =>
  createSessionClient({
    tenant,
    scenario,
    origin: 'ws://localhost:8080',
    connect: createMockSession({ snapshots: presets.map((p) => presetSnapshot(p.key)) }).connect,
    requestFrame: () => undefined,
    random: () => 0,
  });

const problem = (status: number, detail: string) =>
  HttpResponse.json(
    { type: 'about:blank', title: 'Problem', status, detail },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

function serve(role: MembershipRole, state: { ready: boolean; imports: TenantBundleImportRequest[] }) {
  server.use(http.all(`${BASE}/*`, () => problem(404, 'Not in this test.')));
  server.use(
    http.get(url(apiRoutes.me.path), () => HttpResponse.json(fx.me.response)),
    http.get(url(apiRoutes.tenants.path), () =>
      HttpResponse.json({ tenants: [{ ...nbRow, role, lifecycle: state.ready ? 'ready' : 'brewing' }] }),
    ),
    http.get(url(apiRoutes.tenantStatus.path), () =>
      HttpResponse.json(
        state.ready
          ? { ...brewing, status: 'ready', steps: brewing.steps.map((s) => ({ ...s, state: 'done' })) }
          : brewing,
      ),
    ),
    http.get(url(apiRoutes.scenarios.path), () =>
      HttpResponse.json({ scenarios: presets, defaultScenarioId: presets[1]!.id }),
    ),
    http.post(url(apiRoutes.tenantBundleImport.path), async ({ request }) => {
      const body = (await request.json()) as TenantBundleImportRequest;
      state.imports.push(body);
      // a real import into a brewing tenant marks it ready (TEN-03)
      if (!body.dryRun) state.ready = true;
      return HttpResponse.json(body.dryRun ? DRY : APPLIED);
    }),
  );
}

function mount() {
  const router = createAppRouter(createMemoryHistory({ initialEntries: ['/nb/brewing'] }), {
    client: createDataClient({ baseUrl: BASE }),
    serverState: createServerState(),
    createSession,
    signIn: { requestLink: async () => undefined },
    timing: { detectDelayMs: 5, brewPollMs: 15 },
  });
  render(<RouterProvider router={router} />);
  return router;
}

describe('TEN-05 brewing screen: import a bundle instead', () => {
  it('an owner opens the import, dry-runs and confirms; the poll sees ready and the Cockpit opens', async () => {
    const state = { ready: false, imports: [] as TenantBundleImportRequest[] };
    serve('owner', state);
    const router = mount();
    const open = await screen.findByRole('button', { name: 'Import a bundle instead' });
    // the steps are on screen until the import is opened
    expect(screen.getByText('Company profile')).toBeTruthy();
    fireEvent.click(open);
    expect(screen.queryByText('Company profile')).toBeNull();
    expect(screen.getByRole('button', { name: 'Back to the steps' })).toBeTruthy();

    const group = screen.getByRole('group', { name: 'Import a bundle' });
    fireEvent.change(within(group).getByLabelText('Bundle file'), {
      target: { files: [new File([JSON.stringify(BUNDLE)], 'nb.json', { type: 'application/json' })] },
    });
    const table = await within(group).findByRole('table', { name: 'Rows by kind' });
    expect(table.querySelector('tr[data-kind="scenarios"] td[data-col="added"]')!.textContent).toBe(
      String(DRY.added.scenarios),
    );
    expect(within(group).getByText(DRY.warnings[0]!)).toBeTruthy();
    const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(
      result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
    ).toEqual([]);

    expect(state.imports.map((i) => i.dryRun)).toEqual([true]);
    fireEvent.click(within(group).getByRole('button', { name: 'Confirm import' }));
    await waitFor(() => expect(state.imports.map((i) => i.dryRun)).toEqual([true, undefined]));
    await waitFor(
      () => expect(router.state.location.pathname).toBe(`/nb/${presets[1]!.id}/cockpit`),
      { timeout: 3000 },
    );
  }, 15_000);

  it('Back to the steps returns to the step list', async () => {
    serve('owner', { ready: false, imports: [] });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Import a bundle instead' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to the steps' }));
    expect(screen.getByText('Company profile')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Import a bundle' })).toBeNull();
  });

  it('a refused import shows tier 2’s text on the brewing screen and the tenant keeps brewing', async () => {
    const state = { ready: false, imports: [] as TenantBundleImportRequest[] };
    serve('owner', state);
    server.use(
      http.post(url(apiRoutes.tenantBundleImport.path), () =>
        problem(422, 'The bundle digest does not match its content.'),
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Import a bundle instead' }));
    const group = screen.getByRole('group', { name: 'Import a bundle' });
    fireEvent.change(within(group).getByLabelText('Bundle file'), {
      target: { files: [new File([JSON.stringify(BUNDLE)], 'nb.json')] },
    });
    expect((await within(group).findByRole('alert')).textContent).toBe(
      'The bundle digest does not match its content.',
    );
    expect(state.ready).toBe(false);
  });

  it.each(['editor', 'viewer'] as const)('%s has no import entry', async (role) => {
    serve(role, { ready: false, imports: [] });
    mount();
    expect(await screen.findByText('Company profile')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('Elapsed', { exact: false })).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Import a bundle instead' })).toBeNull();
  });
});
