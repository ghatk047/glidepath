// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ScenarioId, TenantSlug, apiRoutes, journalRoutes, type JournalRun, type MembershipRole } from '@glidepath/api-contract';
import { coreRouteFixtures, createMockSession, journalRouteFixtures, presetSnapshot, specFixtures } from '@glidepath/api-contract/testing';
import { DataProvider, createDataClient, createServerState } from '../../data';
import { GlobalLayout } from '../../global/shell';
import { createSessionClient } from '../../session';
import { Journal } from './index';
import { stamp } from './format';

const BASE = 'http://tier2.test';
const fx = coreRouteFixtures;
const tenant = TenantSlug.parse(specFixtures.tenant);
const PRESET_C = ScenarioId.parse(presetSnapshot('C').scenarioId);
const fj = journalRouteFixtures;

const RUN_B = fj.journalList.response.runs[0] as unknown as JournalRun;
const RUN_A = { ...fj.journalCompare.response.a, createdAt: '2026-12-03T10:00:00.000Z' } as unknown as JournalRun;
const RUN_OTHER: JournalRun = {
  ...RUN_B,
  id: 'run-9' as JournalRun['id'],
  kind: 'solver',
  note: 'Solver pick',
  author: { id: 'u-2', name: 'Sam Editor' },
  createdAt: '2026-12-02T09:00:00.000Z',
} as JournalRun;
const RUNS = [RUN_B, RUN_A, RUN_OTHER];

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => server.close());

interface Served {
  lists: URLSearchParams[];
  compares: URLSearchParams[];
  restores: string[];
  saves: unknown[];
}

function serve(role: MembershipRole = 'editor'): Served {
  const served: Served = { lists: [], compares: [], restores: [], saves: [] };
  server.use(
    http.get(`${BASE}${apiRoutes.me.path}`, () => HttpResponse.json(fx.me.response)),
    http.get(`${BASE}${apiRoutes.tenants.path}`, () =>
      HttpResponse.json({ tenants: [{ ...fx.tenants.response.tenants[0]!, slug: tenant, role }] }),
    ),
    http.get(`${BASE}${apiRoutes.bundle.path}`, () => HttpResponse.json(specFixtures.bundle)),
    http.get(`${BASE}${apiRoutes.members.path}`, () => HttpResponse.json(specFixtures.members)),
    http.get(`${BASE}${apiRoutes.scenarios.path}`, () => HttpResponse.json({ scenarios: specFixtures.scenarios.scenarios })),
    http.get(`${BASE}${apiRoutes.scenarioInputs.path}`, ({ params }) =>
      HttpResponse.json({ scenarioId: String(params['id']), version: 0, inputs: [], overrides: [] }),
    ),
    http.get(`${BASE}${apiRoutes.scenarioCalc.path}`, ({ params }) =>
      HttpResponse.json({ ...fx.scenarioCalc.response, scenarioId: String(params['id']) }),
    ),
    http.get(`${BASE}${apiRoutes.changesetHistory.path}`, ({ params }) =>
      HttpResponse.json({ scenarioId: String(params['id']), changesets: [], nextCursor: null }),
    ),
    http.get(`${BASE}${journalRoutes.journalList.path}`, ({ request }) => {
      const sp = new URL(request.url).searchParams;
      served.lists.push(sp);
      const q = sp.get('q')?.toLowerCase();
      const runs = RUNS.filter(
        (r) =>
          (!sp.get('kind') || r.kind === sp.get('kind')) &&
          (!sp.get('user') || r.author?.id === sp.get('user')) &&
          (!q || (r.note ?? '').toLowerCase().includes(q)),
      );
      return HttpResponse.json({ runs, nextCursor: null });
    }),
    http.get(`${BASE}${journalRoutes.journalInsights.path}`, () => HttpResponse.json(fj.journalInsights.response)),
    http.get(`${BASE}${journalRoutes.journalCompare.path}`, ({ request }) => {
      served.compares.push(new URL(request.url).searchParams);
      return HttpResponse.json(fj.journalCompare.response);
    }),
    http.post(`${BASE}${journalRoutes.journalRestore.path}`, ({ params }) => {
      served.restores.push(String(params['runId']));
      return HttpResponse.json(fj.journalRestore.response, { status: 201 });
    }),
    http.post(`${BASE}${journalRoutes.runSave.path}`, async ({ request }) => {
      served.saves.push(await request.json());
      return HttpResponse.json(fj.runSave.response, { status: 201 });
    }),
  );
  return served;
}

async function mount(role?: MembershipRole) {
  const served = serve(role);
  const mock = createMockSession({ views: [] });
  const frames: (() => void)[] = [];
  const session = createSessionClient({
    tenant,
    scenario: PRESET_C,
    origin: 'ws://localhost:8080',
    connect: mock.connect,
    requestFrame: (cb) => void frames.push(cb),
    random: () => 0,
  });
  function Screen() {
    return (
      <GlobalLayout tenant={tenant} scenarioId={PRESET_C} module="journal" session={session} glass={{ frameSampling: false }}>
        <Journal searchDelayMs={0} />
      </GlobalLayout>
    );
  }
  const rootRoute = createRootRoute({ component: Outlet });
  const moduleRoute = createRoute({ getParentRoute: () => rootRoute, path: '$tenant/$scenario/$module', component: Screen });
  const router = createRouter({
    routeTree: rootRoute.addChildren([moduleRoute]),
    history: createMemoryHistory({ initialEntries: [`/${tenant}/${PRESET_C}/journal`] }),
  });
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
  const main = () => screen.getByRole('main', { name: 'Decision journal' });
  const rowOf = (id: string) => main().querySelector(`li[data-run="${id}"]`) as HTMLElement;
  return { served, until, main, rowOf };
}
type Mounted = Awaited<ReturnType<typeof mount>>;
const ready = (t: Mounted) => t.until(() => expect(t.rowOf(RUN_B.id)).toBeTruthy());
const last = (t: Mounted) => t.served.lists.at(-1)!;

describe('MUS-03: journal screen', () => {
  it('lists runs newest first with who, when, scenario, note and a headline chip', async () => {
    const t = await mount();
    await ready(t);
    const order = [...t.main().querySelectorAll('li[data-run]')].map((li) => li.getAttribute('data-run'));
    expect(order).toEqual(RUNS.map((r) => r.id));
    const r = t.rowOf(RUN_B.id);
    expect(r.textContent).toContain(RUN_B.author!.name);
    expect(r.textContent).toContain(stamp(RUN_B.createdAt));
    expect(r.textContent).toContain(RUN_B.scenarioLabel);
    expect(r.textContent).toContain(RUN_B.note!);
    expect(within(r).getByTestId('journal-headline')).toBeTruthy();
    expect([...t.served.lists[0]!.keys()]).toEqual([]);
  });

  it('shows the insights strip: most challenged, never-used levers, drift sparkline', async () => {
    const t = await mount();
    await ready(t);
    const strip = await screen.findByTestId('journal-insights');
    const ins = fj.journalInsights.response;
    expect(strip.textContent).toContain(ins.challenged[0]!.label);
    expect(strip.textContent).toContain(ins.unusedLevers[0]!.label);
    expect(within(strip).getByTestId('journal-spark')).toBeTruthy();
  });

  it('sends the kind chip, the person and the debounced search to tier 2', async () => {
    const t = await mount();
    await ready(t);
    fireEvent.click(within(t.main()).getByRole('button', { name: 'Solver' }));
    await t.until(() => expect(last(t).get('kind')).toBe('solver'));
    await t.until(() => expect(t.main().querySelectorAll('li[data-run]')).toHaveLength(1));
    fireEvent.click(within(t.main()).getByRole('button', { name: 'All' }));
    fireEvent.change(within(t.main()).getByRole('searchbox', { name: 'Search the journal' }), { target: { value: 'board' } });
    await t.until(() => {
      expect(last(t).get('q')).toBe('board');
      expect(last(t).has('kind')).toBe(false);
      expect(t.rowOf(RUN_B.id)).toBeTruthy();
      expect(t.rowOf(RUN_OTHER.id)).toBeFalsy();
    });
  });

  it('compares two selected runs, older first, and shows input and headline diffs', async () => {
    const t = await mount();
    await ready(t);
    fireEvent.click(within(t.rowOf(RUN_B.id)).getByRole('checkbox'));
    fireEvent.click(within(t.rowOf(RUN_A.id)).getByRole('checkbox'));
    await t.until(() => expect(t.served.compares).toHaveLength(1));
    expect(t.served.compares[0]!.get('a')).toBe(RUN_A.id);
    expect(t.served.compares[0]!.get('b')).toBe(RUN_B.id);
    const panel = await screen.findByTestId('journal-compare');
    const c = fj.journalCompare.response;
    expect(panel.textContent).toContain(c.headline[0]!.label);
    expect(panel.textContent).toContain(c.inputs[0]!.label);
  });

  it('restores a run as my draft and tells tier 2 which run', async () => {
    const t = await mount();
    await ready(t);
    fireEvent.click(within(t.rowOf(RUN_A.id)).getByRole('checkbox'));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore as my draft' }));
    await t.until(() => expect(t.served.restores).toEqual([RUN_A.id]));
  });

  it('hides restore from a viewer (read only)', async () => {
    const t = await mount('viewer');
    await ready(t);
    fireEvent.click(within(t.rowOf(RUN_A.id)).getByRole('checkbox'));
    await t.until(() => expect(screen.getByTestId('journal-side')).toBeTruthy());
    const btn = screen.queryByRole('button', { name: 'Restore as my draft' });
    expect(btn === null || (btn as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('MUS-03: Save run in the top bar', () => {
  it('opens a note field and posts the note', async () => {
    const t = await mount();
    await ready(t);
    fireEvent.click(screen.getByRole('button', { name: 'Save run' }));
    fireEvent.change(screen.getByLabelText('Run note'), { target: { value: 'Before the board call' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await t.until(() => expect(t.served.saves).toEqual([{ note: 'Before the board call' }]));
  });
});
