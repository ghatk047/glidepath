// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import { useEffect } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ScenarioId, TenantSlug, apiRoutes, type ChangesetRequest } from '@glidepath/api-contract';
import {
  coreRouteFixtures,
  createMockSession,
  presetSnapshot,
  interactionRouteFixtures,
  qualityRouteFixtures,
  specFixtures,
  studiesRouteFixtures,
} from '@glidepath/api-contract/testing';
import { fmt } from '@glidepath/ui/format';
import { GlassProvider } from '@glidepath/ui/glass';
import { formatByUnit } from '@glidepath/ui/inputs/slider';
import { viewStore } from '../../app/view-store';
import { parseViewSearch } from '../../app/search';
import { BindProvider } from '../../bind';
import { DataProvider, createDataClient, createServerState } from '../../data';
import { createSessionClient } from '../../session';
import Levers from './index';

// ---------------------------------------------------------------------------------------------
// Fixtures: spec ids verbatim; every expected number is read from the generated fixtures.
// ---------------------------------------------------------------------------------------------

const BASE = 'http://tier2.test';
const tenant = TenantSlug.parse(specFixtures.tenant);
const C = presetSnapshot('C');
const D = presetSnapshot('D');
const scenarioId = ScenarioId.parse(C.scenarioId);
const cell = (id: string, member = '') => C.cells[`${id}[${member}]`] as number;
const bundleVar = (id: string) => specFixtures.bundle.variables.find((v) => v.id === id)!;

const members = specFixtures.members.dimensions['lever']!;
const memberLabel = (key: string) => members.find((m) => m.key === key)!.label;

// Hypothesis text of the seed (docs/spec/seed/aa/lever_library.json); tier 2 sends it as the
// lever member's `hypothesis` attribute.
const library = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../../docs/spec/seed/aa/lever_library.json'), 'utf8'),
) as { levers: { id: string; hypothesis: string }[] };
const hypothesisOf = (id: string) => library.levers.find((l) => l.id === id)!.hypothesis;
const membersBody = {
  ...specFixtures.members,
  dimensions: {
    ...specFixtures.members.dimensions,
    lever: members.map((m) => ({ ...m, attrs: { ...m.attrs, hypothesis: hypothesisOf(m.key) } })),
  },
};

// Families as tier 2 would push them: lever order of the library, three families.
const FAMILY_OF: Record<string, { key: string; label: string }> = {
  L01: { key: 'labour', label: 'Labour' },
  L02: { key: 'labour', label: 'Labour' },
  L03: { key: 'labour', label: 'Labour' },
  L04: { key: 'labour', label: 'Labour' },
  L05: { key: 'labour', label: 'Labour' },
  L06: { key: 'labour', label: 'Labour' },
  L07: { key: 'labour', label: 'Labour' },
  L08: { key: 'labour', label: 'Labour' },
  L09: { key: 'technology', label: 'Technology' },
  L10: { key: 'technology', label: 'Technology' },
  L11: { key: 'technology', label: 'Technology' },
  L12: { key: 'technology', label: 'Technology' },
  L13: { key: 'technology', label: 'Technology' },
  L14: { key: 'technology', label: 'Technology' },
  L15: { key: 'platforms', label: 'Platforms & avoidance' },
  L16: { key: 'platforms', label: 'Platforms & avoidance' },
  L17: { key: 'platforms', label: 'Platforms & avoidance' },
};
const leverKeys = members.map((m) => m.key as string);
const familyKeys = [...new Set(leverKeys.map((k) => FAMILY_OF[k]!.key))];
const iy = (k: string) => cell('lev.iy', k);
const familyValue = (fk: string) =>
  leverKeys.filter((k) => FAMILY_OF[k]!.key === fk).reduce((a, k) => a + iy(k), 0);
const families = familyKeys.map((fk) => ({
  key: fk,
  label: FAMILY_OF[leverKeys.find((k) => FAMILY_OF[k]!.key === fk)!]!.label,
  value: familyValue(fk),
  levers: leverKeys.filter((k) => FAMILY_OF[k]!.key === fk),
}));
// UAT-05: tier 2's annualised view per broad category (Σ lev.rr and its share of res.tot_rr), as the fixture builds it.
const rr = (k: string) => cell('lev.rr', k);
const RR_TOTAL = cell('res.tot_rr');
const familiesPayload = {
  total: cell('res.tot_iy'),
  families,
  groups: families.map((f) => {
    const runRate = f.levers.reduce((a, k) => a + rr(k), 0);
    return { ...f, families: [f.key], runRate, runRateShare: runRate / RR_TOTAL };
  }),
  runRateTotal: RR_TOTAL,
};
const SCALE = Math.max(...leverKeys.map(iy));
const monthlyOf = (k: string) => Array.from({ length: 12 }, (_, i) => (iy(k) * (i + 1)) / 78);
const monthlyPayload = {
  families: familyKeys.map((fk) => ({
    key: fk,
    values: Array.from({ length: 12 }, (_, i) =>
      leverKeys.filter((k) => FAMILY_OF[k]!.key === fk).reduce((a, k) => a + monthlyOf(k)[i]!, 0),
    ),
  })),
  levers: leverKeys.map((k) => ({ key: k, family: FAMILY_OF[k]!.key, values: monthlyOf(k) })),
};
const view = (name: string, payload: unknown) => ({
  v: 1 as const,
  type: 'view' as const,
  view: name,
  params: {},
  seq: null,
  payload,
});

/** SQW-01: tier 2's quality view with a row for L10 (the fixture's shape; its shares and amounts are test data). */
const SHARES = { hard: 1, recurring: 1, capex: 0.2, avoid: 0 };
const qualityRow = (overridden: Partial<Record<'hard' | 'recurring' | 'capex' | 'avoid', boolean>> = {}, effective = SHARES) => ({
  ...qualityRouteFixtures.qualityRead.response.levers[0]!,
  lever: 'L10',
  label: memberLabel('L10'),
  defaults: SHARES,
  effective,
  overridden: { hard: false, recurring: false, capex: false, avoid: false, ...overridden },
});
const qualityView = (row: ReturnType<typeof qualityRow>) => ({ ...qualityRouteFixtures.qualityRead.response, levers: [row] });

/** `GET /scenarios/:id/inputs` for a preset: the lever parameter cells of its snapshot. */
function inputsBody(snapshot: typeof C) {
  const inputs = Object.entries(snapshot.cells).flatMap(([c, value]) => {
    const m = /^(lev\.L\d+\.[a-z_0-9]+)\[(.*)\]$/.exec(c);
    if (!m) return [];
    return [
      {
        var: m[1]!,
        member: m[2]!,
        value,
        from: 'scenario',
        fromScenarioId: snapshot.scenarioId,
        confidence: null,
        note: null,
      },
    ];
  });
  return { scenarioId: snapshot.scenarioId, version: snapshot.version, inputs, overrides: [] };
}

// ---------------------------------------------------------------------------------------------
// tier 2 double (msw) + the contract's mock session
// ---------------------------------------------------------------------------------------------

const server = setupServer();
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  window.scrollTo = () => undefined;
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  viewStore.getState().clearSelection();
});
afterAll(() => server.close());

const fx = coreRouteFixtures;

let studiesBody = studiesRouteFixtures.studiesView.response;
afterEach(() => {
  studiesBody = studiesRouteFixtures.studiesView.response;
});

async function mount(search = '', families: unknown = familiesPayload, quality: ReturnType<typeof qualityView> = qualityView(qualityRow())) {
  const posts: ChangesetRequest[] = [];
  const qualityPosts: { lever: string; body: Record<string, unknown> }[] = [];
  const dialPosts: { a: string; b: string; body: Record<string, unknown> }[] = [];
  server.use(
    http.get(`${BASE}/api/t/:tenant/studies`, () => HttpResponse.json(studiesBody)),
    http.get(`${BASE}${apiRoutes.bundle.path}`, () => HttpResponse.json(specFixtures.bundle)),
    http.get(`${BASE}${apiRoutes.members.path}`, () => HttpResponse.json(membersBody)),
    http.get(`${BASE}${apiRoutes.scenarios.path}`, () => HttpResponse.json(specFixtures.scenarios)),
    http.get(`${BASE}${apiRoutes.scenarioInputs.path}`, ({ params }) => {
      const id = String(params['id']);
      return HttpResponse.json(
        inputsBody(id === D.scenarioId ? D : id === C.scenarioId ? C : { ...C, cells: {} }),
      );
    }),
    http.get(`${BASE}${apiRoutes.tenants.path}`, () =>
      HttpResponse.json({ tenants: [{ ...coreRouteFixtures.tenants.response.tenants[0]!, slug: tenant, role: 'owner' }] }),
    ),
    http.get(`${BASE}${apiRoutes.qualityRead.path}`, () => HttpResponse.json(quality)),
    http.post(`${BASE}${apiRoutes.qualityOverride.path}`, async ({ request, params }) => {
      const body = (await request.json()) as Record<string, unknown>;
      qualityPosts.push({ lever: String(params['lever']), body });
      const own = Object.fromEntries(['hard', 'recurring', 'capex', 'avoid'].filter((k) => body[k] !== undefined).map((k) => [k, body[k] !== null]));
      const effective = { ...SHARES, ...Object.fromEntries(Object.entries(body).filter(([k, v]) => k in SHARES && v !== null)) };
      return HttpResponse.json(qualityView(qualityRow(own, effective as typeof SHARES)));
    }),
    http.get(`${BASE}${apiRoutes.interactionsRead.path}`, () => HttpResponse.json(interactionRouteFixtures.interactionsRead.response)),
    http.post(`${BASE}${apiRoutes.interactionsOverride.path}`, async ({ request, params }) => {
      const body = (await request.json()) as { factor: number | null };
      dialPosts.push({ a: String(params['a']), b: String(params['b']), body });
      const base = interactionRouteFixtures.interactionsRead.response;
      const pair = base.pairs[0]!;
      const factor = body.factor ?? pair.defaultFactor;
      return HttpResponse.json({ ...base, pairs: [{ ...pair, factor, overridden: body.factor !== null, adjustment: factor * pair.base }] });
    }),
    http.post(`${BASE}${apiRoutes.changesetApply.path}`, async ({ request }) => {
      posts.push((await request.json()) as ChangesetRequest);
      return HttpResponse.json(fx.changesetApply.response);
    }),
  );
  const mock = createMockSession({
    views: [
      view('levers.families', families),
      view('levers.scale', { max: SCALE }),
      view('levers.monthly', monthlyPayload),
    ] as never,
  });
  const frames: (() => void)[] = [];
  const session = createSessionClient({
    tenant,
    scenario: scenarioId,
    origin: 'ws://localhost:8080',
    connect: mock.connect,
    requestFrame: (cb) => void frames.push(cb),
    random: () => 0,
  });

  function Screen() {
    const s = moduleRoute.useSearch();
    // As the app's module route does: the URL's selection goes to the view store.
    useEffect(() => viewStore.getState().syncSelection(s), [s]);
    return (
      <GlassProvider frameSampling={false}>
        <BindProvider tenant={tenant} scenarioId={scenarioId} session={session}>
          <Levers />
        </BindProvider>
      </GlassProvider>
    );
  }
  const rootRoute = createRootRoute({ component: Outlet, validateSearch: parseViewSearch });
  const moduleRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '$tenant/$scenario/$module',
    component: Screen,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([moduleRoute]),
    history: createMemoryHistory({ initialEntries: [`/${tenant}/${scenarioId}/levers${search}`] }),
  });
  const rendered = render(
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
  const until = async (check: () => void) => {
    for (let i = 0; ; i++) {
      await settle();
      try {
        check();
        return;
      } catch (e) {
        if (i > 40) throw e;
      }
    }
  };
  await screen.findByRole('heading', { name: 'Levers' });
  return { posts, qualityPosts, dialPosts, mock, router, settle, until, rendered };
}

const row = (lever: string) =>
  document.querySelector<HTMLElement>(`[data-lever="${lever}"]`)!.closest('li')!;
const detail = () => document.querySelector<HTMLElement>('[data-lever-detail]')!;
const shown = (el: Element) => el.querySelector<HTMLElement>('[data-value]')?.dataset['value'];

// ---------------------------------------------------------------------------------------------

describe('AC1: categories and the category\'s levers (UAT-05)', () => {
  it('STU-01 marks a lever a study wrote with the evidence flask, and no other', async () => {
    const view = studiesRouteFixtures.studiesView.response;
    studiesBody = { ...view, backed: { ...view.backed, levers: [{ lever: 'L01', study: 'dev', runId: 'run-dev-1' }] } };
    const t = await mount();
    await t.until(() => expect(row('L01').querySelector('[data-evidence="L01"]')).toBeTruthy());
    expect(document.querySelectorAll('[data-evidence]')).toHaveLength(1);
    // the mark opens that study at its result
    const href = row('L01').querySelector('a[data-evidence="L01"]')!.getAttribute('href')!;
    expect(href).toContain('step=result');
    expect(href).toMatch(/study=/);
  });

  it('lists the broad categories with tier 2\'s totals; the middle card shows the selected category\'s levers', async () => {
    const t = await mount();
    await t.until(() => expect(row('L01').querySelector('[data-value]')).toBeTruthy());

    const cats = screen.getByRole('list', { name: 'Categories' });
    const buttons = within(cats).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('data-lever-group'))).toEqual(familiesPayload.groups.map((g) => g.key));
    for (const g of familiesPayload.groups) {
      const total = document.querySelector<HTMLElement>(`[data-family-total="${g.key}"]`)!;
      expect(total.dataset['value']).toBe(String(g.value));
      expect(total.textContent).toBe(fmt.money(g.value));
    }
    // the first lever's category is selected; only its levers are listed, beside the detail
    expect(within(cats).getByRole('button', { pressed: true }).getAttribute('data-lever-group')).toBe('labour');
    expect(screen.getByRole('heading', { name: 'Levers · Labour' })).toBeTruthy();
    const listed = [...document.querySelectorAll<HTMLElement>('.gp-lv-list [data-lever]')].map((e) => e.dataset['lever']);
    expect(listed).toEqual(families.find((f) => f.key === 'labour')!.levers);
    for (const k of listed) {
      const li = row(k!);
      expect(within(li).getByRole('button', { name: memberLabel(k!) })).toBeTruthy();
      expect(within(li).getByRole('switch', { name: `${memberLabel(k!)} on` })).toHaveProperty(
        'checked',
        cell('lev.on', k!) === 1,
      );
      expect(shown(li)).toBe(String(iy(k!)));
      const bar = li.querySelector<HTMLElement>('.gp-lv-bar > i')!;
      expect(bar.style.getPropertyValue('--max')).toBe(String(SCALE));
      expect(bar.style.getPropertyValue('--value')).toBe(String(iy(k!)));
    }
    // a category opens on its first lever (?lever=)
    fireEvent.click(within(cats).getByRole('button', { name: /Technology/ }));
    await t.until(() => expect(t.router.state.location.search).toEqual({ lever: 'L09' }));
    await t.until(() => expect(screen.getByRole('heading', { name: 'Levers · Technology' })).toBeTruthy());
    expect(document.querySelector('.gp-lv-list [data-lever="L01"]')).toBeNull();
  });

  it('the lev.on toggle commits the opposite value for that lever', async () => {
    const t = await mount();
    await t.until(() => expect(row('L03')).toBeTruthy());
    const sw = within(row('L03')).getByRole('switch', { name: `${memberLabel('L03')} on` });
    await t.until(() => expect((sw as HTMLInputElement).checked).toBe(true));
    fireEvent.click(sw);
    await waitFor(() => expect(t.posts).toHaveLength(1));
    expect(t.posts[0]!.changes).toEqual([
      { target: 'variable', key: 'lev.on', member: 'L03', value: 0 },
    ]);
  });
});

describe('AC2: lever detail (L10)', () => {
  it('shows chips, in-year / run-rate / one-time, sliders with ghosts, start and ramp, dial and the hypothesis', async () => {
    const t = await mount('?lever=L10');
    await t.until(() => expect(shown(detail().querySelector('.gp-lv-kpi')!)).toBeDefined());
    const d = detail();

    expect(within(d).getByRole('heading', { name: memberLabel('L10') })).toBeTruthy();
    expect(d.querySelector('[data-chip="id"]')!.textContent).toBe('L10');
    expect(d.querySelector('[data-chip="category"]')!.textContent).toBe('Technology');
    expect(d.querySelector('[data-chip="confidence"]')!.textContent).toBe(
      `Confidence ${fmt.pct(cell('lev.conf', 'L10'))}`,
    );

    const [kIy, kRr, kOt] = Array.from(d.querySelectorAll<HTMLElement>('.gp-lv-kpi'));
    expect(shown(kIy!)).toBe(String(cell('lev.iy', 'L10')));
    expect(shown(kRr!)).toBe(String(cell('lev.rr', 'L10')));
    expect(shown(kOt!)).toBe(String(cell('lev.ot', 'L10')));
    expect(kIy!.textContent).toContain(fmt.money(cell('lev.iy', 'L10')));

    // One slider per lev.L10.* parameter of the registry; estimates are locked.
    const params = specFixtures.bundle.variables.filter(
      (v) => v.id.startsWith('lev.L10.') && v.ui.control === 'slider',
    );
    expect(params.length).toBeGreaterThan(0);
    for (const p of params) {
      const slider = await within(d).findByRole('slider', { name: p.label });
      expect(slider).toHaveProperty('value', String(cell(p.id)));
      expect(slider.closest('[data-variant]')!.getAttribute('data-variant')).toBe(
        p.kind === 'decision' ? 'decision' : 'estimate',
      );
    }
    // C and D ghosts for a decision slider, read from the scenarios' inputs.
    const shelf = bundleVar('lev.L10.shelf');
    const text = (v: number) => formatByUnit(v, shelf.unit, shelf.step!);
    await waitFor(() =>
      expect(
        within(d).getByText(
          `Reference marks: C ${text(cell('lev.L10.shelf'))}, D ${text(D.cells['lev.L10.shelf[]'] as number)}`,
        ),
      ).toBeTruthy(),
    );

    // Timing: start select and ramp (UAT-05: the month-by-month cells moved to Build's Tune step).
    const start = within(d).getByRole('combobox', { name: 'Start' });
    await t.until(() =>
      expect((start as HTMLSelectElement).value).toBe(String(cell('lev.start', 'L10'))),
    );
    expect(within(start).getAllByRole('option')).toHaveLength(12);
    expect(d.textContent).toContain(
      formatByUnit(
        cell('lev.ramp', 'L10'),
        bundleVar('lev.ramp').unit,
        bundleVar('lev.ramp').step!,
      ),
    );
    expect(d.querySelectorAll('.gp-lv-cells li')).toHaveLength(0);

    // Confidence is a dial; the hypothesis line is the library text.
    const dial = within(d).getByRole('slider', { name: 'Confidence' });
    expect(dial.getAttribute('aria-valuenow')).toBe(String(cell('lev.conf', 'L10')));
    expect(d.querySelector('.gp-lv-hyp')!.textContent).toBe(hypothesisOf('L10'));
  });

  it('the start select commits lev.start for the lever through tier 2', async () => {
    const t = await mount('?lever=L10');
    await t.until(() => expect(detail()).toBeTruthy());
    const start = within(detail()).getByRole('combobox', { name: 'Start' });
    await t.until(() => expect((start as HTMLSelectElement).value).toBe('2'));
    fireEvent.change(start, { target: { value: '4' } });
    await waitFor(() => expect(t.posts).toHaveLength(1));
    expect(t.posts[0]!.changes).toEqual([
      { target: 'variable', key: 'lev.start', member: 'L10', value: 4 },
    ]);
  });

  it('the confidence dial edits lev.conf: a click at an angle and the keyboard both commit through tier 2 (UAT-06)', async () => {
    const t = await mount('?lever=L10');
    await t.until(() => expect(within(detail()).getByRole('slider', { name: 'Confidence' })).toBeTruthy());
    const dial = within(detail()).getByRole('slider', { name: 'Confidence' });
    const def = bundleVar('lev.conf');
    dial.getBoundingClientRect = () => ({ left: 0, top: 0, width: 96, height: 96, right: 96, bottom: 96, x: 0, y: 0, toJSON: () => ({}) });
    // the top of the dial is the middle of the range
    fireEvent.pointerDown(dial, { clientX: 48, clientY: 0, pointerId: 1 });
    fireEvent.pointerUp(dial, { pointerId: 1 });
    const mid = def.min! + (def.max! - def.min!) / 2;
    if (Math.abs(mid - cell('lev.conf', 'L10')) > def.step! / 2) {
      await waitFor(() => expect(t.posts).toHaveLength(1));
      const change = t.posts[0]!.changes[0]!;
      expect(change).toMatchObject({ target: 'variable', key: 'lev.conf', member: 'L10' });
      expect(Math.abs((change.value as number) - mid)).toBeLessThanOrEqual(def.step!);
    }
    const before = t.posts.length;
    fireEvent.keyDown(dial, { key: 'End' });
    await waitFor(() => expect(t.posts).toHaveLength(before + 1));
    expect(t.posts.at(-1)!.changes).toEqual([{ target: 'variable', key: 'lev.conf', member: 'L10', value: def.max }]);
  });
});

describe('SQW-01: the quality row of a lever', () => {
  const quality = () => detail().querySelector<HTMLElement>('[data-quality-lever="L10"]')!;
  const axis = (key: string) => quality().querySelector<HTMLElement>(`[data-axis="${key}"]`)!;

  it('four shares with tier 2\'s defaults as ghosts; none marked while none is the tenant\'s own', async () => {
    const t = await mount('?lever=L10');
    await t.until(() => expect(detail().querySelector('[data-quality-lever]')).toBeTruthy());
    for (const [key, label, value] of [['hard', 'Hard', 1], ['recurring', 'Recurring', 1], ['capex', 'Capex', 0.2], ['avoid', 'Avoidance', 0]] as const) {
      const slider = within(axis(key)).getByRole('slider', { name: label });
      expect(slider).toHaveProperty('value', String(value));
      expect(axis(key).hasAttribute('data-overridden')).toBe(false);
    }
    expect(within(quality()).queryAllByRole('button', { name: /Reset to default/ })).toHaveLength(0);
    expect(within(axis('capex')).getByText(/Reference marks: Default 20%/)).toBeTruthy();
  });

  it('a commit writes the axis through tier 2 (not a scenario value) and marks it as the tenant\'s own, with a reset', async () => {
    const t = await mount('?lever=L10');
    await t.until(() => expect(detail().querySelector('[data-quality-lever]')).toBeTruthy());
    const slider = within(axis('avoid')).getByRole('slider', { name: 'Avoidance' });
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    fireEvent.keyUp(slider, { key: 'ArrowRight' });
    await waitFor(() => expect(t.qualityPosts).toHaveLength(1));
    expect(t.qualityPosts[0]).toEqual({ lever: 'L10', body: { scenarioId: C.scenarioId, avoid: 0.05 } });
    expect(t.posts).toHaveLength(0);
    await waitFor(() => expect(axis('avoid').hasAttribute('data-overridden')).toBe(true));
    fireEvent.click(within(axis('avoid')).getByRole('button', { name: 'Reset to default: Avoidance' }));
    await waitFor(() => expect(t.qualityPosts).toHaveLength(2));
    expect(t.qualityPosts[1]!.body).toEqual({ scenarioId: C.scenarioId, avoid: null });
    await waitFor(() => expect(axis('avoid').hasAttribute('data-overridden')).toBe(false));
  });

  it('an own value is marked from the start', async () => {
    const t = await mount('?lever=L10', familiesPayload, qualityView(qualityRow({ hard: true }, { ...SHARES, hard: 0.5 })));
    await t.until(() => expect(axis('hard').hasAttribute('data-overridden')).toBe(true));
    expect(within(axis('hard')).getByRole('slider', { name: 'Hard' })).toHaveProperty('value', '0.5');
    expect(within(axis('hard')).getByRole('button', { name: 'Reset to default: Hard' })).toBeTruthy();
    expect(axis('recurring').hasAttribute('data-overridden')).toBe(false);
  });
});

describe('LIX-01: the Interactions view', () => {
  const ix = interactionRouteFixtures.interactionsRead.response;
  const open = async (t: Awaited<ReturnType<typeof mount>>) => {
    await t.until(() => expect(document.querySelector('[data-lever-detail]')).toBeTruthy());
    fireEvent.click(await screen.findByRole('button', { name: 'Interactions' }));
    return screen.findByTestId('interactions');
  };

  it('stays out of the way until asked: the levers view shows', async () => {
    const t = await mount('?lever=L10');
    await t.until(() => expect(document.querySelector('[data-lever-detail]')).toBeTruthy());
    expect(screen.queryByTestId('interactions')).toBeNull();
    expect(screen.getByRole('button', { name: 'Interactions' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('draws tier 2\'s matrix: net to adjusted, a cell only for a pair tier 2 sends, the engine dot, the top overlaps', async () => {
    const t = await mount('?lever=L10');
    const view = await open(t);
    expect(within(view).getByTestId('interactions-adjusted').textContent).toBe(fmt.money(ix.adjustedNet));
    expect(within(view).getByTestId('interactions-adjustment').textContent).toBe(fmt.signed(-ix.adjustment));
    const grid = within(view).getByRole('grid', { name: 'Lever interactions' });
    const cells = grid.querySelectorAll('button.gp-ix-cell');
    expect(cells).toHaveLength(ix.pairs.length);
    expect(cells[0]!.getAttribute('data-pair')).toBe('lv_a,lv_b');
    expect(cells[0]!.hasAttribute('data-engine')).toBe(true);
    expect(cells[0]!.hasAttribute('data-own')).toBe(false);
    const top = within(within(view).getByTestId('interactions-top')).getAllByRole('button');
    expect(top).toHaveLength(ix.top.length);
    expect(t.dialPosts).toHaveLength(0);
  });

  it('a cell opens the pair: what is in the model, the pools, the effect and the dial with the default ghost', async () => {
    const t = await mount('?lever=L10');
    const view = await open(t);
    const p = ix.pairs[0]!;
    expect(within(view).getByTestId('interaction-pair')).toBeTruthy(); // the largest overlap is open at first
    fireEvent.click(view.querySelector('button.gp-ix-cell')!);
    expect(within(view).getByTestId('interaction-engine').textContent).toBe(fmt.money(p.engine));
    expect(within(view).getByTestId('interaction-pools').textContent).toBe(p.pools.join(', '));
    expect(within(view).getByTestId('interaction-effect').textContent).toBe(fmt.money(p.adjustment));
    const dial = within(view).getByTestId('interaction-dial');
    expect(within(dial).getByRole('slider', { name: 'Extra overlap' })).toHaveProperty('value', String(p.factor));
    expect(within(dial).getByText(/Reference marks: Default 10%/)).toBeTruthy();
    expect(within(dial).queryByRole('button', { name: 'Reset to default' })).toBeNull();
  });

  it('a commit writes the dial through tier 2 (not a scenario value), marks it as the tenant\'s own and resets', async () => {
    const t = await mount('?lever=L10');
    const view = await open(t);
    const slider = within(within(view).getByTestId('interaction-dial')).getByRole('slider', { name: 'Extra overlap' });
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    fireEvent.keyUp(slider, { key: 'ArrowRight' });
    await waitFor(() => expect(t.dialPosts).toHaveLength(1));
    expect(t.dialPosts[0]!.a).toBe('lv_a');
    expect(t.dialPosts[0]!.b).toBe('lv_b');
    expect(t.dialPosts[0]!.body['scenarioId']).toBe(C.scenarioId);
    expect(t.dialPosts[0]!.body['factor'] as number).toBeCloseTo(0.15, 9);
    expect(t.posts).toHaveLength(0);
    await waitFor(() => expect(view.querySelector('[data-testid="interaction-dial"]')!.hasAttribute('data-overridden')).toBe(true));
    fireEvent.click(within(view).getByRole('button', { name: 'Reset to default' }));
    await waitFor(() => expect(t.dialPosts).toHaveLength(2));
    expect(t.dialPosts[1]!.body['factor']).toBeNull();
    await waitFor(() => expect(view.querySelector('[data-testid="interaction-dial"]')!.hasAttribute('data-overridden')).toBe(false));
  });
});

describe('AC3: savings by category, annualised (UAT-05)', () => {
  it('a pie of tier 2\'s run-rate per category and its share, the run-rate total in the hole; no all-levers card, no month chart', async () => {
    const t = await mount('?lever=L10');
    const pie = await screen.findByRole('heading', { name: 'Savings by category · annualised' });
    const panel = pie.closest('section')!;
    await t.until(() => expect(within(panel).getByRole('img', { name: 'Run-rate savings by lever category' })).toBeTruthy());
    const rows = [...panel.querySelectorAll<HTMLElement>('[data-legend]')];
    expect(rows.map((r) => r.dataset['legend'])).toEqual(familiesPayload.groups.map((g) => g.key));
    for (const [i, g] of familiesPayload.groups.entries()) {
      expect(rows[i]!.textContent).toBe(`${g.label}${fmt.money(g.runRate)}${fmt.pct(g.runRateShare, { digits: 0 })}`);
    }
    expect(panel.querySelector('.gp-pie-centre')!.textContent).toBe(fmt.money(RR_TOTAL));
    expect(panel.querySelectorAll('.gp-pie-slice')).toHaveLength(familiesPayload.groups.length);
    // expandable like every card
    expect(within(panel).getByRole('button', { name: /^Expand Savings by category/ })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'All levers · in-year' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Monthly savings in 2027 by lever family' })).toBeNull();
  });
});

describe('AC4: deep link', () => {
  it('?lever=L10 selects the lever and its category; a click moves ?lever=', async () => {
    const t = await mount('?lever=L10');
    await t.until(() => expect(row('L10').getAttribute('aria-current')).toBe('true'));
    expect(row('L09').getAttribute('aria-current')).toBeNull();
    expect(within(detail()).getByRole('heading', { name: memberLabel('L10') })).toBeTruthy();

    fireEvent.click(within(row('L09')).getByRole('button', { name: memberLabel('L09') }));
    await t.until(() => expect(t.router.state.location.search).toEqual({ lever: 'L09' }));
    await t.until(() => expect(row('L09').getAttribute('aria-current')).toBe('true'));
    expect(within(detail()).getByRole('heading', { name: memberLabel('L09') })).toBeTruthy();
  });

  it('without ?lever the first listed lever is shown; each listed lever row carries data-lever for the palette', async () => {
    const t = await mount();
    await t.until(() => expect(row('L01').getAttribute('aria-current')).toBe('true'));
    expect(document.querySelectorAll('.gp-lv-list [data-lever]').length).toBe(
      families.find((f) => f.key === 'labour')!.levers.length,
    );
  });
});

describe('AC5: values come from the session or API', () => {
  it('a pushed value replaces the shown one; nothing is derived in tier 1', async () => {
    const t = await mount('?lever=L10');
    await t.until(() => expect(shown(row('L10'))).toBe(String(iy('L10'))));
    act(() => {
      t.mock.emit({
        v: 1,
        type: 'delta',
        seq: null,
        cells: { 'lev.iy[L10]': 12.5, 'res.net[]': 99 },
      });
    });
    await t.until(() => expect(shown(row('L10'))).toBe('12.5'));
    // Category totals are tier 2's view, not a sum of the rows.
    const tech = document.querySelector<HTMLElement>('[data-family-total="technology"]')!;
    expect(tech.dataset['value']).toBe(String(familyValue('technology')));
  });
});

describe('UAT-9: broad lever groups from tier 2', () => {
  // tier 2 splits labour into sub-families (tagged) under one Labour group; platforms is a one-lever group
  const sub = (keys: string[], tag?: string) => ({ levers: keys, ...(tag ? { tag } : {}) });
  const fams = [
    { key: 'Labour (SI)', group: 'labour', ...sub(leverKeys.slice(0, 5), 'SI') },
    { key: 'Labour (location)', group: 'labour', ...sub(leverKeys.slice(5, 8), 'location') },
    { key: 'Technology', group: 'technology', ...sub(leverKeys.slice(8, 16)) },
    { key: 'Mostly locked', group: 'locked', ...sub(leverKeys.slice(16)) },
  ].map((f) => ({ ...f, label: f.key, value: f.levers.reduce((a, k) => a + iy(k), 0) }));
  const grouped = {
    total: cell('res.tot_iy'),
    families: fams,
    groups: [
      { key: 'labour', label: 'Labour', families: ['Labour (SI)', 'Labour (location)'], levers: leverKeys.slice(0, 8), value: 101 },
      { key: 'technology', label: 'Technology', families: ['Technology'], levers: leverKeys.slice(8, 16), value: 202 },
      { key: 'locked', label: 'Core platforms (mostly locked)', families: ['Mostly locked'], levers: leverKeys.slice(16), value: 303 },
    ],
  };

  it('one category per group with tier 2\'s total and lever count; each listed lever shows its tag', async () => {
    const t = await mount('', grouped);
    await t.until(() => expect(row(leverKeys[0]!).querySelector('[data-value]')).toBeTruthy());
    const cats = screen.getByRole('list', { name: 'Categories' });
    expect(within(cats).getAllByRole('button').map((b) => b.querySelector('.gp-lv-cat-name')!.textContent)).toEqual([
      'Labour',
      'Technology',
      'Core platforms (mostly locked)',
    ]);
    expect(document.querySelector<HTMLElement>('[data-family-total="labour"]')!.dataset['value']).toBe('101');
    expect(document.querySelector<HTMLElement>('[data-family-total="technology"]')!.textContent).toBe(fmt.money(202));
    expect(within(cats).getByRole('button', { name: /Core platforms/ }).textContent).toContain('1 lever');
    expect(row(leverKeys[0]!).querySelector('[data-lever-tag]')!.textContent).toBe('SI');
    expect(row(leverKeys[6]!).querySelector('[data-lever-tag]')!.textContent).toBe('location');
    // the lever list itself repeats no total: totals sit on the categories only
    expect(document.querySelectorAll('.gp-lv-list-wrap [data-family-total]')).toHaveLength(0);
    // a server that predates the annualised view: the pie draws no slice rather than guessing
    expect(document.querySelectorAll('[data-testid="levers-pie"] .gp-pie-slice')).toHaveLength(0);
  });
});

describe('G12: accessibility', () => {
  it('has no axe violations', async () => {
    const t = await mount('?lever=L10');
    await t.until(() => expect(shown(row('L10'))).toBe(String(iy('L10'))));
    await t.until(() =>
      expect(within(detail()).getByRole('combobox', { name: 'Start' })).toBeTruthy(),
    );
    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  });
});
