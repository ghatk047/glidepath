// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter, useParams } from '@tanstack/react-router';
import axe from 'axe-core';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ScenarioId, TenantSlug, apiRoutes, type MembershipRole, type StudyReconcile } from '@glidepath/api-contract';
import {
  coreRouteFixtures,
  createMockSession,
  inventoryReady,
  inventoryRouteFixtures,
  presetSnapshot,
  solverRunFixtures,
  specFixtures,
  studiesRouteFixtures,
} from '@glidepath/api-contract/testing';
import { DataProvider, createDataClient, createServerState } from '../../data';
import { GlobalLayout } from '../../global/shell';
import { createSessionClient } from '../../session';
import Studies from './index';
import { tieState } from './data/TieStrip';
import { resetDeviceSettings, setDeviceSource } from './devices/params';
import { resetLicenceSettings } from './licences/params';
import { resetFootprintSettings } from './footprint/params';
import { resetLeasebackSettings } from './leaseback/params';
import { Leverage } from './leaseback/Leverage';
import { resetNetworkSettings } from './network/params';

/** STU-01: the Studies home (five tiles), the shared four-step flow, "Add to plan" and the data sheet, msw answering as tier 2. */

const BASE = 'http://tier2.test';
const fx = coreRouteFixtures;
const tenant = TenantSlug.parse(specFixtures.tenant);
const PRESET_C = ScenarioId.parse(presetSnapshot('C').scenarioId);
let VIEW: Record<string, unknown> = studiesRouteFixtures.studiesView.response;
/** The leaseback run the msw handlers answer: with or without the carve-out column, and with a target out of reach or not. */
let SLB_CARVE = true;
let SLB_MISSED = false;
const slbRun = (id?: string) => {
  const run = JSON.parse(JSON.stringify(solverRunFixtures.leaseback)) as { id: string; result: { detail: { plans: { carveOut?: unknown }; feasible: boolean } } };
  if (id !== undefined) run.id = id;
  if (!SLB_CARVE) delete run.result.detail.plans.carveOut;
  if (SLB_MISSED) run.result.detail.feasible = false;
  return run;
};
const ROW = fx.tenants.response.tenants[0]!;
const DATA_VIEW = studiesRouteFixtures.studyDataView.response;
let IMPORT: Record<string, unknown> = studiesRouteFixtures.studyImportGet.response;
/** When set, the first participation call answers "queued" with this HTTP status. */
let QUEUE_FIRST: 200 | 202 | null = null;

const server = setupServer();
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  window.scrollTo = () => undefined;
});
afterEach(() => {
  VIEW = studiesRouteFixtures.studiesView.response;
  IMPORT = studiesRouteFixtures.studyImportGet.response;
  QUEUE_FIRST = null;
  resetDeviceSettings();
  resetLicenceSettings();
  resetNetworkSettings();
  resetLeasebackSettings();
  resetFootprintSettings();
  SLB_CARVE = true;
  SLB_MISSED = false;
  cleanup();
  server.resetHandlers();
  vi.restoreAllMocks();
});
afterAll(() => server.close());

interface Served {
  quick: unknown[];
  starts: unknown[];
  applies: { id: string; body: unknown }[];
  uploads: { name: string; kind?: string }[];
  saves: number;
  participation: { study: string; scenarioId: string; on: boolean; clientRequestId: string }[];
  views: { study: string; body: unknown }[];
  workbooks: string[];
  studyUploads: { study: string; name: string }[];
  studyApplies: { study: string; id: string }[];
  discards: number;
}

function serve(role: MembershipRole = 'owner', applyStatus = 200): Served {
  const served: Served = { quick: [], starts: [], applies: [], uploads: [], saves: 0, participation: [], views: [], workbooks: [], studyUploads: [], studyApplies: [], discards: 0 };
  server.use(
    http.get(`${BASE}/api/t/:tenant/studies/:study/data/view`, ({ params, request }) => {
      served.views.push({ study: String(params['study']), body: Object.fromEntries(new URL(request.url).searchParams) });
      return HttpResponse.json({ ...DATA_VIEW, study: params['study'] });
    }),
    http.get(`${BASE}/api/t/:tenant/studies/:study/data/workbook`, ({ params }) => {
      served.workbooks.push(String(params['study']));
      return HttpResponse.json(studiesRouteFixtures.studyWorkbook.response);
    }),
    http.post(`${BASE}/api/t/:tenant/studies/:study/data/imports`, async ({ params, request }) => {
      served.studyUploads.push({ study: String(params['study']), name: ((await request.json()) as { name: string }).name });
      return HttpResponse.json(studiesRouteFixtures.studyImportCreate.response, { status: 202 });
    }),
    http.get(`${BASE}/api/t/:tenant/studies/:study/data/imports/:id`, () => HttpResponse.json(IMPORT)),
    http.post(`${BASE}/api/t/:tenant/studies/:study/data/imports/:id/apply`, ({ params }) => {
      served.studyApplies.push({ study: String(params['study']), id: String(params['id']) });
      return HttpResponse.json(studiesRouteFixtures.studyImportApply.response);
    }),
    http.post(`${BASE}/api/t/:tenant/studies/:study/data/imports/:id/discard`, () => {
      served.discards += 1;
      return HttpResponse.json(studiesRouteFixtures.studyImportDiscard.response);
    }),
    http.post(`${BASE}/api/t/:tenant/studies/:study/participation`, async ({ params, request }) => {
      const study = String(params['study']);
      const body = (await request.json()) as { scenarioId: string; on: boolean; clientRequestId: string };
      served.participation.push({ study, ...body });
      if (applyStatus === 409) {
        return HttpResponse.json(
          { type: 'about:blank', title: 'Conflict', status: 409, detail: 'Stale.', conflict: true, serverVersion: 3 },
          { status: 409, headers: { 'content-type': 'application/problem+json' } },
        );
      }
      const queued = QUEUE_FIRST !== null && served.participation.length === 1;
      const answer = {
        state: queued ? 'running' : body.on ? 'on' : 'off',
        scenarioId: queued ? body.scenarioId : 'sc-custom-c',
        ...(queued ? {} : { forkedFrom: 'sc-preset-c' }),
        runId: 'run-dev-1',
        changesetId: queued ? null : 'cs-study-2',
        net: study === 'slb' ? { from: null, to: null } : studiesRouteFixtures.solverRunApply.response.net,
      };
      return HttpResponse.json(answer, { status: queued ? QUEUE_FIRST! : 200 });
    }),
    http.get(`${BASE}${apiRoutes.me.path}`, () => HttpResponse.json(fx.me.response)),
    http.get(`${BASE}${apiRoutes.tenants.path}`, () => HttpResponse.json({ tenants: [{ ...ROW, slug: tenant, role }] })),
    http.get(`${BASE}${apiRoutes.bundle.path}`, () => HttpResponse.json(specFixtures.bundle)),
    http.get(`${BASE}${apiRoutes.members.path}`, () => HttpResponse.json(specFixtures.members)),
    http.get(`${BASE}${apiRoutes.scenarios.path}`, () => HttpResponse.json({ scenarios: specFixtures.scenarios.scenarios })),
    http.get(`${BASE}${apiRoutes.scenarioInputs.path}`, ({ params }) => HttpResponse.json({ scenarioId: String(params['id']), version: 0, inputs: [], overrides: [] })),
    http.get(`${BASE}${apiRoutes.scenarioCalc.path}`, ({ params }) => HttpResponse.json({ ...fx.scenarioCalc.response, scenarioId: String(params['id']) })),
    http.get(`${BASE}${apiRoutes.changesetHistory.path}`, ({ params }) => HttpResponse.json({ scenarioId: String(params['id']), changesets: [], nextCursor: null })),
    http.get(`${BASE}/api/t/:tenant/studies`, () => HttpResponse.json(VIEW)),
    http.get(`${BASE}/api/t/:tenant/solver-runs/:id`, ({ params }) => {
      const id = String(params['id']);
      if (id.startsWith('run-slb')) return HttpResponse.json(slbRun(id));
      if (id.startsWith('run-loc')) return HttpResponse.json({ ...solverRunFixtures.location_plan, id });
      return HttpResponse.json({ ...(id.startsWith('run-lic') ? solverRunFixtures.licence_mix : id.startsWith('run-tel') ? solverRunFixtures.network_design : solverRunFixtures.device_lifecycle), id });
    }),
    http.post(`${BASE}/api/t/:tenant/solver-runs/quick`, async ({ request }) => {
      const body = (await request.json()) as { spec: { problem: string } };
      served.quick.push(body);
      if (body.spec.problem === 'location_plan') return HttpResponse.json({ ...solverRunFixtures.location_plan, id: 'run-loc-1' });
      if (body.spec.problem === 'leaseback') {
        SLB_CARVE = (body as unknown as { spec: { params: { carveOut?: { enabled: boolean } } } }).spec.params.carveOut?.enabled === true;
        return HttpResponse.json(slbRun('run-slb-1'));
      }
      return HttpResponse.json(body.spec.problem === 'licence_mix' ? solverRunFixtures.licence_mix : body.spec.problem === 'network_design' ? solverRunFixtures.network_design : solverRunFixtures.device_lifecycle);
    }),
    http.post(`${BASE}/api/t/:tenant/studies/footprint`, () => HttpResponse.json(studiesRouteFixtures.footprintToday.response)),
    http.post(`${BASE}/api/t/:tenant/solver-runs`, async ({ request }) => {
      served.starts.push(await request.json());
      return HttpResponse.json({ ...solverRunFixtures.wave_plan, status: 'queued' });
    }),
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

/** `routed`: the screen's scenario follows the URL, as in the app (so a fork tier 2 makes is picked up). */
async function mount(role: MembershipRole = 'owner', applyStatus = 200, routed = false) {
  const served = serve(role, applyStatus);
  const mock = createMockSession({ views: [] });
  const frames: (() => void)[] = [];
  const session = createSessionClient({ tenant, scenario: PRESET_C, origin: 'ws://localhost:8080', connect: mock.connect, requestFrame: (cb) => void frames.push(cb), random: () => 0 });
  function Screen() {
    const params = useParams({ strict: false }) as { scenario?: string };
    const scenarioId = routed ? ScenarioId.parse(params.scenario) : PRESET_C;
    return (
      <GlobalLayout tenant={tenant} scenarioId={scenarioId} module="studies" session={session} glass={{ frameSampling: false }}>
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
  const main = () => screen.getByRole('main', { name: 'Infra modeling studies' });
  return { served, until, main, router };
}
type Mounted = Awaited<ReturnType<typeof mount>>;
const tiles = (t: Mounted) => t.until(() => expect(t.main().querySelectorAll('[data-study]').length).toBe(5));
const footerAction = (t: Mounted) => t.main().querySelector<HTMLButtonElement>('.gp-flow-foot [data-primary]')!;
const tile = (t: Mounted, id: string) => within(t.main()).getByTestId(`study-${id}`);
const addData = (t: Mounted) => within(t.main()).getByRole('button', { name: /^Add data/ }) as HTMLButtonElement;
const planBtn = (steps: HTMLElement) => within(steps).getByRole('button', { name: 'Plan' });
const update = (t: Mounted) => t.main().querySelector<HTMLButtonElement>('.gp-flow-foot [data-part="update"]')!;

describe('STU-01: Studies home', () => {
  it('shows the five studies as tiles with one state each, the headline of a run and the backed amount', async () => {
    const t = await mount();
    await tiles(t);
    expect([...t.main().querySelectorAll('[data-study]')].map((e) => e.getAttribute('data-study'))).toEqual(['tel', 'dev', 'lic', 'slb', 'loc']);
    expect(tile(t, 'tel').getAttribute('data-state')).toBe('ready');
    expect(tile(t, 'lic').getAttribute('data-state')).toBe('sample');
    expect(tile(t, 'slb').getAttribute('data-state')).toBe('sample');
    expect(tile(t, 'loc').getAttribute('data-state')).toBe('ready');
    expect(tile(t, 'dev').getAttribute('data-state')).toBe('plan');
    expect(within(tile(t, 'dev')).getByText('In plan')).toBeTruthy();
    // a chip only says something: no Ready, no Result
    expect(t.main().textContent).not.toMatch(/\bReady\b|\bResult\b/);
    expect(tile(t, 'tel').querySelector('[data-part="state"]')).toBeNull();
    expect(tile(t, 'tel').querySelector('[data-part="headline"]')!.textContent).toBe('Not run');
    // one unit on every tile: a yearly figure reads /yr, cash does not; nothing says Designed or over 5 years
    expect(tile(t, 'dev').querySelector('[data-part="headline"]')!.textContent).toBe('$4.2M/yr');
    expect(tile(t, 'slb').querySelector('[data-part="headline"]')!.textContent).toBe('$89.0M');
    expect(t.main().textContent).not.toMatch(/Designed|over 5 years/);
    expect([...t.main().querySelectorAll('[data-part="sub"]')].map((e) => e.textContent)).toEqual(['WAN redesign', 'Refresh, buy or lease', 'Unused and over-licensed', 'Cash from IT assets', 'Where work is done']);
    const hero = t.main().querySelector('[data-part="backed"]')!;
    expect(hero.textContent).toContain('Study-backed $41.0M');
    expect(hero.textContent).toContain('of $143.0M run-rate');
  });

  it('opens a study as four steps: later steps are locked until there is a result, and Include in plan switches the study on', async () => {
    const t = await mount();
    await tiles(t);
    fireEvent.click(within(tile(t, 'dev')).getByRole('button', { name: /^Open/ }));
    const steps = await within(t.main()).findByRole('list', { name: 'Study steps' });
    expect(within(steps).getAllByRole('listitem').map((i) => i.getAttribute('data-step'))).toEqual(['data', 'settings', 'result', 'plan']);
    fireEvent.click(planBtn(steps));
    await t.until(() => expect(t.main().querySelector('[data-part="plan"]')).toBeTruthy());
    expect(t.served.applies).toHaveLength(0);
    fireEvent.click(update(t));
    await waitFor(() => expect(t.served.participation).toHaveLength(1));
    expect(t.served.participation[0]).toMatchObject({ study: 'dev', on: true, scenarioId: PRESET_C });
    expect(t.served.participation[0]!.clientRequestId).toMatch(/\S/);
    await t.until(() => expect(footerAction(t).textContent).toBe('Remove from plan'));
    expect(t.main().querySelector('.gp-st-bar [data-part="state"]')!.textContent).toBe('In plan');
    // and out again
    fireEvent.click(footerAction(t));
    await waitFor(() => expect(t.served.participation).toHaveLength(2));
    expect(t.served.participation[1]).toMatchObject({ study: 'dev', on: false });
    await t.until(() => expect(footerAction(t).textContent).toBe('Include in plan'));
    expect(t.served.applies).toHaveLength(0);
  });

  it('Not now returns to the tiles and writes nothing', async () => {
    const t = await mount();
    await tiles(t);
    fireEvent.click(within(tile(t, 'dev')).getByRole('button', { name: /^Open/ }));
    const steps = await within(t.main()).findByRole('list', { name: 'Study steps' });
    fireEvent.click(planBtn(steps));
    await t.until(() => expect(t.main().querySelector('[data-part="plan"]')).toBeTruthy());
    fireEvent.click(t.main().querySelector<HTMLButtonElement>('[data-part="not-now"]')!);
    await tiles(t);
    expect(t.main().querySelector('[data-part="tiles"]')).toBeTruthy();
    expect(t.served.applies).toHaveLength(0);
    expect(t.served.participation).toHaveLength(0);
  });

  it('every step has one primary action: Settings has the Run in its body and only Back in the footer', async () => {
    const t = await mount();
    await tiles(t);
    fireEvent.click(within(tile(t, 'dev')).getByRole('button', { name: /^Open/ }));
    const steps = await within(t.main()).findByRole('list', { name: 'Study steps' });
    fireEvent.click(within(steps).getByRole('button', { name: 'Settings' }));
    await t.until(() => expect(t.main().querySelector('[data-part="settings"]')).toBeTruthy());
    expect(t.main().querySelectorAll('[data-primary]')).toHaveLength(1);
    expect(t.main().querySelector('.gp-flow-foot [data-primary]')).toBeNull();
    expect(t.main().querySelector('[data-part="run"]')!.hasAttribute('data-primary')).toBe(true);
  });

  it('a study not in this build keeps Result and Plan locked and says it arrives soon', async () => {
    const base = studiesRouteFixtures.studiesView.response;
    VIEW = { ...base, tiles: base.tiles.map((x) => (x.study === 'loc' ? { ...x, available: false } : x)) };
    const t = await mount();
    await tiles(t);
    fireEvent.click(within(tile(t, 'loc')).getByRole('button', { name: /^Open/ }));
    const steps = await within(t.main()).findByRole('list', { name: 'Study steps' });
    for (const name of ['Settings', 'Result', 'Plan']) expect((within(steps).getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
    expect(t.main().querySelector('[data-part="soon"]')).toBeTruthy();
  });

  it('a moved plan (409) is one line, not a crash', async () => {
    const t = await mount('owner', 409);
    await tiles(t);
    fireEvent.click(within(tile(t, 'dev')).getByRole('button', { name: /^Open/ }));
    const steps = await within(t.main()).findByRole('list', { name: 'Study steps' });
    fireEvent.click(planBtn(steps));
    await t.until(() => expect(update(t)).toBeTruthy());
    fireEvent.click(update(t));
    await t.until(() => expect(within(t.main()).getByRole('alert').textContent).toContain('plan moved'));
  });

  it('a viewer cannot add data or write', async () => {
    const t = await mount('viewer');
    await tiles(t);
    await t.until(() => expect(addData(t).disabled).toBe(true));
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
    fireEvent.click(addData(t));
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
    fireEvent.click(addData(t));
    await screen.findByRole('dialog', { name: 'Add data' });
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add data' })).toBeNull());
  });
});

describe('DEV-17: the device study', () => {
  const openDev = async (t: Mounted) => {
    await tiles(t);
    fireEvent.click(within(tile(t, 'dev')).getByRole('button', { name: /^Open/ }));
    return within(t.main()).findByRole('list', { name: 'Study steps' });
  };
  const stepBtn = (steps: HTMLElement, name: string) => within(steps).getByRole('button', { name });

  it('opens at the result: one hero number, the sample mark, what it covers, a dumbbell row per class and three tiles', async () => {
    const t = await mount();
    await openDev(t);
    await t.until(() => expect(t.main().querySelector('[data-part="result"]')).toBeTruthy());
    expect(t.main().querySelector('[data-part="hero"]')!.textContent).toBe('Save $4.9M/yr');
    expect(t.main().querySelector('[data-part="assumes"]')!.textContent).toBe('Plan assumes $4.3M');
    expect(t.main().querySelector('[data-part="sample"]')!.textContent).toBe('Sample');
    expect(t.main().querySelector('[data-part="basis"]')!.textContent).toBe('Covers 100% of End-user spend');
    const row = t.main().querySelector('[data-class="mobile"]')!;
    expect(row.textContent).toContain('4y');
    expect(row.textContent).toContain('3y');
    expect(row.querySelector('[data-part="option"]')!.textContent).toBe('DaaS');
    expect(row.textContent).toContain('$1.5M');
    expect([...t.main().querySelectorAll('[data-kpi]')].map((k) => k.getAttribute('data-kpi'))).toEqual(['capex_y1', 'spares', 'tickets']);
    expect(t.main().querySelector('[data-kpi="tickets"]')!.textContent).toContain('−12%');
    expect(t.main().querySelector('[data-part="range"]')).toBeTruthy();
  });

  it('has no serious or critical accessibility violation on the result and the settings', async () => {
    const t = await mount();
    const steps = await openDev(t);
    await t.until(() => expect(t.main().querySelector('[data-part="result"]')).toBeTruthy());
    const bad = async () => (await axe.run(t.main(), { rules: { 'color-contrast': { enabled: false } } })).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
    expect(await bad()).toEqual([]);
    fireEvent.click(stepBtn(steps, 'Settings'));
    await t.until(() => expect(t.main().querySelector('[data-part="settings"]')).toBeTruthy());
    expect(await bad()).toEqual([]);
  });

  it('settings: option chips toggle but never to none, and Run sends only what was changed, then shows the result', async () => {
    const t = await mount();
    const steps = await openDev(t);
    fireEvent.click(stepBtn(steps, 'Settings'));
    const set = await t.until(() => expect(t.main().querySelector('[data-part="settings"]')).toBeTruthy()).then(() => t.main().querySelector<HTMLElement>('[data-part="settings"]')!);
    const chip = (name: string) => within(set).getByRole('button', { name }) as HTMLButtonElement;
    fireEvent.click(chip('Lease'));
    fireEvent.click(chip('DaaS'));
    expect(chip('Lease').getAttribute('aria-pressed')).toBe('false');
    expect(chip('DaaS').getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(chip('Buy'));
    expect(chip('Buy').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(set).getByRole('button', { name: '3y' }));
    expect(within(set).getByRole('button', { name: '3y' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(set).getByRole('button', { name: 'Max refresh/yr up' }));
    fireEvent.click(set.querySelector<HTMLButtonElement>('[data-part="run"]')!);
    await waitFor(() => expect(t.served.quick).toHaveLength(1));
    const body = t.served.quick[0] as { scenarioId: string; spec: { problem: string; params: Record<string, unknown> } };
    expect(body.spec.problem).toBe('device_lifecycle');
    expect(body.spec.params).toEqual({ data: { source: 'sample' }, horizon: 3, options: ['buy'], maxRefreshShare: 0.5 });
    await t.until(() => expect(t.main().querySelector('[data-part="result"]')).toBeTruthy());
  });

  it('a study with no data offers Use sample, which opens the settings', async () => {
    const t = await mount();
    const steps = await openDev(t);
    fireEvent.click(stepBtn(steps, 'Data'));
    const use = await t.until(() => expect(t.main().querySelector('[data-part="use-sample"]')).toBeTruthy()).then(() => t.main().querySelector<HTMLButtonElement>('[data-part="use-sample"]')!);
    fireEvent.click(use);
    await t.until(() => expect(t.main().querySelector('[data-part="settings"]')).toBeTruthy());
  });

  it('Plan shows what Include in plan does in dollars first: the change in net, the rate and the run-rate of the lever', async () => {
    const t = await mount();
    const steps = await openDev(t);
    fireEvent.click(stepBtn(steps, 'Plan'));
    await t.until(() => expect(t.main().querySelector('[data-part="handoff"]')).toBeTruthy());
    expect(t.main().querySelector('[data-part="plan"] [data-part="hero"]')!.textContent).toBe('Plan +$0.5M');
    expect(t.main().querySelector('[data-part="plan"] [data-part="hero"]')!.getAttribute('data-tone')).toBe('pos');
    expect(t.main().querySelector('[data-part="net-line"]')!.textContent).toBe('Net $119.3M → $119.8M');
    expect(t.main().querySelector('[data-part="lower"]')).toBeNull();
    const row = t.main().querySelector('[data-lever="L14"]')!;
    expect(row.textContent).toContain('15% → 17% of spend');
    expect(row.textContent).toContain('$4.3M → $4.8M');
    fireEvent.click(update(t));
    await t.until(() => expect(t.main().querySelector('[data-part="net"]')!.textContent).toBe('Plan updated · Net $122.4M (+$3.1M)'));
    expect(t.main().querySelector('.gp-st-bar [data-part="state"]')!.textContent).toBe('In plan');
  });
});

describe('LIC-20: the licence study', () => {
  const openLic = async (t: Mounted) => {
    await tiles(t);
    fireEvent.click(within(tile(t, 'lic')).getByRole('button', { name: /^Open/ }));
    return within(t.main()).findByRole('list', { name: 'Study steps' });
  };
  const stepBtn = (steps: HTMLElement, name: string) => within(steps).getByRole('button', { name });

  it('opens at the result: one hero number with the in-year part, the sample mark, the waterfall, three tiles and the biggest products', async () => {
    const t = await mount();
    await openLic(t);
    await t.until(() => expect(t.main().querySelector('[data-part="result"]')).toBeTruthy());
    expect(t.main().querySelector('[data-part="hero"]')!.textContent).toBe('Save $1.9M/yr');
    expect(t.main().querySelector('[data-part="in-year"]')!.textContent).toBe('In-year $0.9M');
    expect(t.main().querySelector('[data-part="sample"]')!.textContent).toBe('Sample');
    expect(t.main().querySelector('[data-part="basis"]')!.textContent).toBe('Covers 40% of Software spend');
    const fall = t.main().querySelector('[data-part="waterfall"]')!;
    expect([...fall.querySelectorAll('li')].map((l) => l.getAttribute('data-step'))).toEqual(['today', 'harvest', 'downgrade', 'rebundle', 'metric', 'compliance', 'best']);
    expect(fall.querySelector('[data-step="harvest"] .gp-lc-val')!.textContent).toBe('−$0.9M');
    expect(fall.querySelector('[data-step="compliance"]')!.getAttribute('data-cost')).toBe('true');
    expect(fall.querySelector('[data-step="best"] .gp-lc-val')!.textContent).toBe('$6.1M');
    expect([...t.main().querySelectorAll('[data-kpi]')].map((k) => k.getAttribute('data-kpi'))).toEqual(['unused', 'shortfall', 'renewal']);
    expect(t.main().querySelector('[data-kpi="renewal"]')!.textContent).toContain('Jul');
    const row = t.main().querySelector('[data-product="Suite"]')!;
    expect(row.textContent).toContain('6,000');
    expect(row.textContent).toContain('1,000');
    expect(row.textContent).toContain('$1.6M');
  });

  it('has no serious or critical accessibility violation on the result and the settings', async () => {
    const t = await mount();
    const steps = await openLic(t);
    await t.until(() => expect(t.main().querySelector('[data-part="result"]')).toBeTruthy());
    const bad = async () => (await axe.run(t.main(), { rules: { 'color-contrast': { enabled: false } } })).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
    expect(await bad()).toEqual([]);
    fireEvent.click(stepBtn(steps, 'Settings'));
    await t.until(() => expect(t.main().querySelector('[data-part="settings"]')).toBeTruthy());
    expect(await bad()).toEqual([]);
  });

  it('settings: move chips toggle but never to none, and Run sends only what was changed, then shows the result', async () => {
    const t = await mount();
    const steps = await openLic(t);
    fireEvent.click(stepBtn(steps, 'Settings'));
    await t.until(() => expect(t.main().querySelector('[data-part="settings"]')).toBeTruthy());
    const set = t.main().querySelector<HTMLElement>('[data-part="settings"]')!;
    const chip = (name: string) => within(set).getByRole('button', { name }) as HTMLButtonElement;
    for (const m of ['Harvest', 'Downgrade', 'Rebundle']) fireEvent.click(chip(m));
    expect(chip('Harvest').getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(chip('Metric'));
    expect(chip('Metric').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(chip('Harvest'));
    fireEvent.click(within(set).getByRole('button', { name: 'Buffer up' }));
    fireEvent.click(within(set).getByRole('switch', { name: 'Wait for renewal' }));
    fireEvent.click(set.querySelector<HTMLButtonElement>('[data-part="run"]')!);
    await waitFor(() => expect(t.served.quick).toHaveLength(1));
    const body = t.served.quick[0] as { spec: { problem: string; params: Record<string, unknown> } };
    expect(body.spec.problem).toBe('licence_mix');
    expect(body.spec.params).toEqual({ data: { source: 'sample' }, moves: ['harvest', 'metric'], buffer: 0.04, respectRenewals: false });
    await t.until(() => expect(t.main().querySelector('[data-part="result"]')).toBeTruthy());
  });

  it('with licences but no usage the data step offers Use sample usage, and the run reads the tenant licences', async () => {
    const base = studiesRouteFixtures.studiesView.response;
    const at = '2026-12-01T00:00:00.000Z';
    VIEW = { ...base, tiles: base.tiles.map((x) => (x.study === 'lic' ? { ...x, data: [{ kind: 'licence' as const, rows: 12, at }, { kind: 'usage' as const, rows: 0, at: null }], ready: false } : x)) };
    const t = await mount();
    const steps = await openLic(t);
    fireEvent.click(stepBtn(steps, 'Data'));
    const use = await t.until(() => expect(t.main().querySelector('[data-part="use-sample"]')).toBeTruthy()).then(() => t.main().querySelector<HTMLButtonElement>('[data-part="use-sample"]')!);
    expect(use.textContent).toContain('Use sample usage');
    fireEvent.click(use);
    await t.until(() => expect(t.main().querySelector('[data-part="settings"]')).toBeTruthy());
    fireEvent.click(t.main().querySelector<HTMLButtonElement>('[data-part="run"]')!);
    await waitFor(() => expect(t.served.quick).toHaveLength(1));
    expect((t.served.quick[0] as { spec: { params: unknown } }).spec.params).toEqual({ data: { source: 'tenant' }, sampleUsage: true });
  });

  it('Plan shows the cap before the click: 10% to 15% of spend, $33.5M to $38.6M, Capped at 15%, and writes once on Include in plan', async () => {
    const t = await mount();
    const steps = await openLic(t);
    fireEvent.click(stepBtn(steps, 'Plan'));
    await t.until(() => expect(t.main().querySelector('[data-part="handoff"]')).toBeTruthy());
    expect(t.main().querySelector('[data-part="plan"] [data-part="hero"]')!.textContent).toBe('Plan +$5.1M');
    const row = t.main().querySelector('[data-lever="L10"]')!;
    expect(row.textContent).toContain('10% → 15% of spend');
    expect(row.textContent).toContain('$33.5M → $38.6M');
    expect(row.querySelector('[data-part="capped"]')!.textContent).toBe('Capped at 15%');
    fireEvent.click(update(t));
    await waitFor(() => expect(t.served.participation).toHaveLength(1));
    expect(t.served.participation[0]).toMatchObject({ study: 'lic', on: true });
    await t.until(() => expect(t.main().querySelector('[data-part="net"]')!.textContent).toBe('Plan updated · Net $122.4M (+$3.1M)'));
    expect(t.served.participation).toHaveLength(1);
  });
});

describe('TEL-16: the network study', () => {
  const at = '2026-12-01T00:00:00.000Z';
  /** The tenant has sites and a finished network run. */
  const withRun = () => {
    const base = studiesRouteFixtures.studiesView.response;
    VIEW = { ...base, tiles: base.tiles.map((x) => (x.study === 'tel' ? { ...x, run: { runId: 'run-tel-1', at, status: 'done' as const, sample: true, headline: { value: 2.5, unit: '$M/yr', label: 'Run-rate' }, stale: false } } : x)) };
  };
  const openTel = async (t: Mounted) => {
    await tiles(t);
    fireEvent.click(within(tile(t, 'tel')).getByRole('button', { name: /^Open/ }));
    return within(t.main()).findByRole('list', { name: 'Study steps' });
  };
  const stepBtn = (steps: HTMLElement, name: string) => within(steps).getByRole('button', { name });

  it('opens at the result: the saving as the one hero, today against designed, the price and sample marks, the map and three tiles', async () => {
    withRun();
    const t = await mount();
    await openTel(t);
    await t.until(() => expect(t.main().querySelector('[data-part="result"]')).toBeTruthy());
    expect(t.main().querySelector('[data-part="hero"]')!.textContent).toBe('Save $2.5M/yr');
    expect(t.main().querySelector('[data-part="assumes"]')!.textContent).toBe('Plan assumes $8.3M');
    expect(t.main().querySelector('[data-part="today"]')!.textContent).toBe('Today $10.4M → $7.9M');
    expect(t.main().querySelector('[data-part="delta"]')).toBeNull();
    expect(t.main().querySelector('[data-part="sample"]')!.textContent).toBe('Sample');
    expect(t.main().querySelector('[data-part="prices"]')!.textContent).toBe('Sample prices');
    expect(t.main().querySelector('[data-part="basis"]')!.textContent).toBe('Covers 100% of Network spend');
    expect(t.main().querySelectorAll('[data-part="sitemap"] [data-site]')).toHaveLength(1);
    expect(t.main().querySelector('[data-site="S-001"]')!.getAttribute('data-risk')).toBe('true');
    expect([...t.main().querySelectorAll('[data-kpi]')].map((k) => k.getAttribute('data-kpi'))).toEqual(['risk', 'carriers', 'onetime']);
    expect(t.main().querySelector('[data-kpi="risk"]')!.getAttribute('data-tone')).toBe('warn');
    expect(t.main().querySelector('[data-kpi="onetime"]')!.textContent).toContain('$0.6M');
    expect(t.main().querySelectorAll('[data-part="share"] i')).toHaveLength(2);
  });

  it('has no serious or critical accessibility violation on the result and the settings', async () => {
    withRun();
    const t = await mount();
    const steps = await openTel(t);
    await t.until(() => expect(t.main().querySelector('[data-part="result"]')).toBeTruthy());
    const bad = async () => (await axe.run(t.main(), { rules: { 'color-contrast': { enabled: false } } })).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
    expect(await bad()).toEqual([]);
    fireEvent.click(stepBtn(steps, 'Settings'));
    await t.until(() => expect(t.main().querySelector('[data-part="settings"]')).toBeTruthy());
    expect(await bad()).toEqual([]);
  });

  it('settings: the redundancy matrix, carriers stepper and latency edit the params, and Run sends only what was changed', async () => {
    withRun();
    const t = await mount();
    const steps = await openTel(t);
    fireEvent.click(stepBtn(steps, 'Settings'));
    const set = await t.until(() => expect(t.main().querySelector('[data-part="matrix"]')).toBeTruthy()).then(() => t.main().querySelector<HTMLElement>('[data-part="settings"]')!);
    const row = set.querySelector('[data-kind="airport"]')!;
    expect(within(row as HTMLElement).getByRole('button', { name: 'Gold' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(row as HTMLElement).getByRole('button', { name: 'Silver' }));
    fireEvent.click(within(set).getByRole('button', { name: 'Max carriers down' }));
    fireEvent.click(within(set).getByRole('button', { name: 'Tight' }));
    fireEvent.click(set.querySelector<HTMLButtonElement>('[data-part="run"]')!);
    await waitFor(() => expect(t.served.quick).toHaveLength(1));
    const body = t.served.quick[0] as { spec: { problem: string; params: Record<string, unknown> } };
    expect(body.spec.problem).toBe('network_design');
    expect(body.spec.params).toEqual({ data: { source: 'tenant' }, tiers: { airport: 'silver' }, maxCarriers: 2, latencyScale: 0.75 });
    await t.until(() => expect(t.main().querySelector('[data-part="result"]')).toBeTruthy());
  });

  it('Plan says so when the study supports less than the plan assumed: Plan −$6.0M in the warn tone and the one line', async () => {
    withRun();
    const t = await mount();
    const steps = await openTel(t);
    fireEvent.click(stepBtn(steps, 'Plan'));
    await t.until(() => expect(t.main().querySelector('[data-part="handoff"]')).toBeTruthy());
    const hero = t.main().querySelector('[data-part="plan"] [data-part="hero"]')!;
    expect(hero.textContent).toBe('Plan −$6.0M');
    expect(hero.getAttribute('data-tone')).toBe('warn');
    expect(t.main().querySelector('[data-part="lower"]')!.textContent).toBe('The study supports less than the plan assumed.');
    const row = t.main().querySelector('[data-lever="L13"]')!;
    expect(row.textContent).toContain('22% → 7% of spend');
    expect(row.textContent).toContain('$8.3M → $2.3M');
    fireEvent.click(update(t));
    await waitFor(() => expect(t.served.participation).toHaveLength(1));
    expect(t.served.participation[0]).toMatchObject({ study: 'tel', on: true });
  });

  it('with no sites the data step says Sample prices and offers Use sample, which runs on the sample', async () => {
    const base = studiesRouteFixtures.studiesView.response;
    VIEW = { ...base, tiles: base.tiles.map((x) => (x.study === 'tel' ? { ...x, data: [{ kind: 'site' as const, rows: 0, at: null }, { kind: 'offer' as const, rows: 0, at: null }], ready: false } : x)) };
    const t = await mount();
    const steps = await openTel(t);
    fireEvent.click(stepBtn(steps, 'Data'));
    const use = await t.until(() => expect(t.main().querySelector('[data-part="use-sample"]')).toBeTruthy()).then(() => t.main().querySelector<HTMLButtonElement>('[data-part="use-sample"]')!);
    expect(t.main().querySelector('[data-kind="offer"]')!.textContent).toContain('Sample prices');
    fireEvent.click(use);
    await t.until(() => expect(t.main().querySelector('[data-part="settings"]')).toBeTruthy());
    fireEvent.click(t.main().querySelector<HTMLButtonElement>('[data-part="run"]')!);
    await waitFor(() => expect(t.served.quick).toHaveLength(1));
    expect((t.served.quick[0] as { spec: { params: unknown } }).spec.params).toEqual({ data: { source: 'sample' } });
  });
});

describe('SLB-15: the leaseback study', () => {
  const at = '2026-12-01T00:00:00.000Z';
  /** The tenant has a finished leaseback run (on the sample). */
  const withRun = () => {
    const base = studiesRouteFixtures.studiesView.response;
    VIEW = { ...base, tiles: base.tiles.map((x) => (x.study === 'slb' ? { ...x, run: { runId: 'run-slb-1', at, status: 'done' as const, sample: true, headline: { value: 38, unit: '$M', label: 'Cash' }, stale: false } } : x)) };
  };
  const openSlb = async (t: Mounted) => {
    await tiles(t);
    fireEvent.click(within(tile(t, 'slb')).getByRole('button', { name: /^Open/ }));
    return within(t.main()).findByRole('list', { name: 'Study steps' });
  };
  const stepBtn = (steps: HTMLElement, name: string) => within(steps).getByRole('button', { name });

  it('opens at the result: the cash as the one hero, the NPV and the implied rate against the debt rate, leverage before and after, three tiles and the three plans', async () => {
    withRun();
    const t = await mount();
    await openSlb(t);
    await t.until(() => expect(t.main().querySelector('[data-part="result"]')).toBeTruthy());
    expect(t.main().querySelector('[data-part="hero"]')!.textContent).toBe('Cash $38.0M');
    expect(t.main().querySelector('[data-part="assumes"]')).toBeNull();
    expect(t.main().querySelector('[data-part="sub"]')!.textContent).toBe('NPV −$4.1M · 7.9% vs debt 5.2%');
    expect(t.main().querySelector('[data-part="dearer"]')!.textContent).toBe('Dearer than debt');
    expect(t.main().querySelector('[data-part="sample"]')!.textContent).toBe('Sample');
    const gauge = t.main().querySelector('[data-part="gauge"]')!;
    expect(gauge.querySelector('[data-mark="before"]')).toBeTruthy();
    expect(gauge.querySelector('[data-mark="after"]')).toBeTruthy();
    expect(gauge.querySelector('[data-part="before"]')!.textContent).toBe('Today 5.83×');
    expect(gauge.querySelector('[data-part="after"]')!.textContent).toBe('After 5.80×');
    // no cap set: no cap marker
    expect(gauge.querySelector('[data-mark="cap"]')).toBeNull();
    expect([...t.main().querySelectorAll('[data-kpi]')].map((k) => k.getAttribute('data-kpi'))).toEqual(['pnl', 'lease', 'leverage']);
    expect(t.main().querySelector('[data-kpi="pnl"]')!.getAttribute('data-tone')).toBe('warn');
    expect(t.main().querySelector('[data-kpi="lease"]')!.textContent).toContain('$3.1M/yr');
    expect(t.main().querySelector('[data-kpi="leverage"]')!.textContent).toContain('5.80×');
    const compare = t.main().querySelector('[data-part="compare"]')!;
    expect([...compare.querySelectorAll('thead th')].map((h) => h.getAttribute('data-plan'))).toEqual(['hold', 'leaseback', 'carveOut']);
    expect(compare.querySelector('[data-part="bold"]')!.textContent).toBe('Bold');
    expect([...compare.querySelectorAll('tbody tr')].map((r) => r.getAttribute('data-row'))).toEqual(['cash', 'npv', 'pnl', 'leverage', 'run']);
    expect([...compare.querySelectorAll('[data-row="cash"] td')].map((c) => c.textContent)).toEqual(['$0.0M', '$38.0M', '$21.0M']);
  });

  it('has no serious or critical accessibility violation on the result, the settings and the data step', async () => {
    withRun();
    const t = await mount();
    const steps = await openSlb(t);
    await t.until(() => expect(t.main().querySelector('[data-part="result"]')).toBeTruthy());
    const bad = async () => (await axe.run(t.main(), { rules: { 'color-contrast': { enabled: false } } })).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
    expect(await bad()).toEqual([]);
    fireEvent.click(stepBtn(steps, 'Settings'));
    await t.until(() => expect(t.main().querySelector('[data-part="settings"]')).toBeTruthy());
    expect(await bad()).toEqual([]);
    fireEvent.click(stepBtn(steps, 'Data'));
    await t.until(() => expect(t.main().querySelector('[data-part="finance"]')).toBeTruthy());
    expect(await bad()).toEqual([]);
  });

  it('settings: four controls; terms never go to none; the carve-out toggle and an amount are sent, nothing else, and the new column appears', async () => {
    withRun();
    SLB_CARVE = false;
    const t = await mount();
    const steps = await openSlb(t);
    await t.until(() => expect(t.main().querySelector('[data-part="result"]')).toBeTruthy());
    expect(t.main().querySelectorAll('[data-plan]')).toHaveLength(2);
    fireEvent.click(stepBtn(steps, 'Settings'));
    await t.until(() => expect(t.main().querySelector('[data-part="settings"]')).toBeTruthy());
    const set = t.main().querySelector<HTMLElement>('[data-part="settings"]')!;
    const btn = (name: string) => within(set).getByRole('button', { name }) as HTMLButtonElement;
    fireEvent.click(btn('24 mo'));
    expect(btn('24 mo').getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(btn('36 mo'));
    fireEvent.click(btn('48 mo'));
    expect(btn('48 mo').getAttribute('aria-pressed')).toBe('true');
    expect(set.querySelector('[data-part="amount"]')).toBeNull();
    fireEvent.click(btn('Amount'));
    expect(set.querySelector('[data-part="amount"]')).toBeTruthy();
    fireEvent.click(btn('Amount up'));
    fireEvent.click(within(set).getByRole('switch', { name: 'Carve-out' }));
    fireEvent.click(set.querySelector<HTMLButtonElement>('[data-part="run"]')!);
    await waitFor(() => expect(t.served.quick).toHaveLength(1));
    const body = t.served.quick[0] as { spec: { problem: string; params: Record<string, unknown> } };
    expect(body.spec.problem).toBe('leaseback');
    expect(body.spec.params).toEqual({ data: { source: 'sample' }, cashTarget: 30, terms: [48], carveOut: { enabled: true } });
    await t.until(() => expect(t.main().querySelectorAll('[data-plan]')).toHaveLength(3));
  });

  it('a target out of reach says so in one chip with the most the limits allow', async () => {
    withRun();
    SLB_MISSED = true;
    const t = await mount();
    await openSlb(t);
    await t.until(() => expect(t.main().querySelector('[data-part="missed"]')).toBeTruthy());
    expect(t.main().querySelector('[data-part="missed"]')!.textContent).toBe('Target out of reach. Most $38.0M');
  });

  it('the data step shows the finance facts with where each came from, and a value typed in is sent as Set', async () => {
    withRun();
    const t = await mount();
    const steps = await openSlb(t);
    fireEvent.click(stepBtn(steps, 'Data'));
    await t.until(() => expect(t.main().querySelector('[data-part="finance"]')).toBeTruthy());
    const facts = t.main().querySelector('[data-part="finance"]')!;
    expect([...facts.querySelectorAll('li')].map((l) => l.getAttribute('data-fact'))).toEqual(['ebitdar', 'netDebt', 'taxRate']);
    expect([...facts.querySelectorAll('[data-part="source"]')].map((c) => c.textContent)).toEqual(['Model', 'Model', 'Model']);
    fireEvent.change(within(facts as HTMLElement).getByLabelText('EBITDAR'), { target: { value: '4100' } });
    expect(facts.querySelector('[data-fact="ebitdar"] [data-part="source"]')!.textContent).toBe('Set');
    fireEvent.click(stepBtn(steps, 'Settings'));
    await t.until(() => expect(t.main().querySelector('[data-part="settings"]')).toBeTruthy());
    fireEvent.click(t.main().querySelector<HTMLButtonElement>('[data-part="run"]')!);
    await waitFor(() => expect(t.served.quick).toHaveLength(1));
    expect((t.served.quick[0] as { spec: { params: unknown } }).spec.params).toEqual({ data: { source: 'sample' }, covenant: { ebitdar: 4100 } });
  });

  it('Plan shows the cash row, the leverage line and the lease payments not in the plan; Include in plan writes it and says nothing of net', async () => {
    withRun();
    const t = await mount();
    const steps = await openSlb(t);
    fireEvent.click(stepBtn(steps, 'Plan'));
    await t.until(() => expect(t.main().querySelector('[data-part="handoff"]')).toBeTruthy());
    expect(t.main().querySelector('[data-part="plan"] [data-part="hero"]')!.textContent).toBe('Cash +$38.0M');
    const row = t.main().querySelector('[data-lever="SLB"]')!;
    expect(row.textContent).toContain('$300M');
    expect(row.textContent).toContain('$338M');
    expect(t.main().querySelector('[data-part="leverage-line"]')!.textContent).toBe('Leverage 5.83× → 5.80×');
    expect(t.main().querySelector('[data-part="lease-warn"]')!.textContent).toBe('Lease payments $3.1M/yr · not in the plan');
    expect(t.main().querySelector('[data-part="net-line"]')).toBeNull();
    fireEvent.click(update(t));
    await waitFor(() => expect(t.served.participation).toHaveLength(1));
    expect(t.served.participation[0]).toMatchObject({ study: 'slb', on: true });
    await t.until(() => expect(footerAction(t).textContent).toBe('Remove from plan'));
    expect(t.main().querySelector('[data-part="net"]')).toBeNull();
  });

  it('the leverage gauge draws the cap marker only when a cap is set, and warns when the plan ends over it', () => {
    const none = render(<Leverage before={2.5} after={2.4} cap={null} />);
    expect(none.container.querySelector('[data-mark="cap"]')).toBeNull();
    expect(none.container.querySelector('[data-part="gauge"]')!.getAttribute('data-tone')).toBe('pos');
    none.unmount();
    const capped = render(<Leverage before={2.5} after={2.4} cap={2} />);
    expect(capped.container.querySelector('[data-mark="cap"]')).toBeTruthy();
    expect(capped.container.querySelector('[data-part="gauge"]')!.getAttribute('data-tone')).toBe('warn');
  });

  it('with no register the data step offers Use sample, which runs on the sample', async () => {
    const t = await mount();
    const steps = await openSlb(t);
    fireEvent.click(stepBtn(steps, 'Data'));
    const use = await t.until(() => expect(t.main().querySelector('[data-part="use-sample"]')).toBeTruthy()).then(() => t.main().querySelector<HTMLButtonElement>('[data-part="use-sample"]')!);
    fireEvent.click(use);
    await t.until(() => expect(t.main().querySelector('[data-part="settings"]')).toBeTruthy());
    fireEvent.click(t.main().querySelector<HTMLButtonElement>('[data-part="run"]')!);
    await waitFor(() => expect(t.served.quick).toHaveLength(1));
    expect((t.served.quick[0] as { spec: { params: unknown } }).spec.params).toEqual({ data: { source: 'sample' } });
  });
});

describe('LOC-24: the footprint study', () => {
  const at = '2026-12-01T00:00:00.000Z';
  const withRun = () => {
    const base = studiesRouteFixtures.studiesView.response;
    VIEW = { ...base, tiles: base.tiles.map((x) => (x.study === 'loc' ? { ...x, run: { runId: 'run-loc-1', at, status: 'done' as const, sample: false, headline: { value: 8, unit: '$M/yr', label: 'Run-rate' }, stale: false } } : x)) };
  };
  const openLoc = async (t: Mounted) => {
    await tiles(t);
    fireEvent.click(within(tile(t, 'loc')).getByRole('button', { name: /^Open/ }));
    return within(t.main()).findByRole('list', { name: 'Study steps' });
  };
  const stepBtn = (steps: HTMLElement, name: string) => within(steps).getByRole('button', { name });

  it('has no Add data button on its tile: the model is the data', async () => {
    const t = await mount();
    await tiles(t);
    expect(within(tile(t, 'loc')).queryByRole('button', { name: /Add data/ })).toBeNull();
  });

  it('Today: the heads from the model as one stacked bar, a bar per family, and the first step is named Today', async () => {
    const t = await mount();
    const steps = await openLoc(t);
    expect(stepBtn(steps, 'Today')).toBeTruthy();
    await t.until(() => expect(t.main().querySelector('[data-part="today"]')).toBeTruthy());
    expect(t.main().querySelector('[data-part="total"]')!.textContent).toBe('1,215heads');
    expect(t.main().querySelectorAll('.gp-fp-stack')).toHaveLength(2);
    expect(t.main().querySelectorAll('[data-part="families"] li')).toHaveLength(1);
    expect(t.main().querySelector('.gp-st-data')).toBeNull();
  });

  it('opens at the result: the saving as the one hero, bars by location, and three tiles', async () => {
    withRun();
    const t = await mount();
    await openLoc(t);
    await t.until(() => expect(t.main().querySelector('[data-part="result"]')).toBeTruthy());
    expect(t.main().querySelector('[data-part="hero"]')!.textContent).toBe('Save $8.0M/yr');
    expect(t.main().querySelector('[data-part="sub"]')!.textContent).toBe('5-yr total $46.0M · NPV $33.0M');
    // today plus two years, two locations
    expect(t.main().querySelectorAll('rect.gp-monthly-bar')).toHaveLength(6);
    expect([...t.main().querySelectorAll('[data-part="legend"] li')].map((l) => l.textContent)).toEqual(['US', 'IN']);
    expect([...t.main().querySelectorAll('[data-kpi]')].map((k) => k.getAttribute('data-kpi'))).toEqual(['gcc', 'year1', 'binding']);
    expect(t.main().querySelector('[data-part="gcc-path"]')!.textContent).toBe('+120+8000−10');
    expect(t.main().querySelector('[data-kpi="year1"] strong')!.textContent).toBe('$3.2M');
    expect(t.main().querySelector('[data-kpi="binding"] strong')!.textContent).toBe('Talent · India GCC');
  });

  it('settings: the horizon, a location chip and the cap are sent, nothing else; the home location cannot be removed', async () => {
    withRun();
    const t = await mount();
    const steps = await openLoc(t);
    fireEvent.click(stepBtn(steps, 'Settings'));
    await t.until(() => expect(t.main().querySelector('[data-part="locations"] button')).toBeTruthy());
    const set = t.main().querySelector<HTMLElement>('[data-part="settings"]')!;
    fireEvent.click(within(set).getByRole('button', { name: '3' }));
    fireEvent.click(set.querySelector<HTMLButtonElement>('[data-loc="us"]')!);
    expect(set.querySelector('[data-loc="us"]')!.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(set.querySelector<HTMLButtonElement>('[data-loc="in_gcc"]')!);
    expect(set.querySelector('[data-loc="in_gcc"]')!.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(within(set).getByRole('button', { name: 'Max per location down' }));
    fireEvent.click(set.querySelector<HTMLButtonElement>('[data-part="run"]')!);
    await waitFor(() => expect(t.served.quick).toHaveLength(1));
    const body = t.served.quick[0] as { spec: { problem: string; params: Record<string, unknown> } };
    expect(body.spec.problem).toBe('location_plan');
    expect(body.spec.params).toEqual({ horizon: 3, locations: ['us'], concentrationCap: 0.45 });
    await t.until(() => expect(t.main().querySelector('[data-part="result"]')).toBeTruthy());
  });

  it('Check staffing is locked until the study is in the plan, then starts the capacity-aware wave plan on the plan', async () => {
    withRun();
    const t = await mount();
    const steps = await openLoc(t);
    fireEvent.click(stepBtn(steps, 'Plan'));
    await t.until(() => expect(t.main().querySelector('[data-part="handoff"]')).toBeTruthy());
    const row = t.main().querySelector('[data-lever="L05"]')!;
    expect(row.textContent).toContain('1.5% → 0.8% of spend');
    expect(t.main().querySelector('[data-part="unmapped"]')!.textContent).toContain('Moves to Poland stay in the study');
    const check = () => t.main().querySelector<HTMLButtonElement>('[data-part="check-staffing"]')!;
    // hidden until the plan is updated, then it becomes the footer primary
    expect(check()).toBeNull();
    fireEvent.click(update(t));
    await waitFor(() => expect(t.served.participation).toHaveLength(1));
    await t.until(() => expect(check()).toBeTruthy());
    expect(check().disabled).toBe(false);
    fireEvent.click(check());
    await waitFor(() => expect(t.served.starts).toHaveLength(1));
    expect(t.served.starts[0]).toEqual({ scenarioId: 'sc-custom-c', spec: { problem: 'wave_plan', params: { useCapacity: true } }, save: false });
  });

  it('has no serious or critical accessibility violation on Today, Settings, Result and Plan', async () => {
    withRun();
    const t = await mount();
    const steps = await openLoc(t);
    const bad = async () => (await axe.run(t.main(), { rules: { 'color-contrast': { enabled: false } } })).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
    await t.until(() => expect(t.main().querySelector('[data-part="result"]')).toBeTruthy());
    expect(await bad()).toEqual([]);
    fireEvent.click(stepBtn(steps, 'Today'));
    await t.until(() => expect(t.main().querySelector('[data-part="today"]')).toBeTruthy());
    expect(await bad()).toEqual([]);
    fireEvent.click(stepBtn(steps, 'Settings'));
    await t.until(() => expect(t.main().querySelector('[data-part="locations"] button')).toBeTruthy());
    t.main().querySelector<HTMLDetailsElement>('.gp-dv-more')!.open = true;
    expect(await bad()).toEqual([]);
    fireEvent.click(stepBtn(steps, 'Plan'));
    await t.until(() => expect(t.main().querySelector('[data-part="handoff"]')).toBeTruthy());
    expect(await bad()).toEqual([]);
  });
});

describe('UAT-10: data step, plan switch and upload', () => {
  const part = (state: 'off' | 'on' | 'out_of_date' | 'moved', on = state === 'on' || state === 'out_of_date') => ({ on, state, appliedRunId: on ? 'run-dev-1' : null, runId: null });
  const withDev = (extra: Record<string, unknown>) => {
    const base = studiesRouteFixtures.studiesView.response;
    VIEW = { ...base, tiles: base.tiles.map((x) => (x.study === 'dev' ? { ...x, ...extra } : x)) };
  };
  const toggle = (t: Mounted, name = 'Devices') => within(t.main()).getByRole('switch', { name: `${name} in plan` }) as HTMLButtonElement;
  const openData = async (t: Mounted) => {
    await tiles(t);
    fireEvent.click(within(tile(t, 'dev')).getByRole('button', { name: /^Open/ }));
    const steps = await within(t.main()).findByRole('list', { name: 'Study steps' });
    fireEvent.click(within(steps).getByRole('button', { name: 'Data' }));
    await t.until(() => expect(t.main().querySelector('[data-part="groups"]')).toBeTruthy());
  };
  const upload = async (t: Mounted) => {
    fireEvent.click(t.main().querySelector<HTMLButtonElement>('[data-part="upload"]')!);
    const sheet = await screen.findByRole('dialog', { name: 'Upload Excel' });
    fireEvent.change(within(sheet).getByLabelText('Choose file', { selector: 'input' }), { target: { files: [new File(['x'], 'devices.xlsx')] } });
    await waitFor(() => expect(sheet.querySelector('[data-part="delta"]')).toBeTruthy(), { timeout: 4000 });
    return sheet;
  };

  it('each card shows its units and tie, and a switch that is off unless tier 2 says on', async () => {
    const t = await mount();
    await tiles(t);
    await t.until(() => expect(tile(t, 'dev').querySelector('[data-part="units"]')!.textContent).toBe('4,594 Units'));
    expect(tile(t, 'dev').querySelector('[data-part="tie-mark"]')!.getAttribute('data-tie')).toBe('ties');
    expect(within(t.main()).getAllByRole('switch')).toHaveLength(5);
    expect(toggle(t).getAttribute('aria-checked')).toBe('false');
  });

  it('the switch asks tier 2 to put the study in, and to take it out', async () => {
    withDev({ participation: part('on') });
    const t = await mount();
    await tiles(t);
    expect(toggle(t).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggle(t));
    await waitFor(() => expect(t.served.participation).toHaveLength(1));
    expect(t.served.participation[0]).toMatchObject({ study: 'dev', on: false, scenarioId: PRESET_C });
    fireEvent.click(toggle(t, 'Network'));
    await waitFor(() => expect(t.served.participation).toHaveLength(2));
    expect(t.served.participation[1]).toMatchObject({ study: 'tel', on: true });
  });

  for (const status of [200, 202] as const) {
    it(`a queued run (HTTP ${status}) spins, waits for the run and asks again`, async () => {
      QUEUE_FIRST = status;
      withDev({ participation: { ...part('off'), runId: 'run-dev-queued' }, run: null });
      const t = await mount();
      await tiles(t);
      fireEvent.click(toggle(t));
      await t.until(() => expect(tile(t, 'dev').querySelector('.gp-sd-spin')).toBeTruthy());
      expect(toggle(t).disabled).toBe(true);
      await t.until(() => expect(t.served.participation).toHaveLength(2), 4000);
      expect(t.served.participation[1]).toMatchObject({ study: 'dev', on: true });
      await t.until(() => expect(toggle(t).disabled).toBe(false));
    });
  }

  it('including on a locked preset follows the draft tier 2 forked: the study stays open and the next call is on the draft', async () => {
    const t = await mount('owner', 200, true);
    await tiles(t);
    fireEvent.click(within(tile(t, 'dev')).getByRole('button', { name: /^Open/ }));
    const steps = await within(t.main()).findByRole('list', { name: 'Study steps' });
    fireEvent.click(planBtn(steps));
    await t.until(() => expect(update(t)).toBeTruthy());
    withDev({ participation: part('on') });
    fireEvent.click(update(t));
    await t.until(() => expect(t.router.state.location.pathname).toContain('sc-custom-c'));
    await t.until(() => expect(footerAction(t).textContent).toBe('Remove from plan'));
    expect(t.main().querySelector('.gp-st-screen')!.getAttribute('data-step')).toBe('plan');
    fireEvent.click(footerAction(t));
    await waitFor(() => expect(t.served.participation).toHaveLength(2));
    expect(t.served.participation[1]).toMatchObject({ on: false, scenarioId: 'sc-custom-c' });
  });

  it('ties within 0.05% of the model, not further', () => {
    const base = DATA_VIEW.reconcile as StudyReconcile;
    expect(tieState({ ...base, covered: 0.9996, remainder: 0.01 })).toBe('ties');
    expect(tieState({ ...base, covered: 0.999, remainder: 0.04 })).toBe('partial');
    expect(tieState({ ...base, covered: 1.002, remainder: -0.04 })).toBe('over');
    expect(tieState({ ...base, model: null, remainder: null, covered: null })).toBe('none');
    expect(tieState({ ...base, internal: { groups: 1, total: 2, ok: false } })).toBe('broken');
  });

  it('a 409 on the switch is one line on the card', async () => {
    const t = await mount('owner', 409);
    await tiles(t);
    fireEvent.click(toggle(t));
    await t.until(() => expect(within(tile(t, 'dev')).getByRole('alert').textContent).toContain('plan moved'));
  });

  it('out of date offers Refresh; changed by hand offers Remove study values; a viewer cannot switch', async () => {
    withDev({ participation: part('out_of_date') });
    const t = await mount();
    await tiles(t);
    fireEvent.click(within(tile(t, 'dev')).getByRole('button', { name: 'Refresh Devices' }));
    await waitFor(() => expect(t.served.participation[0]).toMatchObject({ on: true }));
    cleanup();
    withDev({ participation: part('moved') });
    const m = await mount();
    await tiles(m);
    expect(tile(m, 'dev').querySelector('[data-part="by-hand"]')!.textContent).toContain('Changed by hand');
    fireEvent.click(tile(m, 'dev').querySelector<HTMLButtonElement>('[data-part="remove-values"]')!);
    await waitFor(() => expect(m.served.participation[0]).toMatchObject({ on: false }));
    cleanup();
    const v = await mount('viewer');
    await tiles(v);
    await v.until(() => expect(toggle(v).disabled).toBe(true));
    expect(toggle(v).title).toBe('Editors can change this');
  });

  it('shows the totals, the tie with its spec id and the groups tier 2 sent, and downloads the Excel', async () => {
    const create = vi.fn(() => 'blob:x');
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const t = await mount('viewer');
    await openData(t);
    expect([...t.main().querySelectorAll('[data-tile]')].map((e) => e.querySelector('strong')!.textContent)).toEqual(['4,594', '$3.3M', '$21.6M']);
    const tie = t.main().querySelector('[data-part="tie"]')!;
    expect(tie.getAttribute('data-tie')).toBe('ties');
    expect(tie.textContent).toContain('Ties to End-user');
    expect(tie.querySelector('code')!.textContent).toBe('lv.euc');
    expect(t.main().querySelector('[data-group="laptop"]')!.textContent).toContain('Dell Latitude 5440');
    expect(t.main().querySelector('.gp-st-bar [data-part="data-source"]')!.textContent).toBe('Sample');
    expect(t.main().querySelector('[data-part="shared"]')!.textContent).toContain('Shared with Leaseback');
    fireEvent.click(within(t.main().querySelector<HTMLElement>('[data-group="laptop"]')!).getByRole('button', { name: /Laptop/ }));
    expect(t.main().querySelector('[data-group="laptop"]')!.textContent).not.toContain('Dell Latitude 5440');
    expect(t.main().querySelector<HTMLButtonElement>('[data-part="upload"]')!.disabled).toBe(true);
    fireEvent.click(t.main().querySelector<HTMLButtonElement>('[data-part="excel"]')!);
    await t.until(() => expect(create).toHaveBeenCalled());
    expect(t.served.workbooks).toEqual(['dev']);
    const r = await axe.run(t.main(), { rules: { 'color-contrast': { enabled: false } } });
    expect(r.violations.filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => `${x.id}: ${x.help}`)).toEqual([]);
  });

  it('upload shows the delta; Apply and re-run runs a study that is off and leaves the plan alone', async () => {
    const ready = studiesRouteFixtures.studyImportGet.response;
    IMPORT = { ...ready, delta: { ...ready.delta, reconcile: { ...ready.delta!.reconcile, after: { ...ready.delta!.reconcile.after, covered: 1.014 } } } };
    const t = await mount();
    await openData(t);
    const sheet = await upload(t);
    expect(sheet.querySelector('[data-field="added"]')!.textContent).toBe('+ 1 added');
    expect(sheet.querySelector('[data-part="delta-tiles"]')!.textContent).toContain('4,594 → 4,700');
    expect(sheet.querySelector('[data-part="delta-tie"]')!.getAttribute('data-tie')).toBe('over');
    expect(sheet.querySelector('[data-part="also"]')!.textContent).toContain('Also changes Leaseback');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Apply and re-run' }));
    await t.until(() => expect(sheet.querySelector('[data-part="done"]')?.getAttribute('data-rerun')).toBe('done'));
    expect(t.served.studyApplies).toEqual([{ study: 'dev', id: 'inv-2' }]);
    expect(t.served.quick).toHaveLength(1);
    expect((t.served.quick[0] as { spec: unknown }).spec).toEqual({ problem: 'device_lifecycle', params: { data: { source: 'tenant' } } });
    expect(t.served.participation).toHaveLength(0);
    expect(t.served.discards).toBe(0);
  });

  it('Apply and re-run on a study in the plan re-applies it through the switch call', async () => {
    withDev({ participation: part('on') });
    const t = await mount();
    await openData(t);
    const sheet = await upload(t);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Apply and re-run' }));
    await t.until(() => expect(sheet.querySelector('[data-part="done"]')?.getAttribute('data-rerun')).toBe('planned'));
    expect(t.served.participation).toEqual([expect.objectContaining({ study: 'dev', on: true })]);
    expect(t.served.quick).toHaveLength(0);
  });

  it('a file that cannot be used says which columns are missing; closing discards it', async () => {
    IMPORT = { ...studiesRouteFixtures.studyImportGet.response, status: 'failed', delta: null, missing: ['Class'], error: { title: 'Columns missing', detail: 'Use the downloaded sheet' } };
    const t = await mount();
    await openData(t);
    fireEvent.click(t.main().querySelector<HTMLButtonElement>('[data-part="upload"]')!);
    const sheet = await screen.findByRole('dialog', { name: 'Upload Excel' });
    fireEvent.change(within(sheet).getByLabelText('Choose file', { selector: 'input' }), { target: { files: [new File(['x'], 'bad.xlsx')] } });
    await waitFor(() => expect(sheet.querySelector('[data-part="failed"]')).toBeTruthy(), { timeout: 4000 });
    expect(sheet.textContent).toContain('Missing: Class');
    expect(within(sheet).getByRole('button', { name: 'Apply and re-run' })).toHaveProperty('disabled', true);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Upload Excel' })).toBeNull());
    await t.until(() => expect(t.served.discards).toBe(1));
  });

  it('a run takes its source from tier 2, not from an earlier "Use sample"', async () => {
    setDeviceSource('sample');
    withDev({ source: 'tenant' });
    const t = await mount();
    await tiles(t);
    fireEvent.click(within(tile(t, 'dev')).getByRole('button', { name: /^Open/ }));
    const steps = await within(t.main()).findByRole('list', { name: 'Study steps' });
    fireEvent.click(within(steps).getByRole('button', { name: 'Settings' }));
    await t.until(() => expect(t.main().querySelector('[data-part="run"]')).toBeTruthy());
    fireEvent.click(t.main().querySelector<HTMLButtonElement>('[data-part="run"]')!);
    await waitFor(() => expect(t.served.quick).toHaveLength(1));
    expect((t.served.quick[0] as { spec: { params: unknown } }).spec.params).toEqual({ data: { source: 'tenant' } });
  });
});
