// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import axe from 'axe-core';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  ScenarioId,
  TenantSlug,
  WS_PROTOCOL_VERSION,
  apiRoutes,
  type BuilderSaveRequest,
  type MembershipRole,
  type Scenario,
  type SolverRunRequest,
} from '@glidepath/api-contract';
import {
  builderRouteFixtures,
  coreRouteFixtures,
  createMockSession,
  presetSnapshot,
  solverProblemFixtures,
  solverRunFixtures,
  specFixtures,
} from '@glidepath/api-contract/testing';
import { fmt } from '@glidepath/ui/format';
import { DataProvider, createDataClient, createServerState } from '../../data';
import { GlobalLayout } from '../../global/shell';
import { createSessionClient } from '../../session';
import { Quant } from './index';
import { TAPE_ROWS } from './useTrace';

// ---------------------------------------------------------------------------------------------
// Fixtures: the contract's cvar_frontier and sobol results (QNT-02/03), on preset C. Every expected number is read
// from these bodies, never typed in an assertion.
// ---------------------------------------------------------------------------------------------

const BASE = 'http://tier2.test';
const fx = coreRouteFixtures;
const tenant = TenantSlug.parse(specFixtures.tenant);
const C = presetSnapshot('C');
const PRESET_C = ScenarioId.parse(C.scenarioId);
const presets = specFixtures.scenarios.scenarios as unknown as Scenario[];
const leverMembers = specFixtures.members.dimensions['lever']!;
const leverLabel = (key: string) => leverMembers.find((m) => m.key === key)!.label;

type Problem = 'cvar_frontier' | 'sobol' | 'robust_plan' | 'confidence';
const FRONTIER = solverProblemFixtures.cvar_frontier.result.detail;
const SOBOL = solverProblemFixtures.sobol.result.detail;
const BAD_YEAR = solverProblemFixtures.robust_plan.result.detail;
const CONFIDENCE = solverProblemFixtures.confidence.result.detail;
// RMO-11: tier 2's worst-case families and a worst-case answer, as test data (every shown figure is read back from these).
const ROBUST_SET = {
  atOnce: 2,
  families: [
    { id: 'rates', label: 'Rates', unit: '%', lo: 0.85, hi: 1.15, symmetric: true, bounds: { lo: 0, hi: 0.5, step: 0.05 }, reach: 0.15, text: '±15%' },
    { id: 'delays', label: 'Delays', unit: 'mo', lo: 0, hi: 3, symmetric: false, bounds: { lo: 0, hi: 9, step: 1 }, reach: 3, text: '+3 mo' },
  ],
};
const WORST_CASE = {
  families: ROBUST_SET.families,
  atOnce: 2,
  points: 34,
  checked: 18,
  plan: { worst: 74.4, average: 131.9, nominal: 142.5 },
  current: { worst: 58.7, average: 109.7, nominal: 119.3 },
  badYear: null,
  worstPoint: [{ id: 'delays', label: 'Delays', at: 3, text: 'Delays +3 mo' }],
  worstGain: 15.7,
  priceOfSafety: -23.2,
};
const WORST_DETAIL = { ...BAD_YEAR, mode: 'worst_case', sentence: 'Worst case $74M (today $59M).', scenarios: 34, mix: { L01: 0.5, L09: 1 }, worstCase: WORST_CASE };
const worstRun = (extra: Record<string, unknown> = {}, wc: Record<string, unknown> = {}) => ({
  ...runOf('robust_plan', {
    spec: { problem: 'robust_plan', params: { mode: 'worst_case' } },
    result: { ...solverProblemFixtures.robust_plan.result, detail: { ...WORST_DETAIL, worstCase: { ...WORST_CASE, ...wc } } },
    ...extra,
  }),
});
const runOf = (problem: Problem, extra: Record<string, unknown> = {}) => ({
  ...solverRunFixtures[problem],
  scenarioId: PRESET_C,
  ...extra,
});
const queued = (problem: Problem, id: string) =>
  runOf(problem, { id, status: 'queued', progress: 0, result: null, spec: { problem, params: {} } });

const savedScenario = (id: string, label: string): Scenario =>
  ({
    ...builderRouteFixtures.builderSave.response.scenario,
    id,
    key: id,
    label,
    shortLabel: label,
    parentId: PRESET_C,
    modelVersionId: specFixtures.modelVersion.id,
  }) as unknown as Scenario;

// ---------------------------------------------------------------------------------------------
// tier 2 double (msw) + the contract's mock session (the fake WS that carries `job` messages)
// ---------------------------------------------------------------------------------------------

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => server.close());

interface ServeOpts {
  role?: MembershipRole;
  /** The look-up's run per problem (absent = none). */
  lookup?: Partial<Record<Problem, object>>;
  current?: boolean;
  /** What `POST /solver-runs` answers (default: a queued run per problem). */
  start?: (body: SolverRunRequest) => object;
  /** What `GET /solver-runs/:id` answers. */
  get?: (id: string) => object;
  /** Hold the look-ups until released. */
  holdLookup?: Promise<void>;
  /** RMO-11: the look-up's worst-case plan (the look-up that names `mode: worst_case`). */
  lookupWorst?: object;
}
interface Served {
  lookups: { problem: string | null; params: string | null; scenarioId: string | null }[];
  starts: SolverRunRequest[];
  cancels: string[];
  saves: BuilderSaveRequest[];
  applies: string[];
  /** Labels of each `GET /scenarios` answer, in order (what the shell's list holds). */
  scenarioReads: string[][];
}

function serve(opts: ServeOpts = {}): Served {
  const served: Served = { lookups: [], starts: [], cancels: [], saves: [], applies: [], scenarioReads: [] };
  let list: Scenario[] = [...presets];
  let n = 0;
  server.use(
    http.get(`${BASE}${apiRoutes.me.path}`, () => HttpResponse.json(fx.me.response)),
    http.get(`${BASE}${apiRoutes.tenants.path}`, () =>
      HttpResponse.json({ tenants: [{ ...fx.tenants.response.tenants[0]!, slug: tenant, role: opts.role ?? 'editor' }] }),
    ),
    http.get(`${BASE}${apiRoutes.bundle.path}`, () => HttpResponse.json(specFixtures.bundle)),
    http.get(`${BASE}${apiRoutes.members.path}`, () => HttpResponse.json(specFixtures.members)),
    http.get(`${BASE}${apiRoutes.scenarios.path}`, () => {
      served.scenarioReads.push(list.map((x) => x.label));
      return HttpResponse.json({ scenarios: list });
    }),
    http.get(`${BASE}${apiRoutes.scenarioInputs.path}`, ({ params }) =>
      HttpResponse.json({ scenarioId: String(params['id']), version: 0, inputs: [], overrides: [] }),
    ),
    http.get(`${BASE}${apiRoutes.scenarioCalc.path}`, ({ params }) =>
      HttpResponse.json({ ...fx.scenarioCalc.response, scenarioId: String(params['id']) }),
    ),
    http.get(`${BASE}${apiRoutes.changesetHistory.path}`, ({ params }) =>
      HttpResponse.json({ scenarioId: String(params['id']), changesets: [], nextCursor: null }),
    ),
    http.get(`${BASE}${apiRoutes.solverRunLookup.path}`, async ({ request }) => {
      const q = new URL(request.url).searchParams;
      const problem = q.get('problem') as Problem | null;
      served.lookups.push({ problem, params: q.get('params'), scenarioId: q.get('scenarioId') });
      if (opts.holdLookup) await opts.holdLookup;
      const worstAsked = (q.get('params') ?? '').includes('worst_case');
      const run = problem === 'robust_plan' && worstAsked ? (opts.lookupWorst ?? null) : problem ? (opts.lookup?.[problem] ?? null) : null;
      return HttpResponse.json({
        run,
        current: run ? (opts.current ?? true) : false,
        trials: null,
        ...(problem === 'confidence' ? { priors: CONFIDENCE.priors } : {}),
      });
    }),
    http.get(`${BASE}${apiRoutes.quantRobustSet.path}`, () => HttpResponse.json(ROBUST_SET)),
    http.post(`${BASE}${apiRoutes.solverRunStart.path}`, async ({ request }) => {
      const body = (await request.json()) as SolverRunRequest;
      served.starts.push(body);
      const problem = body.spec.problem as Problem;
      const answer = opts.start?.(body) ?? queued(problem, `job-${problem}-${++n}`);
      return HttpResponse.json({ ...answer, spec: body.spec }, { status: 201 });
    }),
    http.get(`${BASE}${apiRoutes.solverRunGet.path}`, ({ params }) => {
      const id = String(params['id']);
      return HttpResponse.json(opts.get?.(id) ?? runOf(id.includes('sobol') ? 'sobol' : 'cvar_frontier', { id }));
    }),
    http.delete(`${BASE}${apiRoutes.solverRunCancel.path}`, ({ params }) => {
      const id = String(params['id']);
      served.cancels.push(id);
      return HttpResponse.json({ ...queued('cvar_frontier', id), status: 'running', cancelRequested: true });
    }),
    http.post(`${BASE}/api/t/:tenant/solver-runs/:id/apply`, ({ params }) => {
      served.applies.push(String(params['id']));
      return HttpResponse.json({ changesetId: 'cs-apply-1', scenarioId: 'sc-user-9', forkedFrom: PRESET_C, net: { from: 119.3, to: 125 } });
    }),
    http.post(`${BASE}${apiRoutes.builderSave.path}`, async ({ request }) => {
      const body = (await request.json()) as BuilderSaveRequest;
      served.saves.push(body);
      const scenario = savedScenario('sc-user-9', body.recipe.name);
      list = [...list, scenario];
      return HttpResponse.json({ scenario, changesetId: 'cs-9' }, { status: 201 });
    }),
  );
  return served;
}

async function mount(opts: ServeOpts = {}) {
  const served = serve(opts);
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
  const clock = { t: 0 };
  let ids = 0;
  function Screen() {
    return (
      <GlobalLayout tenant={tenant} scenarioId={PRESET_C} module="quant" session={session} glass={{ frameSampling: false }}>
        <Quant now={() => clock.t} newRequestId={() => `req-${++ids}`} />
      </GlobalLayout>
    );
  }
  const rootRoute = createRootRoute({ component: Outlet });
  const moduleRoute = createRoute({ getParentRoute: () => rootRoute, path: '$tenant/$scenario/$module', component: Screen });
  const router = createRouter({
    routeTree: rootRoute.addChildren([moduleRoute]),
    history: createMemoryHistory({ initialEntries: [`/${tenant}/${PRESET_C}/quant`] }),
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
  /** One `job` message per frame (the store keeps the newest message per job, as the relay sends at most one per poll). */
  const job = async (id: string, fields: Record<string, unknown>) => {
    await mock.replay([{ v: WS_PROTOCOL_VERSION, type: 'job', id, progress: 0.5, note: null, ...fields } as never]);
    await settle();
  };
  const main = () => screen.getByRole('main', { name: 'Quant lab' });
  const panel = (testId: string) => within(main()).getByTestId(testId);
  const bar = () => panel('quant-bar');
  const tapeRows = () => within(panel('quant-tape')).getByRole('list', { name: 'Solver trace' }).querySelectorAll('li.gp-qt-row');
  const stat = (name: string) => panel('quant-tape').querySelector(`[data-stat="${name}"]`)!.textContent;
  const points = () => Array.from(panel('quant-frontier').querySelectorAll<SVGGElement>('[data-part="point"]'));
  return { served, settle, until, job, clock, main, panel, bar, tapeRows, stat, points };
}

type Mounted = Awaited<ReturnType<typeof mount>>;

/** A trace event as tier 2 sends it (QNT-01 shape): test data only. */
const ev = (i: number) => ({
  iter: i,
  objective: 100 + i,
  bestSoFar: 101 + i,
  constraints: [
    { name: 'cvar', value: 10 + i / 10, limit: 18 },
    { name: 'var', value: 8, limit: null },
  ],
  samples: 1000 * i,
  note: `point 1, outer ${i}`,
});
const events = (from: number, n: number) => Array.from({ length: n }, (_, k) => ev(from + k));

const withResults = { lookup: { cvar_frontier: runOf('cvar_frontier'), sobol: runOf('sobol') } };
const runButton = (t: Mounted, name = 'Run frontier') => within(t.bar()).getByRole('button', { name }) as HTMLButtonElement;

// ---------------------------------------------------------------------------------------------

describe('QNT-05: opening state from the look-up', () => {
  it('shows the last frontier and Sobol result tier 2 holds, with their parameters as placeholders', async () => {
    const t = await mount(withResults);
    await t.until(() => expect(t.points()).toHaveLength(FRONTIER.points.length));
    // both look-ups: the scenario on screen, each problem, tier 2's default params (no `params`)
    expect(t.served.lookups.map((l) => l.problem).sort()).toEqual(['cvar_frontier', 'sobol']);
    expect(t.served.lookups.every((l) => l.params === null && l.scenarioId === PRESET_C)).toBe(true);
    expect(t.served.starts).toHaveLength(0);
    // blank fields; tier 2's last values as placeholders
    const input = (name: string) => within(t.bar()).getByRole('textbox', { name }) as HTMLInputElement;
    expect(input('Monte Carlo scenarios').value).toBe('');
    expect(input('Monte Carlo scenarios').placeholder).toBe(String(FRONTIER.scenarios));
    expect(input('Frontier points').placeholder).toBe(String(FRONTIER.points.length));
    expect(input('Tail level alpha').placeholder).toBe(String(FRONTIER.alpha));
    expect(input('Seed').placeholder).toBe(String(FRONTIER.seed));
    // the Sobol panel has its rows too
    await t.until(() => expect(t.panel('quant-sobol').querySelectorAll('[data-input]')).toHaveLength(SOBOL.rows.length));
  });

  it('empty and loading states: skeletons while the look-up runs, one line each when tier 2 holds nothing', async () => {
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    const t = await mount({ holdLookup: hold });
    await t.until(() => expect(t.served.lookups).toHaveLength(2));
    expect(t.panel('quant-frontier').getAttribute('aria-busy')).toBe('true');
    expect(t.panel('quant-sobol').getAttribute('aria-busy')).toBe('true');
    release();
    await t.until(() => {
      expect(t.panel('quant-frontier').textContent).toContain('No frontier yet');
      expect(t.panel('quant-sobol').textContent).toContain('No Sobol run yet');
    });
    expect(t.panel('quant-frontier').getAttribute('aria-busy')).toBeNull();
    expect(t.panel('quant-tape').textContent).toContain('Run a problem to watch the solver work');
    expect(t.tapeRows()).toHaveLength(0);
  });

  it('dims a result computed from earlier inputs', async () => {
    const t = await mount({ ...withResults, current: false });
    await t.until(() => expect(t.points()).toHaveLength(FRONTIER.points.length));
    expect(t.panel('quant-frontier').textContent).toContain('Older inputs');
    expect(t.panel('quant-frontier').querySelector('[data-stale]')).not.toBeNull();
  });
});

describe('QNT-05: run bar', () => {
  it('Run sends only the parameters the user typed, on the scenario on screen, never saving', async () => {
    const t = await mount();
    await t.until(() => expect(runButton(t).disabled).toBe(false));
    fireEvent.click(runButton(t));
    await t.until(() => expect(t.served.starts).toHaveLength(1));
    expect(t.served.starts[0]).toEqual({ scenarioId: PRESET_C, spec: { problem: 'cvar_frontier', params: {} }, save: false });

    // a second run with typed points and seed (after the first ends)
    await t.job('job-cvar_frontier-1', { status: 'done', progress: 1 });
    await t.until(() => expect(runButton(t).disabled).toBe(false));
    fireEvent.change(within(t.bar()).getByRole('textbox', { name: 'Frontier points' }), { target: { value: '6' } });
    fireEvent.change(within(t.bar()).getByRole('textbox', { name: 'Seed' }), { target: { value: '11' } });
    fireEvent.click(runButton(t));
    await t.until(() => expect(t.served.starts).toHaveLength(2));
    expect(t.served.starts[1]).toEqual({
      scenarioId: PRESET_C,
      spec: { problem: 'cvar_frontier', params: { points: 6, seed: 11 } },
      save: false,
    });
  });

  it('a value the contract refuses disables Run and says why', async () => {
    const t = await mount();
    await t.until(() => expect(runButton(t).disabled).toBe(false));
    const alpha = within(t.bar()).getByRole('textbox', { name: 'Tail level alpha' });
    fireEvent.change(alpha, { target: { value: '2' } });
    await t.settle();
    expect(runButton(t).disabled).toBe(true);
    expect(alpha.getAttribute('aria-invalid')).toBe('true');
    within(t.bar()).getByRole('alert');
    fireEvent.change(alpha, { target: { value: 'abc' } });
    await t.settle();
    expect(within(t.bar()).getByRole('alert').textContent).toContain('Enter a number');
    fireEvent.change(alpha, { target: { value: '0.9' } });
    await t.settle();
    expect(runButton(t).disabled).toBe(false);
  });

  it('the Sobol switch shows its own fields and runs sobol', async () => {
    const t = await mount();
    await t.until(() => expect(runButton(t).disabled).toBe(false));
    fireEvent.click(within(t.bar()).getByRole('button', { name: 'Sobol sensitivity' }));
    await t.until(() => within(t.bar()).getByRole('textbox', { name: 'Inputs, top N by swing' }));
    within(t.bar()).getByRole('textbox', { name: 'Base sample size N' });
    expect(within(t.bar()).queryByRole('textbox', { name: 'Frontier points' })).toBeNull();
    fireEvent.change(within(t.bar()).getByRole('textbox', { name: 'Inputs, top N by swing' }), { target: { value: '5' } });
    fireEvent.click(runButton(t, 'Run Sobol'));
    await t.until(() => expect(t.served.starts).toHaveLength(1));
    expect(t.served.starts[0]).toEqual({ scenarioId: PRESET_C, spec: { problem: 'sobol', params: { top: 5 } }, save: false });
  });
});

describe('QNT-05: live run tape', () => {
  it('streams trace rows with the iteration counter, samples, samples/s, sparkline and constraint gauge; rows stay bounded', async () => {
    const t = await mount();
    await t.until(() => expect(runButton(t).disabled).toBe(false));
    t.clock.t = 1000;
    fireEvent.click(runButton(t));
    await t.until(() => expect(t.panel('quant-tape').textContent).toContain('Waiting for the first iterations'));
    const id = 'job-cvar_frontier-1';

    t.clock.t = 3000; // two seconds after the run was first seen
    await t.job(id, { status: 'running', note: 'Solving point 1 of 8', trace: events(1, 10) });
    await t.until(() => expect(t.tapeRows()).toHaveLength(10));
    const last = ev(10);
    expect(t.stat('iter')).toBe(fmt.fte(last.iter));
    expect(t.stat('samples')).toBe(fmt.fte(last.samples));
    expect(t.stat('rate')).toBe(fmt.fte(last.samples / 2)); // samples over 2 s of display time
    expect(t.stat('elapsed')).toContain('2');
    const lastRow = t.tapeRows()[9]!;
    expect(lastRow.textContent).toContain(fmt.money(last.objective));
    expect(lastRow.textContent).toContain(fmt.money(last.bestSoFar));
    expect(lastRow.textContent).toContain(`${fmt.money(last.constraints[0]!.value)}/${fmt.money(18)}`);
    const gauge = within(t.panel('quant-tape')).getByRole('group', { name: 'Constraint against its limit' });
    expect(gauge.getAttribute('data-constraint')).toBe('cvar');
    expect(gauge.querySelector('[data-part="gauge-limit"]')).not.toBeNull();
    expect(gauge.textContent).toContain(fmt.money(last.constraints[0]!.value));
    expect(t.panel('quant-tape').querySelector('svg.gp-qt-spark')!.getAttribute('data-points')).toBe('10');
    // the math is running: ComputeFlow in the tape header and the run bar
    expect(t.panel('quant-tape').querySelector('.gp-compute')).not.toBeNull();
    expect(t.bar().querySelector('.gp-compute')).not.toBeNull();

    // many more events: the tape keeps the newest TAPE_ROWS, the counters keep counting
    let from = 11;
    while (from <= TAPE_ROWS + 40) {
      await t.job(id, { status: 'running', trace: events(from, 32) });
      from += 32;
    }
    await t.until(() => expect(t.tapeRows()).toHaveLength(TAPE_ROWS));
    const shown = Array.from(t.tapeRows()).map((r) => Number(r.getAttribute('data-iter')));
    expect(shown.at(-1)).toBe(from - 1);
    expect(shown[0]).toBe(from - TAPE_ROWS);
    const log = within(t.panel('quant-tape')).getByRole('list', { name: 'Solver trace' });
    expect(log.getAttribute('data-events')).toBe(String(from - 1));
    expect(log.getAttribute('tabindex')).toBe('0');

    // done: the result lands in the frontier, the tape keeps its rows and shows tier 2's own timing
    await t.job(id, { status: 'done', progress: 1, trace: [] });
    await t.until(() => expect(t.points()).toHaveLength(FRONTIER.points.length));
    expect(t.tapeRows()).toHaveLength(TAPE_ROWS);
    const diag = solverProblemFixtures.cvar_frontier.result.diagnostics;
    expect(t.stat('iter')).toBe(fmt.fte(diag.iterations));
    expect(t.panel('quant-tape').querySelector('.gp-compute')).toBeNull();
  });

  it('Cancel asks tier 2 to stop the job and shows the partial result it kept', async () => {
    const partial = runOf('cvar_frontier', { id: 'job-cvar_frontier-1', status: 'cancelled' });
    const t = await mount({ get: () => partial });
    await t.until(() => expect(runButton(t).disabled).toBe(false));
    fireEvent.click(runButton(t));
    await t.until(() => expect(t.served.starts).toHaveLength(1));
    await t.job('job-cvar_frontier-1', { status: 'running', trace: events(1, 3) });
    const cancel = await (async () => {
      let b: HTMLElement | null = null;
      await t.until(() => (b = within(t.bar()).getByRole('button', { name: 'Cancel' })));
      return b!;
    })();
    fireEvent.click(cancel);
    await t.until(() => expect(t.served.cancels).toEqual(['job-cvar_frontier-1']));
    await t.until(() => expect(t.bar().textContent).toContain('Cancelling'));
    await t.job('job-cvar_frontier-1', { status: 'cancelled', progress: 0.4 });
    await t.until(() => expect(t.points()).toHaveLength(FRONTIER.points.length));
    expect(t.panel('quant-frontier').textContent).toContain('Partial');
    expect(t.tapeRows()).toHaveLength(3);
  });

  it('a run answered from the result cache shows at once and says so on the tape', async () => {
    const t = await mount({ start: () => runOf('cvar_frontier', { id: 'job-cached', cached: true }) });
    await t.until(() => expect(runButton(t).disabled).toBe(false));
    fireEvent.click(runButton(t));
    await t.until(() => expect(t.points()).toHaveLength(FRONTIER.points.length));
    expect(t.panel('quant-tape').textContent).toContain('Answered from the result cache');
    expect(t.stat('iter')).toBe(fmt.fte(solverProblemFixtures.cvar_frontier.result.diagnostics.iterations));
  });
});

describe('QNT-05: frontier', () => {
  it('draws E[net] against CVaR with efficient points joined, dominated greyed and the plan marked', async () => {
    const t = await mount(withResults);
    await t.until(() => expect(t.points()).toHaveLength(FRONTIER.points.length));
    const svg = within(t.panel('quant-frontier')).getByRole('group', { name: /Expected net against tail risk/ });
    expect(svg.textContent).toContain('Expected net');
    expect(svg.textContent).toContain(`CVaR ${fmt.pct(FRONTIER.alpha, { digits: 0 })} of shortfall vs plan`);
    const eff = FRONTIER.points.filter((p) => p.efficient).length;
    expect(svg.querySelector('[data-part="frontier-line"]')!.getAttribute('points')!.split(' ')).toHaveLength(eff);
    const flags = t.points().map((g) => [Number(g.getAttribute('data-index')), g.getAttribute('data-efficient')]);
    for (const [i, flag] of flags) expect(flag).toBe(String(FRONTIER.points[i as number]!.efficient));
    const plan = within(svg).getByRole('img', { name: /Current plan/ });
    expect(plan.getAttribute('aria-label')).toBe(
      `Current plan: expected net ${fmt.money(FRONTIER.current!.expectedNet)}, CVaR ${fmt.money(FRONTIER.current!.cvar95)}`,
    );
    expect(t.panel('quant-frontier').textContent).toContain('Select a point');
  });

  it('a point opens its lever mix; Save as scenario posts builder/save with that mix, toasts it and the scenario list is read again with it', async () => {
    const t = await mount(withResults);
    await t.until(() => expect(t.points()).toHaveLength(FRONTIER.points.length));
    const p = FRONTIER.points[1]!;
    const target = within(t.panel('quant-frontier')).getByRole('button', { name: new RegExp(`^Point 2:`) });
    fireEvent.click(target);
    await t.settle();
    expect(target.getAttribute('aria-pressed')).toBe('true');
    const card = within(t.panel('quant-frontier')).getByRole('complementary', { name: 'Frontier point' });
    expect(card.querySelector('[data-field="expectedNet"]')!.textContent).toBe(fmt.money(p.expectedNet));
    expect(card.querySelector('[data-field="cvar95"]')!.textContent).toBe(fmt.money(p.cvar95));
    expect(card.querySelector('[data-field="var95"]')!.textContent).toBe(fmt.money(p.var95));
    const mix = within(card).getByRole('list', { name: 'Lever mix (intensity k)' });
    for (const [key, k] of Object.entries(p.mix)) {
      const row = mix.querySelector(`[data-lever="${key}"]`)!;
      expect(row.textContent).toContain(leverLabel(key));
      expect(row.textContent).toContain(fmt.mult(k));
    }
    const name = within(card).getByRole('textbox', { name: 'Scenario name' }) as HTMLInputElement;
    expect(name.value).toBe(`Frontier P2 · CVaR ${fmt.money(p.cvar95)}`);
    fireEvent.change(name, { target: { value: 'Tail-safe mix' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save as scenario' }));
    await t.until(() => expect(t.served.saves).toHaveLength(1));
    expect(t.served.saves[0]).toEqual({
      recipe: {
        baseScenarioId: PRESET_C,
        name: 'Tail-safe mix',
        leverIntensities: p.mix,
        inputOverrides: [],
        phasingShiftMonths: 0,
      },
      clientRequestId: 'req-1',
    });
    await t.until(() => {
      expect(screen.getAllByRole('status').map((el) => el.textContent).join(' ')).toContain('Saved Tail-safe mix');
      expect(card.textContent).toContain('Saved as Tail-safe mix');
    });
    // the tenant's scenario list is read again and now holds it (UAT-03: the chips themselves show only on the
    // Cockpit and Build's Result)
    await t.until(() => expect(t.served.scenarioReads.at(-1)).toContain('Tail-safe mix'));
    expect(screen.queryByRole('button', { name: /More scenarios/ })).toBeNull();
    // the run itself never saved anything
    expect(t.served.starts).toHaveLength(0);
  });

  it('points work from the keyboard; a viewer sees the mix but cannot save', async () => {
    const t = await mount({ ...withResults, role: 'viewer' });
    await t.until(() => expect(t.points()).toHaveLength(FRONTIER.points.length));
    const first = within(t.panel('quant-frontier')).getByRole('button', { name: /^Point 1:/ });
    expect(first.getAttribute('tabindex')).toBe('0');
    fireEvent.keyDown(first, { key: 'Enter' });
    await t.settle();
    const card = within(t.panel('quant-frontier')).getByRole('complementary', { name: 'Frontier point' });
    expect(card.getAttribute('data-index')).toBe('0');
    await t.until(() =>
      expect((within(card).getByRole('button', { name: 'Save as scenario' }) as HTMLButtonElement).disabled).toBe(true),
    );
    expect(card.textContent).toContain('Read-only');
  });
});

describe('QNT-05: Sobol', () => {
  it('draws S1 and ST bars with CI whiskers in tier 2 order (largest total first) with its labels and a legend', async () => {
    const t = await mount(withResults);
    await t.until(() => expect(t.panel('quant-sobol').querySelectorAll('[data-input]')).toHaveLength(SOBOL.rows.length));
    const list = within(t.panel('quant-sobol')).getByRole('list', { name: /Sobol indices/ });
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-input]'));
    expect(rows.map((r) => r.getAttribute('data-input'))).toEqual(SOBOL.rows.map((r) => r.input));
    const totals = rows.map((r) => Number(r.querySelector('[data-kind="total"]')!.getAttribute('data-value')));
    expect(totals).toEqual([...totals].sort((a, b) => b - a));
    SOBOL.rows.forEach((r, i) => {
      const row = rows[i]!;
      expect(row.textContent).toContain(r.label);
      expect(row.textContent).toContain(`S1 ${fmt.pct(r.first)}`);
      expect(row.textContent).toContain(`ST ${fmt.pct(r.total)}`);
      const first = row.querySelector('[data-kind="first"]')!;
      expect([first.getAttribute('data-lo'), first.getAttribute('data-hi')]).toEqual([String(r.firstCi.lo), String(r.firstCi.hi)]);
      const total = row.querySelector('[data-kind="total"]')!;
      expect([total.getAttribute('data-lo'), total.getAttribute('data-hi')]).toEqual([String(r.totalCi.lo), String(r.totalCi.hi)]);
      expect(row.textContent).toContain(`CI ${fmt.pct(r.totalCi.lo)} to ${fmt.pct(r.totalCi.hi)}`);
    });
    const text = t.panel('quant-sobol').textContent!;
    expect(text).toContain('first-order');
    expect(text).toContain('interactions');
    expect(text).toContain(`N ${fmt.fte(SOBOL.samples)}`);
  });
});

describe('QNT-05: Sobol tape and expanded panels', () => {
  it('formats a Sobol trace as indices: lead total index and the sum of first-order indices against 1', async () => {
    const t = await mount();
    await t.until(() => expect(runButton(t).disabled).toBe(false));
    fireEvent.click(within(t.bar()).getByRole('button', { name: 'Sobol sensitivity' }));
    await t.until(() => expect(runButton(t, 'Run Sobol').disabled).toBe(false));
    fireEvent.click(runButton(t, 'Run Sobol'));
    await t.until(() => expect(t.served.starts).toHaveLength(1));
    const trace = {
      iter: 3,
      objective: 0.51,
      bestSoFar: 0.51,
      constraints: [
        { name: 'sum_first', value: 0.82, limit: 1 },
        { name: 'variance', value: 12.5, limit: null },
      ],
      samples: 6000,
      note: '2000/4096 samples',
    };
    await t.job('job-sobol-1', { status: 'running', trace: [trace] });
    await t.until(() => expect(t.tapeRows()).toHaveLength(1));
    const row = t.tapeRows()[0]!;
    expect(row.textContent).toContain(fmt.pct(trace.objective));
    expect(row.textContent).toContain(`${fmt.pct(0.82)}/${fmt.pct(1)}`);
    const gauge = within(t.panel('quant-tape')).getByRole('group', { name: 'Constraint against its limit' });
    expect(gauge.getAttribute('data-constraint')).toBe('sum_first');
    expect(gauge.textContent).toContain(fmt.pct(0.82));
  });

  it('panels expand full screen with their body (tape and frontier)', async () => {
    const t = await mount(withResults);
    await t.until(() => expect(t.points()).toHaveLength(FRONTIER.points.length));
    fireEvent.click(within(t.panel('quant-frontier')).getByRole('button', { name: 'Expand CVaR efficient frontier' }));
    await t.settle();
    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelectorAll('[data-part="point"]')).toHaveLength(FRONTIER.points.length);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await t.settle();
    fireEvent.click(within(t.panel('quant-tape')).getByRole('button', { name: 'Expand Run tape' }));
    await t.settle();
    within(screen.getByRole('dialog')).getByRole('list', { name: 'Solver trace' });
  });
});

describe('QNT-05: accessibility', () => {
  it('has no serious or critical axe violations (results, a selected point, a live tape)', async () => {
    const t = await mount(withResults);
    await t.until(() => expect(t.points()).toHaveLength(FRONTIER.points.length));
    fireEvent.click(within(t.panel('quant-frontier')).getByRole('button', { name: /^Point 1:/ }));
    fireEvent.click(runButton(t));
    await t.until(() => expect(t.served.starts).toHaveLength(1));
    await t.job('job-cvar_frontier-1', { status: 'running', trace: events(1, 5) });
    await t.until(() => expect(t.tapeRows()).toHaveLength(5));
    const rules = { 'color-contrast': { enabled: false }, region: { enabled: false } };
    const bad = (r: axe.AxeResults) =>
      r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
    expect(bad(await axe.run(t.main(), { rules }))).toEqual([]);
  }, 15000);
});

describe('CNF-01: a plan that survives a bad year', () => {
  const open = async (t: Mounted) => {
    await t.until(() => expect(runButton(t).disabled).toBe(false));
    fireEvent.click(within(t.bar()).getByRole('button', { name: 'Robust plan' }));
    await t.settle();
  };

  it('shows tier 2\'s sentence and the plan against the start; the bar field starts blank', async () => {
    const t = await mount({ lookup: { robust_plan: runOf('robust_plan') } });
    await open(t);
    await t.until(() => expect(t.panel('quant-badyear').querySelector('[data-part="sentence"]')).not.toBeNull());
    const panel = t.panel('quant-badyear');
    expect(panel.querySelector('[data-part="sentence"]')!.textContent).toBe(BAD_YEAR.sentence);
    expect(panel.querySelector('[data-field="expected"]')!.textContent).toBe(fmt.money(BAD_YEAR.plan.expectedNet));
    expect(panel.querySelector('[data-field="clear"]')!.textContent).toBe(fmt.pct(BAD_YEAR.plan.pClear, { digits: 0 }));
    expect(panel.querySelector('[data-field="worst"]')!.textContent).toBe(fmt.money(BAD_YEAR.plan.worstAvg));
    const bar = within(t.bar()).getByRole('textbox', { name: /Bar the worst 5% average must clear/ }) as HTMLInputElement;
    expect(bar.value).toBe('');
    expect(bar.placeholder).toBe(String(BAD_YEAR.bar));
    for (const [key, k] of Object.entries(BAD_YEAR.mix)) {
      expect(panel.querySelector(`[data-lever="${key}"]`)!.textContent).toContain(fmt.mult(k));
    }
  });

  it('Find plan sends the typed bar; Save as scenario posts builder/save with the plan\'s lever mix', async () => {
    const t = await mount({ lookup: { robust_plan: runOf('robust_plan') } });
    await open(t);
    await t.until(() => expect(t.panel('quant-badyear').querySelector('[data-part="sentence"]')).not.toBeNull());
    fireEvent.change(within(t.bar()).getByRole('textbox', { name: /Bar the worst 5% average must clear/ }), { target: { value: '90' } });
    fireEvent.click(within(t.bar()).getByRole('button', { name: 'Find plan' }));
    await t.until(() => expect(t.served.starts).toHaveLength(1));
    expect(t.served.starts[0]).toEqual({ scenarioId: PRESET_C, spec: { problem: 'robust_plan', params: { bar: 90 } }, save: false });

    fireEvent.click(within(t.panel('quant-badyear')).getByRole('button', { name: 'Save as scenario' }));
    await t.until(() => expect(t.served.saves).toHaveLength(1));
    expect(t.served.saves[0]!.recipe.leverIntensities).toEqual(BAD_YEAR.mix);
    expect(t.served.saves[0]!.recipe.baseScenarioId).toBe(PRESET_C);
  });
});

describe('RMO-11: worst-case mode of the robust plan', () => {
  const open = async (t: Mounted) => {
    await t.until(() => expect(runButton(t).disabled).toBe(false));
    fireEvent.click(within(t.bar()).getByRole('button', { name: 'Robust plan' }));
    await t.settle();
    fireEvent.click(within(t.panel('quant-badyear')).getByRole('button', { name: 'Worst case' }));
    await t.until(() => expect(t.panel('quant-badyear').querySelector('[data-family]')).not.toBeNull());
  };
  const family = (t: Mounted, id: string) => t.panel('quant-badyear').querySelector<HTMLButtonElement>(`[data-family="${id}"]`)!;

  it('the panel is "Robust plan" with a Bad year | Worst case switch; Bad year is unchanged', async () => {
    const t = await mount({ lookup: { robust_plan: runOf('robust_plan') } });
    await t.until(() => expect(runButton(t).disabled).toBe(false));
    fireEvent.click(within(t.bar()).getByRole('button', { name: 'Robust plan' }));
    await t.until(() => expect(t.panel('quant-badyear').querySelector('[data-part="sentence"]')).not.toBeNull());
    const panel = within(t.panel('quant-badyear'));
    expect(panel.getByRole('group', { name: 'Kind of plan' })).toBeTruthy();
    expect(panel.getByRole('button', { name: 'Bad year' }).getAttribute('aria-pressed')).toBe('true');
    expect(t.panel('quant-badyear').querySelector('[data-part="sentence"]')!.textContent).toBe(BAD_YEAR.sentence);
  });

  it('shows one chip per family with tier 2\'s reach, the At once stepper, and no run-bar fields', async () => {
    const t = await mount({});
    await open(t);
    expect(family(t, 'rates').textContent).toContain('±15%');
    expect(family(t, 'delays').textContent).toContain('+3 mo');
    expect(t.panel('quant-badyear').querySelector('[data-part="at-once"]')!.textContent).toBe('2');
    expect(t.bar().querySelector('[data-field]')).toBeNull();
    expect(within(t.panel('quant-badyear')).getByText('Pick how far things can go wrong, then find the plan.')).toBeTruthy();
  });

  it('a chip opens a stepper; the edited reach and Γ go in the request, and an untouched set sends the mode alone', async () => {
    const t = await mount({ start: () => worstRun({ id: 'job-worst' }) });
    await open(t);
    fireEvent.click(within(t.bar()).getByRole('button', { name: 'Find plan' }));
    await t.until(() => expect(t.served.starts).toHaveLength(1));
    expect(t.served.starts[0]).toEqual({ scenarioId: PRESET_C, spec: { problem: 'robust_plan', params: { mode: 'worst_case' } }, save: false });

    fireEvent.click(family(t, 'rates'));
    fireEvent.click(within(t.panel('quant-badyear')).getByRole('button', { name: 'More Rates' }));
    expect(family(t, 'rates').textContent).toContain('±20%');
    fireEvent.click(within(t.panel('quant-badyear')).getByRole('button', { name: 'More at once' }));
    expect(t.panel('quant-badyear').querySelector('[data-part="at-once"]')!.textContent).toBe('3');
    fireEvent.click(within(t.bar()).getByRole('button', { name: 'Find plan' }));
    await t.until(() => expect(t.served.starts).toHaveLength(2));
    expect(t.served.starts[1]!.spec).toEqual({
      problem: 'robust_plan',
      params: { mode: 'worst_case', set: { families: { rates: { reach: 0.2 } }, atOnce: 3 } },
    });
    // back to the default: the family returns to tier 2's words
    fireEvent.click(within(t.panel('quant-badyear')).getByRole('button', { name: 'Back to default' }));
    expect(family(t, 'rates').textContent).toContain('±15%');
  });

  it('shows the hero, the three-column table with — and a Run link without a bad-year run, and the cost of safety', async () => {
    const t = await mount({ lookupWorst: worstRun({}, { badYear: null, priceOfSafety: 6 }) });
    await open(t);
    await t.until(() => expect(t.panel('quant-badyear').querySelector('[data-part="worst-case"]')).not.toBeNull());
    const panel = t.panel('quant-badyear');
    expect(panel.querySelector('[data-field="hero"]')!.textContent).toBe(fmt.money(WORST_CASE.plan.worst));
    expect(panel.querySelector('[data-field="gain"]')!.textContent).toBe(`${fmt.signed(WORST_CASE.worstGain)} vs today`);
    expect(panel.querySelector('[data-field="worst"]')!.textContent).toBe(fmt.money(WORST_CASE.plan.worst));
    expect(panel.querySelector('[data-field="expected"]')!.textContent).toBe(fmt.money(WORST_CASE.plan.nominal));
    expect(panel.querySelector('[data-field="bad-year-worst"]')!.textContent).toBe('—');
    expect(panel.querySelector('[data-part="safety"]')!.textContent).toBe(`Cost of safety ${fmt.money(6, { digits: 0 })}`);
    expect(panel.querySelector('[data-part="worst-point"]')!.textContent).toBe('Delays +3 mo');
    expect(within(panel).getByRole('button', { name: /Bad-year plan · Run/ })).toBeTruthy();
    // the lever mix, save, and Why not are the bad-year mode's own
    expect(panel.querySelector('[data-lever="L01"]')).not.toBeNull();
  });

  it('the Run link starts a bad-year plan, then the worst-case plan again so the table has the column', async () => {
    const t = await mount({
      lookupWorst: worstRun({}, { badYear: null }),
      start: (body) => (body.spec.problem === 'robust_plan' && 'mode' in body.spec.params ? worstRun({ id: 'job-worst' }) : runOf('robust_plan', { id: 'job-bad' })),
    });
    await open(t);
    await t.until(() => expect(t.panel('quant-badyear').querySelector('[data-part="run-bad-year"]')).not.toBeNull());
    fireEvent.click(t.panel('quant-badyear').querySelector('[data-part="run-bad-year"]')!);
    await t.until(() => expect(t.served.starts).toHaveLength(2));
    expect(t.served.starts.map((s) => s.spec)).toEqual([
      { problem: 'robust_plan', params: {} },
      { problem: 'robust_plan', params: { mode: 'worst_case' } },
    ]);
  });

  it('with a bad-year run the column fills; a plan that is also better in the expected case says No cost', async () => {
    const by = { runId: 'job-1', worst: 70.1, nominal: 130.2 };
    const t = await mount({ lookupWorst: worstRun({}, { badYear: by }) });
    await open(t);
    await t.until(() => expect(t.panel('quant-badyear').querySelector('[data-part="worst-case"]')).not.toBeNull());
    const panel = t.panel('quant-badyear');
    expect(panel.querySelector('[data-field="bad-year-worst"]')!.textContent).toBe(fmt.money(by.worst));
    expect(panel.querySelector('[data-field="bad-year-expected"]')!.textContent).toBe(fmt.money(by.nominal));
    expect(panel.querySelector('[data-part="run-bad-year"]')).toBeNull();
    expect(panel.querySelector('[data-part="safety"]')!.textContent).toBe('No cost');
  });

  it('Save as scenario posts the worst-case plan\'s lever mix; the bad-year look-up never shows a worst-case run', async () => {
    const t = await mount({ lookupWorst: worstRun() });
    await open(t);
    await t.until(() => expect(t.panel('quant-badyear').querySelector('[data-part="worst-case"]')).not.toBeNull());
    fireEvent.click(within(t.panel('quant-badyear')).getByRole('button', { name: 'Save as scenario' }));
    await t.until(() => expect(t.served.saves).toHaveLength(1));
    expect(t.served.saves[0]!.recipe.leverIntensities).toEqual(WORST_DETAIL.mix);
    expect(t.served.lookups.some((l) => l.problem === 'robust_plan' && l.params === null)).toBe(true);
    expect(t.served.lookups.some((l) => l.problem === 'robust_plan' && l.params === '{"mode":"worst_case"}')).toBe(true);
  });

  it('STU-01: Add to plan sends the worst-case run to the generic apply route (an own draft) and says so', async () => {
    const t = await mount({ lookupWorst: worstRun({ id: 'job-worst-1' }) });
    await open(t);
    await t.until(() => expect(t.panel('quant-badyear').querySelector('[data-part="worst-case"]')).not.toBeNull());
    const add = t.panel('quant-badyear').querySelector<HTMLButtonElement>('[data-part="add-to-plan"]')!;
    expect(add.textContent).toBe('Use this plan');
    expect(t.panel('quant-badyear').querySelector('[data-part="expected"]')!.textContent).toBe(`Expected ${fmt.signed(-WORST_CASE.priceOfSafety)}`);
    fireEvent.click(add);
    await t.until(() => expect(t.served.applies).toEqual(['job-worst-1']));
    await t.until(() => expect(t.panel('quant-badyear').querySelector('[data-part="add-to-plan"]')!.textContent).toBe('In plan'));
    // the bad-year mode keeps its own save: no Add to plan there
  });

  it('passes axe', async () => {
    const t = await mount({ lookupWorst: worstRun() });
    await open(t);
    await t.until(() => expect(t.panel('quant-badyear').querySelector('[data-part="worst-case"]')).not.toBeNull());
    fireEvent.click(family(t, 'rates'));
    const rules = { 'color-contrast': { enabled: false }, region: { enabled: false } };
    const bad = (r: axe.AxeResults) =>
      r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
    expect(bad(await axe.run(t.main(), { rules }))).toEqual([]);
  }, 15000);
});

describe('CNF-01: target confidence test', () => {
  const open = async (t: Mounted) => {
    await t.until(() => expect(runButton(t).disabled).toBe(false));
    fireEvent.click(within(t.bar()).getByRole('button', { name: 'Confidence' }));
    await t.settle();
  };

  it('shows P at the bar, the exceedance curve and the top drivers, and the ranges from tier 2\'s defaults', async () => {
    const t = await mount({ lookup: { confidence: runOf('confidence') } });
    await open(t);
    await t.until(() => expect(t.panel('quant-confidence').querySelector('[data-part="p-bar"]')).not.toBeNull());
    const panel = t.panel('quant-confidence');
    expect(panel.querySelector('[data-part="p-bar"] strong')!.textContent).toBe(fmt.pct(CONFIDENCE.pBar, { digits: 0 }));
    expect(panel.querySelector('[data-part="curve"]')!.getAttribute('points')!.split(' ')).toHaveLength(CONFIDENCE.curve.length);
    const drivers = Array.from(panel.querySelectorAll('[data-driver]')).map((e) => e.getAttribute('data-driver'));
    expect(drivers).toEqual(CONFIDENCE.drivers.map((d) => d.id));
    for (const p of CONFIDENCE.priors) expect(panel.querySelector(`[data-prior="${p.id}"]`)).not.toBeNull();
  });

  it('an edited range goes in the request, only for the family touched; Reset drops it', async () => {
    const t = await mount({ lookup: { confidence: runOf('confidence') } });
    await open(t);
    await t.until(() => expect(t.panel('quant-confidence').querySelector('[data-prior]')).not.toBeNull());
    const slip = CONFIDENCE.priors[0]!;
    const maxInput = within(t.panel('quant-confidence')).getByRole('slider', { name: `${slip.label} max` });
    fireEvent.change(maxInput, { target: { value: String(slip.max + 2) } });
    await t.settle();
    fireEvent.click(within(t.bar()).getByRole('button', { name: 'Test' }));
    await t.until(() => expect(t.served.starts).toHaveLength(1));
    expect(t.served.starts[0]!.spec).toEqual({
      problem: 'confidence',
      params: { priors: { [slip.id]: { min: slip.min, mode: slip.mode, max: slip.max + 2 } } },
    });
    fireEvent.click(within(t.panel('quant-confidence')).getByRole('button', { name: 'Reset' }));
    await t.settle();
    expect(t.panel('quant-confidence').querySelector('[data-edited]')).toBeNull();
  });
});
