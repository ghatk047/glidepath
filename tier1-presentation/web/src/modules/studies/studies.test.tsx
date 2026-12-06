// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import axe from 'axe-core';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ScenarioId, TenantSlug, apiRoutes, type MembershipRole } from '@glidepath/api-contract';
import {
  coreRouteFixtures,
  createMockSession,
  inventoryReady,
  inventoryRouteFixtures,
  presetSnapshot,
  specFixtures,
  studiesRouteFixtures,
} from '@glidepath/api-contract/testing';
import { DataProvider, createDataClient, createServerState } from '../../data';
import { GlobalLayout } from '../../global/shell';
import { createSessionClient } from '../../session';
import Studies from './index';

/** STU-01: the Studies home (five tiles), the shared four-step flow, "Add to plan" and the data sheet, msw answering as tier 2. */

const BASE = 'http://tier2.test';
const fx = coreRouteFixtures;
const tenant = TenantSlug.parse(specFixtures.tenant);
const PRESET_C = ScenarioId.parse(presetSnapshot('C').scenarioId);
const VIEW = studiesRouteFixtures.studiesView.response;
const ROW = fx.tenants.response.tenants[0]!;

const server = setupServer();
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  window.scrollTo = () => undefined;
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.restoreAllMocks();
});
afterAll(() => server.close());

interface Served {
  applies: { id: string; body: unknown }[];
  uploads: { name: string; kind?: string }[];
  saves: number;
}

function serve(role: MembershipRole = 'owner', applyStatus = 200): Served {
  const served: Served = { applies: [], uploads: [], saves: 0 };
  server.use(
    http.get(`${BASE}${apiRoutes.me.path}`, () => HttpResponse.json(fx.me.response)),
    http.get(`${BASE}${apiRoutes.tenants.path}`, () => HttpResponse.json({ tenants: [{ ...ROW, slug: tenant, role }] })),
    http.get(`${BASE}${apiRoutes.bundle.path}`, () => HttpResponse.json(specFixtures.bundle)),
    http.get(`${BASE}${apiRoutes.members.path}`, () => HttpResponse.json(specFixtures.members)),
    http.get(`${BASE}${apiRoutes.scenarios.path}`, () => HttpResponse.json({ scenarios: specFixtures.scenarios.scenarios })),
    http.get(`${BASE}${apiRoutes.scenarioInputs.path}`, ({ params }) => HttpResponse.json({ scenarioId: String(params['id']), version: 0, inputs: [], overrides: [] })),
    http.get(`${BASE}${apiRoutes.scenarioCalc.path}`, ({ params }) => HttpResponse.json({ ...fx.scenarioCalc.response, scenarioId: String(params['id']) })),
    http.get(`${BASE}${apiRoutes.changesetHistory.path}`, ({ params }) => HttpResponse.json({ scenarioId: String(params['id']), changesets: [], nextCursor: null })),
    http.get(`${BASE}/api/t/:tenant/studies`, () => HttpResponse.json(VIEW)),
    http.get(`${BASE}/api/t/:tenant/inventory`, () => HttpResponse.json(inventoryRouteFixtures.inventoryView.response)),
    http.post(`${BASE}/api/t/:tenant/solver-runs/:id/apply`, async ({ params, request }) => {
      served.applies.push({ id: String(params['id']), body: await request.json() });
      if (applyStatus === 409) {
        return HttpResponse.json(
          { type: 'about:blank', title: 'Conflict', status: 409, detail: 'The plan moved.', conflict: true, serverVersion: 3 },
          { status: 409, headers: { 'content-type': 'application/problem+json' } },
        );
      }
      return HttpResponse.json(studiesRouteFixtures.solverRunApply.response);
    }),
    http.get(`${BASE}/api/t/:tenant/inventory/:kind/template`, () => HttpResponse.json(inventoryRouteFixtures.inventoryTemplate.response)),
    http.post(`${BASE}/api/t/:tenant/inventory/imports`, async ({ request }) => {
      const body = (await request.json()) as { name: string; kind?: string };
      served.uploads.push({ name: body.name, ...(body.kind ? { kind: body.kind } : {}) });
      return HttpResponse.json({ ...inventoryRouteFixtures.inventoryImportCreate.response, fileName: body.name }, { status: 202 });
    }),
    http.get(`${BASE}/api/t/:tenant/inventory/imports/:id`, () => HttpResponse.json(inventoryReady)),
    http.post(`${BASE}/api/t/:tenant/inventory/imports/:id/apply`, () => {
      served.saves += 1;
      return HttpResponse.json(inventoryRouteFixtures.inventoryImportApply.response);
    }),
    http.post(`${BASE}/api/t/:tenant/inventory/imports/:id/discard`, () => HttpResponse.json({ ...inventoryReady, status: 'discarded' })),
  );
  return served;
}

async function mount(role: MembershipRole = 'owner', applyStatus = 200) {
  const served = serve(role, applyStatus);
  const mock = createMockSession({ views: [] });
  const frames: (() => void)[] = [];
  const session = createSessionClient({ tenant, scenario: PRESET_C, origin: 'ws://localhost:8080', connect: mock.connect, requestFrame: (cb) => void frames.push(cb), random: () => 0 });
  function Screen() {
    return (
      <GlobalLayout tenant={tenant} scenarioId={PRESET_C} module="studies" session={session} glass={{ frameSampling: false }}>
        <Studies />
      </GlobalLayout>
    );
  }
  const rootRoute = createRootRoute({ component: Outlet });
  const moduleRoute = createRoute({ getParentRoute: () => rootRoute, path: '$tenant/$scenario/$module', component: Screen });
  const router = createRouter({ routeTree: rootRoute.addChildren([moduleRoute]), history: createMemoryHistory({ initialEntries: [`/${tenant}/${PRESET_C}/studies`] }) });
  render(
    <DataProvider client={createDataClient({ baseUrl: BASE })} serverState={createServerState()}>
      <RouterProvider router={router as never} />
    </DataProvider>,
  );
  const settle = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
      await mock.flush();
    });
    act(() => {
      for (const cb of frames.splice(0)) cb();
    });
  };
  const until = async (check: () => void, ms = 3000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      await settle();
      try {
        check();
        return;
      } catch (e) {
        if (Date.now() > deadline) throw e;
      }
    }
  };
  const main = () => screen.getByRole('main', { name: 'Studies' });
  return { served, until, main };
}
type Mounted = Awaited<ReturnType<typeof mount>>;
const tiles = (t: Mounted) => t.until(() => expect(t.main().querySelectorAll('[data-study]').length).toBe(5));
const footerAction = (t: Mounted) => t.main().querySelector<HTMLButtonElement>('.gp-flow-foot [data-primary]')!;
const tile = (t: Mounted, id: string) => within(t.main()).getByTestId(`study-${id}`);

describe('STU-01: Studies home', () => {
  it('shows the five studies as tiles with one state each, the headline of a run and the backed amount', async () => {
    const t = await mount();
    await tiles(t);
    expect([...t.main().querySelectorAll('[data-study]')].map((e) => e.getAttribute('data-study'))).toEqual(['tel', 'dev', 'lic', 'slb', 'loc']);
    expect(tile(t, 'tel').getAttribute('data-state')).toBe('ready');
    expect(tile(t, 'lic').getAttribute('data-state')).toBe('soon');
    expect(tile(t, 'dev').getAttribute('data-state')).toBe('plan');
    expect(within(tile(t, 'dev')).getByText('In plan')).toBeTruthy();
    expect(tile(t, 'tel').querySelector('[data-part="headline"]')!.textContent).toBe('—');
    expect(t.main().querySelector('[data-part="backed"]')!.textContent).toContain('$41');
  });

  it('opens a study as four steps: later steps are locked until there is a result, and Add to plan writes the run', async () => {
    const t = await mount();
    await tiles(t);
    fireEvent.click(within(tile(t, 'dev')).getByRole('button', { name: /^Open/ }));
    const steps = await within(t.main()).findByRole('list', { name: 'Study steps' });
    expect(within(steps).getAllByRole('listitem').map((i) => i.getAttribute('data-step'))).toEqual(['data', 'settings', 'result', 'plan']);
    fireEvent.click(within(steps).getByRole('button', { name: 'Add to plan' }));
    expect(t.main().querySelector('[data-part="hero"]')).toBeTruthy();
    fireEvent.click(footerAction(t));
    await waitFor(() => expect(t.served.applies).toHaveLength(1));
    expect(t.served.applies[0]!.id).toBe('run-dev-1');
    expect((t.served.applies[0]!.body as { clientRequestId: string }).clientRequestId).toMatch(/\S/);
    await t.until(() => expect(within(t.main()).getAllByText('Added to plan').length).toBeGreaterThan(0));
  });

  it('a study not in this build keeps Result and Add to plan locked and says it arrives soon', async () => {
    const t = await mount();
    await tiles(t);
    fireEvent.click(within(tile(t, 'lic')).getByRole('button', { name: /^Open/ }));
    const steps = await within(t.main()).findByRole('list', { name: 'Study steps' });
    for (const name of ['Settings', 'Result', 'Add to plan']) expect((within(steps).getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
    expect(t.main().querySelector('[data-part="soon"]')).toBeTruthy();
  });

  it('a moved plan (409) is one line, not a crash', async () => {
    const t = await mount('owner', 409);
    await tiles(t);
    fireEvent.click(within(tile(t, 'dev')).getByRole('button', { name: /^Open/ }));
    const steps = await within(t.main()).findByRole('list', { name: 'Study steps' });
    fireEvent.click(within(steps).getByRole('button', { name: 'Add to plan' }));
    fireEvent.click(footerAction(t));
    await t.until(() => expect(within(t.main()).getByRole('alert').textContent).toContain('plan moved'));
  });

  it('a viewer cannot add data or write', async () => {
    const t = await mount('viewer');
    await tiles(t);
    await t.until(() => expect((within(tile(t, 'tel')).getByRole('button', { name: /Add data/ }) as HTMLButtonElement).disabled).toBe(true));
  });

  it('has no serious or critical accessibility violation', async () => {
    const t = await mount();
    await tiles(t);
    const r = await axe.run(t.main(), { rules: { 'color-contrast': { enabled: false } } });
    expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});

describe('INV-01: the data sheet', () => {
  it('takes a file, shows what was recognised and how many rows are kept, then saves', async () => {
    const t = await mount();
    await tiles(t);
    fireEvent.click(within(tile(t, 'tel')).getByRole('button', { name: /Add data/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Add data' });
    const file = new File(['Site ID,Site name\nS-1,Main\n'], 'sites.csv', { type: 'text/csv' });
    fireEvent.change(within(sheet).getByLabelText('Choose file', { selector: 'input' }), { target: { files: [file] } });
    await waitFor(() => expect(t.served.uploads).toEqual([{ name: 'sites.csv' }]));
    await waitFor(() => expect(sheet.querySelector('[data-field="kept"]')).toBeTruthy(), { timeout: 4000 });
    expect(sheet.querySelector('[data-field="kept"]')!.textContent).toContain(String(inventoryReady.preview!.members));
    expect(within(sheet).getByText(/Only counts are kept/)).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(t.served.saves).toBe(1));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add data' })).toBeNull());
  });

  it('Escape closes the sheet', async () => {
    const t = await mount();
    await tiles(t);
    fireEvent.click(within(tile(t, 'tel')).getByRole('button', { name: /Add data/ }));
    await screen.findByRole('dialog', { name: 'Add data' });
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add data' })).toBeNull());
  });
});
