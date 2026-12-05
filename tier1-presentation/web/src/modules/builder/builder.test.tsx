// @vitest-environment jsdom
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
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
  apiRoutes,
  type BuilderCompare,
  type BuilderPreview,
  type BuilderPreviewRequest,
  type BuilderSaveRequest,
  type MembershipRole,
  type Scenario,
  type Violation,
} from '@glidepath/api-contract';
import {
  builderRouteFixtures,
  coreRouteFixtures,
  createMockSession,
  presetSnapshot,
  specFixtures,
} from '@glidepath/api-contract/testing';
import { fmt } from '@glidepath/ui/format';
import { DataProvider, createDataClient, createServerState } from '../../data';
import { GlobalLayout } from '../../global/shell';
import { createSessionClient } from '../../session';
import { Builder } from './index';

// ---------------------------------------------------------------------------------------------
// Fixtures: spec ids verbatim (tenant `aa`, presets `sc-…`, `res.*` / `vp.*` nodes, `lev.*` inputs);
// every expected number is read from these bodies, never typed in an assertion.
// ---------------------------------------------------------------------------------------------

const BASE = 'http://tier2.test';
const fx = coreRouteFixtures;
const tenant = TenantSlug.parse(specFixtures.tenant);
const C = presetSnapshot('C');
const PRESET_C = ScenarioId.parse(C.scenarioId);
const presets = specFixtures.scenarios.scenarios as unknown as Scenario[];
const cell = (id: string, member = '') => C.cells[`${id}[${member}]`] as number;
const leverMembers = specFixtures.members.dimensions['lever']!;
const leverLabel = (key: string) => leverMembers.find((m) => m.key === key)!.label;
const vpMembers = specFixtures.members.dimensions['vp']!;
const nodeLabel = (id: string) => specFixtures.bundle.nodes.find((n) => n.id === id)!.label;

const KEY_NODES = ['res.net', 'res.tot_iy', 'res.tot_ot_it', 'res.risk', 'res.gap', 'res.tot_rr'];
const VP_NODES = ['vp.net', 'vp.savings', 'vp.one_time', 'vp.gap'];
/** A preview as tier 2 answers it: preset C's golden values as the base, a delta per node. */
const DELTA: Record<string, number> = {
  'res.net': 7.2,
  'res.tot_iy': 9.5,
  'res.tot_ot_it': 2.3,
  'res.risk': -1.4,
  'res.gap': 7.2,
  'res.tot_rr': 11.1,
};
const record = (ids: string[], f: (id: string) => number) => Object.fromEntries(ids.map((id) => [id, f(id)]));
function previewBody(violations: Violation[] = []): BuilderPreview {
  return {
    baseScenarioId: PRESET_C,
    base: record(KEY_NODES, (id) => cell(id)),
    results: record(KEY_NODES, (id) => cell(id) + DELTA[id]!),
    delta: record(KEY_NODES, (id) => DELTA[id]!),
    perVp: vpMembers.map((m, i) => ({
      vp: m.key,
      label: m.label,
      values: record(VP_NODES, (id) => cell(id, m.key)),
      delta: record(VP_NODES, () => i - 1),
    })),
    violations,
    ms: 12,
  } as BuilderPreview;
}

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
const EXISTING = savedScenario('sc-user-1', 'Cloud first');
const NEW_NAME = 'Lean ops';

const viol = (cells: string[], message: string, severity: 'error' | 'warning' = 'error'): Violation =>
  ({ rule: 'VR04', cells, severity, message }) as Violation;
const L01 = leverMembers[0]!.key;
const L01_ERR = viol([`recipe.leverIntensities[${L01}]`, `lev.${L01}.cut[]`], `${leverLabel(L01)} at intensity 2: keep its intensity at 1.25 or less.`);
const PHASE_WARN = viol(['recipe.phasingShiftMonths[]', `lev.start[${L01}]`], 'Lever starts were clamped to January.', 'warning');
const GENERAL = viol(['res.net[]'], 'Net savings fall short of the bar.', 'warning');
const OVERRIDE_ERR = viol(['recipe.inputOverrides[0]', 'g.target_net[]'], 'Net target is outside 50 to 150; keep it within its range.');

const COMPARE: BuilderCompare = {
  scenarios: [
    { id: PRESET_C, label: 'Plan C', shortLabel: presets.find((s) => s.id === PRESET_C)!.shortLabel },
    { id: EXISTING.id, label: EXISTING.label, shortLabel: EXISTING.shortLabel },
  ],
  rows: [
    { node: 'res.net', member: '', label: nodeLabel('res.net'), unit: '$M', group: 'headline', values: [cell('res.net'), cell('res.net') + 7.2], deltas: [0, 7.2] },
    { node: 'vp.net', member: vpMembers[0]!.key, label: vpMembers[0]!.label, unit: '$M', group: 'vp', values: [cell('vp.net', vpMembers[0]!.key), null], deltas: [0, null] },
  ],
} as unknown as BuilderCompare;

// ---------------------------------------------------------------------------------------------
// tier 2 double (msw) + the contract's mock session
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
  violations?: Violation[];
  saveRefusal?: Violation[];
}
interface Served {
  previews: BuilderPreviewRequest[];
  saves: BuilderSaveRequest[];
  compares: string[];
  scenarioReads: number;
  archived: string[];
}

function serve(opts: ServeOpts = {}): Served {
  const served: Served = { previews: [], saves: [], compares: [], scenarioReads: 0, archived: [] };
  let list: Scenario[] = [...presets, EXISTING];
  server.use(
    http.get(`${BASE}${apiRoutes.me.path}`, () => HttpResponse.json(fx.me.response)),
    http.get(`${BASE}${apiRoutes.tenants.path}`, () =>
      HttpResponse.json({ tenants: [{ ...fx.tenants.response.tenants[0]!, slug: tenant, role: opts.role ?? 'editor' }] }),
    ),
    http.get(`${BASE}${apiRoutes.bundle.path}`, () => HttpResponse.json(specFixtures.bundle)),
    http.get(`${BASE}${apiRoutes.members.path}`, () => HttpResponse.json(specFixtures.members)),
    http.get(`${BASE}${apiRoutes.scenarios.path}`, () => {
      served.scenarioReads++;
      return HttpResponse.json({ scenarios: list });
    }),
    http.patch(`${BASE}${apiRoutes.scenarioPatch.path}`, ({ params }) => {
      const id = String(params['id']);
      served.archived.push(id);
      list = list.map((s) => (s.id === id ? { ...s, archived: true } : s));
      return HttpResponse.json(list.find((s) => s.id === id));
    }),
    http.get(`${BASE}${apiRoutes.scenarioInputs.path}`, ({ params }) =>
      HttpResponse.json({
        scenarioId: String(params['id']),
        version: 0,
        inputs: [
          { var: 'g.target_net', member: '', value: cell('g.target_net'), from: 'tenant', fromScenarioId: null, confidence: null, note: null },
          ...leverMembers.slice(0, 2).map((m) => ({
            var: 'lev.start',
            member: m.key,
            value: cell('lev.start', m.key),
            from: 'scenario',
            fromScenarioId: String(params['id']),
            confidence: null,
            note: null,
          })),
        ],
        overrides: [],
      }),
    ),
    http.get(`${BASE}${apiRoutes.scenarioCalc.path}`, ({ params }) =>
      HttpResponse.json({ ...fx.scenarioCalc.response, scenarioId: String(params['id']) }),
    ),
    http.get(`${BASE}${apiRoutes.changesetHistory.path}`, ({ params }) =>
      HttpResponse.json({ scenarioId: String(params['id']), changesets: [], nextCursor: null }),
    ),
    http.get(`${BASE}${apiRoutes.search.path}`, ({ request }) => {
      const q = new URL(request.url).searchParams.get('q') ?? '';
      const def = (id: string) => specFixtures.bundle.variables.find((v) => v.id === id)!;
      const hits = ['g.target_net', 'lev.start'].filter((id) => id.includes(q) || def(id).label.toLowerCase().includes(q));
      return HttpResponse.json({
        q,
        results: [
          ...hits.map((id) => ({ kind: 'input', id, label: def(id).label, unit: def(id).unit, group: def(id).group, module: null, hint: null })),
          { kind: 'node', id: 'res.net', label: nodeLabel('res.net'), unit: '$M', group: null, module: null, hint: null },
        ],
      });
    }),
    http.post(`${BASE}${apiRoutes.builderPreview.path}`, async ({ request }) => {
      served.previews.push((await request.json()) as BuilderPreviewRequest);
      if (opts.role === 'viewer') return problem(403, 'Forbidden', 'Viewers cannot preview.');
      return HttpResponse.json(previewBody(opts.violations ?? []));
    }),
    http.post(`${BASE}${apiRoutes.builderSave.path}`, async ({ request }) => {
      const body = (await request.json()) as BuilderSaveRequest;
      served.saves.push(body);
      if (opts.saveRefusal) return problem(422, 'Validation failed', opts.saveRefusal[0]!.message, opts.saveRefusal);
      const scenario = savedScenario('sc-user-2', body.recipe.name);
      list = [...list, scenario];
      return HttpResponse.json({ scenario, changesetId: 'cs-9' }, { status: 201 });
    }),
    http.get(`${BASE}${apiRoutes.builderCompare.path}`, ({ request }) => {
      served.compares.push(new URL(request.url).searchParams.get('ids') ?? '');
      return HttpResponse.json(COMPARE);
    }),
  );
  return served;
}

const problem = (status: number, title: string, detail: string, violations?: Violation[]) =>
  HttpResponse.json(
    { type: 'about:blank', title, status, detail, ...(violations ? { violations } : {}) },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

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
  let ids = 0;
  function Screen() {
    return (
      <GlobalLayout tenant={tenant} scenarioId={PRESET_C} module="builder" session={session} glass={{ frameSampling: false }}>
        <Builder previewDelayMs={0} newRequestId={() => `req-${++ids}`} />
      </GlobalLayout>
    );
  }
  const rootRoute = createRootRoute({ component: Outlet });
  const moduleRoute = createRoute({ getParentRoute: () => rootRoute, path: '$tenant/$scenario/$module', component: Screen });
  const router = createRouter({
    routeTree: rootRoute.addChildren([moduleRoute]),
    history: createMemoryHistory({ initialEntries: [`/${tenant}/${PRESET_C}/builder`] }),
  });
  const view = render(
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
  // Polls until `check` passes (the search box waits out its own debounce, so poll by time).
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
  const main = () => screen.getByRole('main', { name: 'Scenario builder' });
  const panel = (name: string) => within(main()).getByRole('region', { name });
  return { served, view, router, settle, until, main, panel };
}

type Mounted = Awaited<ReturnType<typeof mount>>;
const ready = async (t: Mounted) => {
  await t.until(() => {
    expect(t.served.previews.length).toBeGreaterThan(0);
    within(t.panel('Live preview')).getByRole('list', { name: 'Live preview' });
  });
};
const slide = (input: HTMLElement, value: number) => {
  fireEvent.input(input, { target: { value: String(value) } });
  fireEvent.change(input);
};
const lastPreview = (t: Mounted) => t.served.previews.at(-1)!.recipe;

// ---------------------------------------------------------------------------------------------

describe('SCN-03: builder layout and live preview', () => {
  it('shows the recipe, the preview of the base and the saved custom scenarios', async () => {
    const t = await mount();
    await ready(t);

    // left: base picker on the scenario on screen, one slider per lever with intensity inputs
    const recipe = t.panel('Recipe');
    expect((within(recipe).getByRole('combobox', { name: 'Base scenario' }) as HTMLSelectElement).value).toBe(PRESET_C);
    const slider = within(recipe).getByRole('slider', { name: leverLabel(L01) }) as HTMLInputElement;
    expect(slider.value).toBe('1');
    expect(within(recipe).getAllByRole('slider').length).toBeGreaterThan(1);
    within(recipe).getByRole('group', { name: 'Phasing shift (months)' });

    // first preview: the base as is (no lever named, no shift, no override, no name)
    expect(lastPreview(t)).toEqual({ baseScenarioId: PRESET_C, leverIntensities: {}, inputOverrides: [], phasingShiftMonths: 0 });

    // centre: tier 2's results and deltas as sent, by the bundle's labels
    const body = previewBody();
    const kpis = within(t.panel('Live preview')).getByRole('list', { name: 'Live preview' });
    const net = kpis.querySelector('[data-node="res.net"]') as HTMLElement;
    expect(net.textContent).toContain(nodeLabel('res.net'));
    expect(net.textContent).toContain(fmt.money(body.results['res.net' as never]));
    expect(net.textContent).toContain(fmt.signed(body.delta['res.net' as never]));
    const risk = kpis.querySelector('[data-node="res.risk"]') as HTMLElement;
    expect(risk.textContent).toContain(fmt.signed(DELTA['res.risk']!));
    expect(kpis.querySelectorAll('[data-node]')).toHaveLength(KEY_NODES.length);

    // per VP: a row per VP with its values
    const vps = within(t.panel('Live preview')).getByRole('table');
    for (const v of body.perVp) {
      const row = vps.querySelector(`[data-vp="${v.vp}"]`) as HTMLElement;
      expect(row.textContent).toContain(v.label);
      expect(row.textContent).toContain(fmt.money(v.values['vp.net' as never]));
    }

    // right: saved custom scenarios (kind user) only
    const saved = within(t.panel('Saved scenarios')).getByRole('list', { name: 'Saved scenarios' });
    expect(within(saved).getAllByRole('listitem').map((li) => li.dataset['scenario'])).toEqual([EXISTING.id]);
  });

  it('a slider move previews the recipe with that lever; reset drops it again', async () => {
    const t = await mount();
    await ready(t);
    const recipe = t.panel('Recipe');
    slide(within(recipe).getByRole('slider', { name: leverLabel(L01) }), 1.2);
    await t.until(() => expect(lastPreview(t).leverIntensities).toEqual({ [L01]: 1.2 }));
    expect(lastPreview(t).phasingShiftMonths).toBe(0);

    fireEvent.click(within(recipe).getByRole('button', { name: 'Increase Phasing shift (months)' }));
    await t.until(() => expect(lastPreview(t)).toMatchObject({ leverIntensities: { [L01]: 1.2 }, phasingShiftMonths: 1 }));

    fireEvent.click(within(recipe).getByRole('button', { name: `Reset ${leverLabel(L01)}` }));
    await t.until(() => expect(lastPreview(t)).toMatchObject({ leverIntensities: {}, phasingShiftMonths: 1 }));
  });

  it('adds an input override from search with the base value, picks a member and previews it', async () => {
    const t = await mount();
    await ready(t);
    const recipe = t.panel('Recipe');
    fireEvent.change(within(recipe).getByRole('searchbox', { name: 'Search inputs' }), { target: { value: 'lev.start' } });
    let pick: HTMLElement | undefined;
    await t.until(() => {
      pick = within(recipe).getByRole('button', { name: /Start month/ });
    });
    // inputs only: the node hit is not offered
    expect(within(recipe).queryByRole('button', { name: new RegExp(nodeLabel('res.net')) })).toBeNull();
    fireEvent.click(pick!);
    await t.until(() =>
      expect(lastPreview(t).inputOverrides).toEqual([{ var: 'lev.start', member: L01, value: cell('lev.start', L01) }]),
    );
    const second = leverMembers[1]!.key;
    fireEvent.change(within(recipe).getByRole('combobox', { name: /Start month.* Member/ }), { target: { value: second } });
    await t.until(() =>
      expect(lastPreview(t).inputOverrides).toEqual([{ var: 'lev.start', member: second, value: cell('lev.start', second) }]),
    );
    // a second pick of the same input takes the member no row sets yet; the taken one is disabled
    fireEvent.change(within(recipe).getByRole('searchbox', { name: 'Search inputs' }), { target: { value: 'lev.start' } });
    await t.until(() => {
      pick = within(within(recipe).getByRole('list', { name: 'Add input' })).getByRole('button', { name: /Start month/ });
    });
    fireEvent.click(pick!);
    await t.until(() =>
      expect(lastPreview(t).inputOverrides).toEqual([
        { var: 'lev.start', member: second, value: cell('lev.start', second) },
        { var: 'lev.start', member: L01, value: cell('lev.start', L01) },
      ]),
    );
    const selects = within(recipe).getAllByRole('combobox', { name: /Start month.* Member/ }) as HTMLSelectElement[];
    expect([...selects[1]!.options].find((o) => o.value === second)!.disabled).toBe(true);
  });
});

describe('SCN-03: violations point at the control', () => {
  it('maps the recipe path of each violation to its lever, the phasing stepper, an override row or the general strip', async () => {
    const t = await mount({ violations: [L01_ERR, PHASE_WARN, GENERAL, OVERRIDE_ERR] });
    await ready(t);
    const recipe = t.panel('Recipe');
    // add the override the violation's `inputOverrides[0]` names
    fireEvent.change(within(recipe).getByRole('searchbox', { name: 'Search inputs' }), { target: { value: 'target' } });
    let pick: HTMLElement | undefined;
    await t.until(() => {
      pick = within(recipe).getByRole('button', { name: /Net cut/ });
    });
    fireEvent.click(pick!);
    await t.until(() => expect(lastPreview(t).inputOverrides).toHaveLength(1));
    await t.until(() => {
      const lever = recipe.querySelector(`[data-lever="${L01}"]`) as HTMLElement;
      expect(lever.dataset['tone']).toBe('error');
      expect(within(lever).getByRole('alert').textContent).toBe(L01_ERR.message);
      const row = recipe.querySelector('[data-variable-id="g.target_net"].gp-bd-ov') as HTMLElement;
      expect(row.textContent).toContain(OVERRIDE_ERR.message);
    });
    // the warning sits under the stepper, the rule on output cells in the centre's strip
    expect(recipe.textContent).toContain(PHASE_WARN.message);
    const checks = within(t.panel('Live preview')).getByRole('region', { name: 'Checks' });
    expect(checks.textContent).toContain(GENERAL.message);
    expect(checks.textContent).not.toContain(L01_ERR.message);
    // a second lever carries no message
    const other = recipe.querySelector(`[data-lever="${leverMembers[1]!.key}"]`) as HTMLElement;
    expect(other.dataset['tone']).toBeUndefined();
  });
});

describe('SCN-03: save, saved list and the scenario bar', () => {
  it('Save names the scenario; it is toasted and appears in the scenario bar Custom group', async () => {
    const t = await mount();
    await ready(t);
    const save = within(t.panel('Saved scenarios')).getByRole('button', { name: 'Save scenario' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true); // no name yet
    slide(within(t.panel('Recipe')).getByRole('slider', { name: leverLabel(L01) }), 0.8);
    fireEvent.change(within(t.panel('Recipe')).getByRole('textbox', { name: 'Name' }), { target: { value: NEW_NAME } });
    await t.until(() => expect(save.disabled).toBe(false));
    const reads = t.served.scenarioReads;
    fireEvent.click(save);
    await t.until(() => expect(t.served.saves).toHaveLength(1));
    expect(t.served.saves[0]).toEqual({
      recipe: { baseScenarioId: PRESET_C, name: NEW_NAME, leverIntensities: { [L01]: 0.8 }, inputOverrides: [], phasingShiftMonths: 0 },
      clientRequestId: 'req-1',
    });
    await t.until(() => {
      expect(screen.getAllByRole('status').map((el) => el.textContent).join(' ')).toContain(`Saved ${NEW_NAME}`);
      expect(t.served.scenarioReads).toBeGreaterThan(reads);
    });
    // the saved list and the scenario bar's Custom group both list it
    await t.until(() =>
      expect(within(t.panel('Saved scenarios')).getByRole('list', { name: 'Saved scenarios' }).textContent).toContain(NEW_NAME),
    );
    const bar = screen.getByRole('button', { name: /More scenarios/ });
    fireEvent.click(bar);
    const menu = screen.getByRole('menu', { name: 'More scenarios' });
    expect(within(menu).getByRole('group', { name: 'Custom' }).textContent).toContain(NEW_NAME);
  });

  it('a refused save shows tier 2 line and maps its violations to the controls', async () => {
    const t = await mount({ saveRefusal: [L01_ERR] });
    await ready(t);
    fireEvent.change(within(t.panel('Recipe')).getByRole('textbox', { name: 'Name' }), { target: { value: NEW_NAME } });
    const save = within(t.panel('Saved scenarios')).getByRole('button', { name: 'Save scenario' });
    await t.until(() => expect((save as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(save);
    await t.until(() => {
      expect(within(t.panel('Saved scenarios')).getByRole('alert').textContent).toBe(L01_ERR.message);
      const lever = t.panel('Recipe').querySelector(`[data-lever="${L01}"]`) as HTMLElement;
      expect(lever.textContent).toContain(L01_ERR.message);
    });
  });

  it('duplicate starts a recipe from a saved scenario; archive removes it from the list', async () => {
    const t = await mount();
    await ready(t);
    const saved = t.panel('Saved scenarios');
    fireEvent.click(within(saved).getByRole('button', { name: `Start a recipe from ${EXISTING.shortLabel}` }));
    await t.until(() => expect(lastPreview(t).baseScenarioId).toBe(EXISTING.id));
    expect((within(t.panel('Recipe')).getByRole('combobox', { name: 'Base scenario' }) as HTMLSelectElement).value).toBe(EXISTING.id);

    fireEvent.click(within(saved).getByRole('button', { name: `Archive ${EXISTING.shortLabel}` }));
    await t.until(() => {
      expect(t.served.archived).toEqual([EXISTING.id]);
      expect(within(t.panel('Saved scenarios')).queryByRole('list', { name: 'Saved scenarios' })).toBeNull();
    });
    // the archived base is left: the recipe moves back to the scenario on screen
    await t.until(() => expect(lastPreview(t).baseScenarioId).toBe(PRESET_C));
    expect((within(t.panel('Recipe')).getByRole('combobox', { name: 'Base scenario' }) as HTMLSelectElement).value).toBe(PRESET_C);
  });

  it('open shows a saved scenario in the cockpit', async () => {
    const t = await mount();
    await ready(t);
    fireEvent.click(within(t.panel('Saved scenarios')).getByRole('button', { name: `Open ${EXISTING.shortLabel}` }));
    await t.until(() => expect(t.router.state.location.pathname).toBe(`/${tenant}/${EXISTING.id}/cockpit`));
  });
});

describe('SCN-03: compare', () => {
  it('compares 2–4 scenarios with tier 2 deltas against the first', async () => {
    const t = await mount();
    await ready(t);
    fireEvent.click(within(t.panel('Recipe')).getByRole('button', { name: 'Compare' }));
    const picker = t.panel('Compare');
    // the base is ticked first; a second pick asks tier 2
    expect((within(picker).getByRole('checkbox', { name: /Balanced/ }) as HTMLInputElement).checked).toBe(true);
    expect(t.served.compares).toEqual([]);
    fireEvent.click(within(picker).getByRole('checkbox', { name: new RegExp(EXISTING.shortLabel) }));
    await t.until(() => expect(t.served.compares).toEqual([`${PRESET_C},${EXISTING.id}`]));
    const table = await (async () => {
      let el: HTMLElement | undefined;
      await t.until(() => {
        el = within(t.panel('Scenarios compared')).getByRole('table');
      });
      return el!;
    })();
    const headers = within(table).getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers[1]).toBe(COMPARE.scenarios[0]!.shortLabel);
    expect(headers[2]).toContain(COMPARE.scenarios[1]!.shortLabel);
    const net = table.querySelector('tr[data-node="res.net"]') as HTMLElement;
    const cells = within(net).getAllByRole('cell');
    expect(cells[0]!.textContent).toContain(fmt.money(COMPARE.rows[0]!.values[0]));
    expect(cells[1]!.textContent).toContain(fmt.money(COMPARE.rows[0]!.values[1]));
    expect(cells[1]!.textContent).toContain(fmt.signed(COMPARE.rows[0]!.deltas[1]));
    // a missing value reads as a dash, the group headings come from the rows' group
    const vp = table.querySelector('tr[data-node="vp.net"]') as HTMLElement;
    expect(within(vp).getAllByRole('cell')[1]!.textContent).toContain('—');
    expect(table.textContent).toContain('Headline');
    // at most four: the rest are disabled once four are ticked
    const boxes = within(picker).getAllByRole('checkbox') as HTMLInputElement[];
    for (const b of boxes.filter((x) => !x.checked).slice(0, 2)) fireEvent.click(b);
    expect(boxes.filter((b) => b.checked)).toHaveLength(4);
    expect(boxes.filter((b) => !b.checked).every((b) => b.disabled)).toBe(true);
  });
});

describe('SCN-03: viewer', () => {
  it('a viewer sees the controls read-only, no preview or save is sent, and compare still works', async () => {
    const t = await mount({ role: 'viewer' });
    await t.until(() => within(t.panel('Recipe')).getByRole('note'));
    const recipe = t.panel('Recipe');
    expect(within(recipe).getByRole('note').textContent).toContain('Read-only');
    expect((within(recipe).getByRole('slider', { name: leverLabel(L01) }) as HTMLInputElement).closest('fieldset')!.disabled).toBe(true);
    expect((within(t.panel('Saved scenarios')).getByRole('button', { name: 'Save scenario' }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(t.panel('Saved scenarios')).getByRole('button', { name: `Archive ${EXISTING.shortLabel}` }) as HTMLButtonElement).disabled).toBe(true);
    for (let i = 0; i < 5; i++) await t.settle();
    expect(t.served.previews).toEqual([]);
    expect(within(t.panel('Live preview')).getByRole('note').textContent).toContain('Read-only');
    expect(within(t.panel('Live preview')).queryByRole('alert')).toBeNull();

    fireEvent.click(within(recipe).getByRole('button', { name: 'Compare' }));
    fireEvent.click(within(t.panel('Compare')).getByRole('checkbox', { name: new RegExp(EXISTING.shortLabel) }));
    await t.until(() => expect(t.served.compares).toHaveLength(1));
  });
});

describe('tier rule: no arithmetic or locale formatting in the module', () => {
  it('module sources carry no Math, toFixed, toLocaleString, Intl or reduce', () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    const files = readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !f.endsWith('.test.tsx'));
    for (const f of files) {
      expect(readFileSync(join(dir, f), 'utf8'), f).not.toMatch(/Math\.|toFixed|toLocaleString|Intl\.|\.reduce\(/);
    }
  });
});

describe('G12: accessibility', () => {
  it('has no serious or critical axe violations (build and compare)', async () => {
    const t = await mount({ violations: [L01_ERR, GENERAL] });
    await ready(t);
    const rules = { 'color-contrast': { enabled: false } }; // jsdom has no layout or computed colours
    const bad = (r: axe.AxeResults) => r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
    expect(bad(await axe.run(t.main(), { rules }))).toEqual([]);
    fireEvent.click(within(t.panel('Recipe')).getByRole('button', { name: 'Compare' }));
    fireEvent.click(within(t.panel('Compare')).getByRole('checkbox', { name: new RegExp(EXISTING.shortLabel) }));
    await t.until(() => within(t.panel('Scenarios compared')).getByRole('table'));
    expect(bad(await axe.run(t.main(), { rules }))).toEqual([]);
  }, 15_000);
});
