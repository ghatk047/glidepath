// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import axe from 'axe-core';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  BenchmarkId,
  MarketBenchmarkCategory,
  ScenarioId,
  TenantSlug,
  apiRoutes,
  benchmarkRoutes,
  type BenchmarkOverrideRequest,
  type BenchmarksResponse,
  type MarketBenchmark,
  type MembershipRole,
} from '@glidepath/api-contract';
import {
  benchmarkRouteFixtures,
  coreRouteFixtures,
  createMockSession,
  presetSnapshot,
  specFixtures,
} from '@glidepath/api-contract/testing';
import { DataProvider, createDataClient, createServerState } from '../../data';
import { GlobalLayout } from '../../global/shell';
import { createSessionClient } from '../../session';
import { Benchmarks } from './index';
import { dayOf, hostOf, showUnit, showValue } from './format';

// ---------------------------------------------------------------------------------------------
// Fixtures: the contract's benchmark wire fixtures (tenant `zz`-style rows, example.org sources) plus a few rows of
// the shapes the real snapshot holds (percent points, USD/hour rates, a second vCPU-hour rate for the peers list).
// Every expected string is read through the module's formatter from these bodies, never typed in an assertion.
// ---------------------------------------------------------------------------------------------

const BASE = 'http://tier2.test';
const fx = coreRouteFixtures;
const tenant = TenantSlug.parse(specFixtures.tenant);
const C = presetSnapshot('C');
const PRESET_C = ScenarioId.parse(C.scenarioId);
const [VCPU, WAGE] = benchmarkRouteFixtures.benchmarksList.response.benchmarks as unknown as MarketBenchmark[];

type RowInit = Omit<Partial<MarketBenchmark>, 'id'> & { id: string; name: string };
const row = (over: RowInit): MarketBenchmark => ({
  ...VCPU!,
  override: null,
  ...over,
  id: BenchmarkId.parse(over.id),
  effective: over.effective ?? over.value ?? VCPU!.value,
});
const VCPU_B = row({ id: 'cloud.vcpu_hour.general.eu', name: 'General-purpose vCPU-hour, EU', value: 0.052, region: 'eu-west-1' });
const HOURLY = row({
  id: 'labor.contractor.hourly',
  name: 'Contract engineer, hourly rate',
  category: 'labor_contingent',
  value: 94.5,
  unit: 'USD/hour',
  region: 'US',
  confidence: 'L',
  source: { title: 'Example rate card', url: 'https://example.org/rates/contractor' },
});
const RATIO = row({
  id: 'ratio.it_spend.airlines',
  name: 'Airlines IT spend as % of revenue',
  category: 'spend_ratio',
  value: 3.6,
  unit: '% of revenue',
  region: 'global',
  confidence: 'M',
  source: { title: 'Example survey', url: 'https://example.org/survey' },
});
const SEED: MarketBenchmark[] = [VCPU!, VCPU_B, { ...WAGE!, override: null, effective: WAGE!.value }, HOURLY, RATIO];
const ORDER = MarketBenchmarkCategory.options as readonly string[];
const OVERRIDE_BY = 'Pat Owner';
const OVERRIDE_AT = '2026-12-04T10:04:00.000Z';
const NEW_VALUE = 0.041;

// ---------------------------------------------------------------------------------------------
// tier 2 double (msw): a stateful snapshot, the filters of the real route, the override write
// ---------------------------------------------------------------------------------------------

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => server.close());

const problem = (status: number, title: string, detail: string) =>
  HttpResponse.json({ type: 'about:blank', title, status, detail }, { status, headers: { 'content-type': 'application/problem+json' } });

interface ServeOpts {
  role?: MembershipRole;
  /** Refuse every override with this problem. */
  refuse?: { status: number; detail: string };
}
interface Served {
  gets: URLSearchParams[];
  posts: { id: string; body: BenchmarkOverrideRequest }[];
}

function serve(opts: ServeOpts = {}): Served {
  const served: Served = { gets: [], posts: [] };
  let rows: MarketBenchmark[] = SEED.map((r) => ({ ...r }));
  server.use(
    http.get(`${BASE}${apiRoutes.me.path}`, () => HttpResponse.json(fx.me.response)),
    http.get(`${BASE}${apiRoutes.tenants.path}`, () =>
      HttpResponse.json({ tenants: [{ ...fx.tenants.response.tenants[0]!, slug: tenant, role: opts.role ?? 'editor' }] }),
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
    http.get(`${BASE}${benchmarkRoutes.benchmarksList.path}`, ({ request }) => {
      const sp = new URL(request.url).searchParams;
      served.gets.push(sp);
      const q = sp.get('q')?.toLowerCase();
      const shown = rows.filter(
        (r) =>
          (!sp.get('category') || r.category === sp.get('category')) &&
          (!sp.get('region') || r.region === sp.get('region')) &&
          (!q || r.name.toLowerCase().includes(q)),
      );
      const body: BenchmarksResponse = {
        asOf: rows.map((r) => r.asOf).sort().at(-1) ?? null,
        categories: ORDER.filter((c) => rows.some((r) => r.category === c)) as BenchmarksResponse['categories'],
        benchmarks: shown,
      };
      return HttpResponse.json(body);
    }),
    http.post(`${BASE}${benchmarkRoutes.benchmarkOverride.path}`, async ({ params, request }) => {
      const id = String(params['id']);
      const body = (await request.json()) as BenchmarkOverrideRequest;
      served.posts.push({ id, body });
      if (opts.refuse) return problem(opts.refuse.status, 'Refused', opts.refuse.detail);
      const cur = rows.find((r) => r.id === id);
      if (!cur) return problem(404, 'Not found', 'No such market benchmark. Check the benchmark id.');
      const next: MarketBenchmark =
        body.value === null
          ? { ...cur, override: null, effective: cur.value }
          : { ...cur, override: { value: body.value, by: OVERRIDE_BY, at: OVERRIDE_AT }, effective: body.value };
      rows = rows.map((r) => (r.id === id ? next : r));
      return HttpResponse.json(next);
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
  function Screen() {
    return (
      <GlobalLayout tenant={tenant} scenarioId={PRESET_C} module="benchmarks" session={session} glass={{ frameSampling: false }}>
        <Benchmarks searchDelayMs={0} />
      </GlobalLayout>
    );
  }
  const rootRoute = createRootRoute({ component: Outlet });
  const moduleRoute = createRoute({ getParentRoute: () => rootRoute, path: '$tenant/$scenario/$module', component: Screen });
  const router = createRouter({
    routeTree: rootRoute.addChildren([moduleRoute]),
    history: createMemoryHistory({ initialEntries: [`/${tenant}/${PRESET_C}/benchmarks`] }),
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
  const main = () => screen.getByRole('main', { name: 'Market benchmarks' });
  const table = () => within(main()).getByRole('table', { name: 'Market benchmarks' });
  const tr = (id: string) => table().querySelector(`tr[data-id="${id}"]`) as HTMLElement;
  return { served, view, settle, until, main, table, tr };
}

type Mounted = Awaited<ReturnType<typeof mount>>;
const ready = async (t: Mounted) => {
  await t.until(() => {
    expect(t.served.gets.length).toBeGreaterThan(0);
    expect(t.tr(VCPU!.id)).toBeTruthy();
  });
};
const last = (t: Mounted) => t.served.gets.at(-1)!;

// ---------------------------------------------------------------------------------------------

describe('BMK-04: formatting by unit', () => {
  it('shows percent points, dollars and plain numbers as published, with no value lost', () => {
    expect(showValue(3.6, '% of revenue')).toBe('3.6%');
    expect(showValue(72, '% discount (up to)')).toBe('72%');
    expect(showValue(3.28, '% of revenue')).toBe('3.28%');
    expect(showValue(0.2016, 'USD/hour')).toBe('$0.2016');
    expect(showValue(0.048, 'USD/vCPU-hour')).toBe('$0.048');
    expect(showValue(94.5, 'USD/hour')).toBe('$94.50');
    expect(showValue(135980, 'USD/year')).toBe('$135,980');
    expect(showValue(1038, 'USD/reservation term')).toBe('$1,038');
    expect(showValue(12, 'seats')).toBe('12');
    expect(showUnit('% of revenue')).toBe('of revenue');
    expect(showUnit('USD/hour')).toBe('USD/hour');
    expect(dayOf('2026-12-04T10:04:00.000Z')).toBe('2026-12-04');
    expect(hostOf('https://example.org/pricing/compute')).toBe('example.org');
  });
});

describe('BMK-04: screen', () => {
  it('shows the snapshot strip, the chips, the region list and a dense row per benchmark', async () => {
    const t = await mount();
    await ready(t);

    // first read has no filter at all
    expect([...t.served.gets[0]!.keys()]).toEqual([]);

    const strip = within(t.main()).getByTestId('benchmarks-strip');
    expect(strip.querySelector('[data-stat="snapshot"]')!.textContent).toBe(VCPU!.asOf);
    expect(strip.querySelector('[data-stat="showing"]')!.textContent).toContain(String(SEED.length));
    expect(strip.querySelector('[data-stat="overridden"]')!.textContent).toBe(String(SEED.filter((r) => r.override).length));

    // chips: All plus the categories the response lists, in its order
    const chips = within(t.main()).getByRole('list', { name: 'Category' });
    const names = within(chips).getAllByRole('button').map((b) => b.textContent);
    expect(names).toEqual(['All', 'Cloud compute', 'FTE cost', 'Rate card', 'Spend ratio']);
    expect(within(chips).getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true');

    // region options from the snapshot
    const regions = within(within(t.main()).getByRole('combobox', { name: 'Region' })).getAllByRole('option').map((o) => o.textContent);
    expect(regions).toEqual(['All regions', ...[...new Set(SEED.map((r) => r.region))].sort((a, b) => a.localeCompare(b))]);

    // one row per benchmark: value + unit by the formatter, region, as-of
    const r = t.tr(VCPU!.id);
    expect(r.textContent).toContain(VCPU!.name);
    expect(r.textContent).toContain(showValue(VCPU!.value, VCPU!.unit));
    expect(r.textContent).toContain(showUnit(VCPU!.unit));
    expect(r.textContent).toContain(VCPU!.region);
    expect(r.textContent).toContain(VCPU!.asOf);
    expect(t.tr(RATIO.id).textContent).toContain(showValue(RATIO.value, RATIO.unit));
    expect(t.table().querySelectorAll('tbody tr')).toHaveLength(SEED.length);
  });

  it('links each source to its page in a new tab, and shows a confidence dot with a text alternative and a legend', async () => {
    const t = await mount();
    await ready(t);
    const link = within(t.tr(VCPU!.id)).getByRole('link') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe(VCPU!.source.url);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.textContent).toBe(hostOf(VCPU!.source.url));
    expect(link.getAttribute('title')).toBe(VCPU!.source.title);

    const dot = within(t.tr(HOURLY.id)).getByText('Confidence low');
    expect(dot.closest('.gp-bm-conf')!.getAttribute('data-level')).toBe('L');
    expect(within(t.tr(VCPU!.id)).getByText('Confidence medium')).toBeTruthy();
    expect(within(t.tr(WAGE!.id)).getByText('Confidence high')).toBeTruthy();
    const legend = within(t.main()).getByRole('list', { name: 'Confidence' });
    expect(within(legend).getAllByRole('listitem').length).toBeGreaterThanOrEqual(3);
  });

  it('shows the selected row with its same-unit peers, ranked by the value in use', async () => {
    const t = await mount();
    await ready(t);
    // the first row is selected until another is picked
    const detail = within(t.main()).getByTestId('benchmarks-detail');
    expect(detail.textContent).toContain(VCPU!.name);
    const peers = within(detail).getByRole('region', { name: `Same unit, ${VCPU!.unit}` });
    const order = within(peers).getAllByRole('listitem').map((li) => li.textContent);
    expect(order).toEqual([
      `${VCPU!.name}${showValue(VCPU!.effective, VCPU!.unit)}`,
      `${VCPU_B.name}${showValue(VCPU_B.effective, VCPU_B.unit)}`,
    ]);
    fireEvent.click(within(t.tr(RATIO.id)).getByRole('button', { name: `Show ${RATIO.name}` }));
    expect(within(t.main()).getByTestId('benchmarks-detail').textContent).toContain(RATIO.name);
    expect(within(t.main()).getByText('No other benchmark uses this unit.')).toBeTruthy();
  });
});

describe('BMK-04: filters go to tier 2', () => {
  it('sends the category from a chip, then the region, then the debounced search; empty ones are left out', async () => {
    const t = await mount();
    await ready(t);

    fireEvent.click(within(t.main()).getByRole('button', { name: 'Rate card' }));
    await t.until(() => {
      expect(last(t).get('category')).toBe('labor_contingent');
      expect(t.table().querySelectorAll('tbody tr')).toHaveLength(SEED.filter((r) => r.category === 'labor_contingent').length);
    });
    expect(last(t).has('q')).toBe(false);
    expect(last(t).has('region')).toBe(false);
    // chips and regions still list the whole snapshot while one category is on
    expect(within(t.main()).getByRole('button', { name: 'Cloud compute' })).toBeTruthy();
    expect(within(t.main()).getByRole('button', { name: 'Rate card' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(within(t.main()).getByRole('combobox', { name: 'Region' })).getAllByRole('option').length).toBeGreaterThan(2);

    // back to All
    fireEvent.click(within(t.main()).getByRole('button', { name: 'All' }));
    await t.until(() => expect(last(t).has('category')).toBe(false));

    fireEvent.change(within(t.main()).getByRole('combobox', { name: 'Region' }), { target: { value: VCPU_B.region } });
    await t.until(() => {
      expect(last(t).get('region')).toBe(VCPU_B.region);
      expect(t.table().querySelectorAll('tbody tr')).toHaveLength(1);
    });

    fireEvent.change(within(t.main()).getByRole('combobox', { name: 'Region' }), { target: { value: '' } });
    fireEvent.change(within(t.main()).getByRole('searchbox', { name: 'Search benchmarks' }), { target: { value: 'airlines' } });
    await t.until(() => {
      expect(last(t).get('q')).toBe('airlines');
      expect(t.table().querySelectorAll('tbody tr')).toHaveLength(1);
      expect(t.tr(RATIO.id)).toBeTruthy();
    });
    expect(last(t).has('region')).toBe(false);

    fireEvent.change(within(t.main()).getByRole('searchbox', { name: 'Search benchmarks' }), { target: { value: 'zzz-nothing' } });
    await t.until(() => within(t.main()).getByText('No benchmarks match.'));
    fireEvent.change(within(t.main()).getByRole('searchbox', { name: 'Search benchmarks' }), { target: { value: '  ' } });
    await t.until(() => {
      expect(last(t).has('q')).toBe(false);
      expect(t.table().querySelectorAll('tbody tr')).toHaveLength(SEED.length);
    });
  });
});

describe('BMK-04: overrides', () => {
  it('sets an override inline, reads again, and shows the value in use next to the market value, who and when', async () => {
    const t = await mount();
    await ready(t);
    const reads = t.served.gets.length;

    fireEvent.click(within(t.tr(VCPU!.id)).getByRole('button', { name: `Edit ${VCPU!.name}` }));
    const input = within(t.tr(VCPU!.id)).getByRole('spinbutton', { name: `Your value for ${VCPU!.name}` }) as HTMLInputElement;
    expect(input.value).toBe(String(VCPU!.effective));
    fireEvent.change(input, { target: { value: String(NEW_VALUE) } });
    fireEvent.click(within(t.tr(VCPU!.id)).getByRole('button', { name: `Save ${VCPU!.name}` }));

    await t.until(() => {
      expect(t.served.posts).toEqual([{ id: VCPU!.id, body: { value: NEW_VALUE } }]);
      // the write is followed by a read, and the row shows what tier 2 sent back
      expect(t.served.gets.length).toBeGreaterThan(reads);
      expect(within(t.tr(VCPU!.id)).getByText(showValue(NEW_VALUE, VCPU!.unit))).toBeTruthy();
    });
    const r = t.tr(VCPU!.id);
    expect(r.getAttribute('data-overridden')).toBe('true');
    expect(within(r).queryByRole('spinbutton')).toBeNull();
    expect(r.textContent).toContain(`market ${showValue(VCPU!.value, VCPU!.unit)}`);
    expect(r.querySelector('.gp-bm-was')!.getAttribute('title')).toBe(`Set by ${OVERRIDE_BY}, ${dayOf(OVERRIDE_AT)}`);
    expect(within(t.main()).getByTestId('benchmarks-strip').querySelector('[data-stat="overridden"]')!.textContent).toBe('1');
    // the detail panel carries both values and who set it
    const detail = within(t.main()).getByTestId('benchmarks-detail');
    expect(detail.querySelector('[data-fact="market"]')!.textContent).toContain(showValue(VCPU!.value, VCPU!.unit));
    expect(detail.querySelector('[data-fact="yours"]')!.textContent).toContain(OVERRIDE_BY);
    expect(detail.querySelector('[data-fact="in-use"]')!.textContent).toContain(showValue(NEW_VALUE, VCPU!.unit));
  });

  it('saves on Enter, cancels on Escape, and sends nothing for a blank value', async () => {
    const t = await mount();
    await ready(t);
    fireEvent.click(within(t.tr(HOURLY.id)).getByRole('button', { name: `Edit ${HOURLY.name}` }));
    const input = within(t.tr(HOURLY.id)).getByRole('spinbutton') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '' } });
    expect((within(t.tr(HOURLY.id)).getByRole('button', { name: `Save ${HOURLY.name}` }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(t.served.posts).toHaveLength(0);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(within(t.tr(HOURLY.id)).queryByRole('spinbutton')).toBeNull();

    fireEvent.click(within(t.tr(HOURLY.id)).getByRole('button', { name: `Edit ${HOURLY.name}` }));
    fireEvent.change(within(t.tr(HOURLY.id)).getByRole('spinbutton'), { target: { value: '88' } });
    fireEvent.keyDown(within(t.tr(HOURLY.id)).getByRole('spinbutton'), { key: 'Enter' });
    await t.until(() => expect(t.served.posts).toEqual([{ id: HOURLY.id, body: { value: 88 } }]));
  });

  it('resets an override to the market value with value null, then reads again', async () => {
    const t = await mount();
    await ready(t);
    fireEvent.click(within(t.tr(WAGE!.id)).getByRole('button', { name: `Edit ${WAGE!.name}` }));
    fireEvent.change(within(t.tr(WAGE!.id)).getByRole('spinbutton'), { target: { value: '125000' } });
    fireEvent.click(within(t.tr(WAGE!.id)).getByRole('button', { name: `Save ${WAGE!.name}` }));
    await t.until(() => within(t.tr(WAGE!.id)).getByRole('button', { name: `Reset ${WAGE!.name} to the market value` }));
    const reads = t.served.gets.length;

    fireEvent.click(within(t.tr(WAGE!.id)).getByRole('button', { name: `Reset ${WAGE!.name} to the market value` }));
    await t.until(() => {
      expect(t.served.posts.at(-1)).toEqual({ id: WAGE!.id, body: { value: null } });
      expect(t.served.gets.length).toBeGreaterThan(reads);
      expect(t.tr(WAGE!.id).getAttribute('data-overridden')).toBe('false');
    });
    expect(within(t.tr(WAGE!.id)).queryByRole('button', { name: /Reset/ })).toBeNull();
    expect(t.tr(WAGE!.id).textContent).toContain(showValue(WAGE!.value, WAGE!.unit));
    expect(t.tr(WAGE!.id).textContent).not.toContain('market');
  });

  it("shows tier 2's line when a write is refused and keeps the editor open", async () => {
    const t = await mount({ refuse: { status: 403, detail: 'Your role cannot change benchmarks.' } });
    await ready(t);
    fireEvent.click(within(t.tr(VCPU!.id)).getByRole('button', { name: `Edit ${VCPU!.name}` }));
    fireEvent.change(within(t.tr(VCPU!.id)).getByRole('spinbutton'), { target: { value: '1' } });
    fireEvent.click(within(t.tr(VCPU!.id)).getByRole('button', { name: `Save ${VCPU!.name}` }));
    await t.until(() => expect(within(t.main()).getByRole('alert').textContent).toBe('Your role cannot change benchmarks.'));
    expect(within(t.tr(VCPU!.id)).getByRole('spinbutton')).toBeTruthy();
  });

  it('is read-only for a viewer: values and overrides show, no edit controls, nothing posted', async () => {
    const t = await mount({ role: 'viewer' });
    await ready(t);
    await t.until(() => within(t.main()).getByText(/Read-only/));
    expect(within(t.table()).queryAllByRole('button', { name: /^(Edit|Reset|Save)/ })).toHaveLength(0);
    expect(within(t.table()).queryByRole('columnheader', { name: 'Your value' })).toBeNull();
    expect(within(t.table()).queryAllByRole('spinbutton')).toHaveLength(0);
    expect(t.table().querySelectorAll('tbody tr')).toHaveLength(SEED.length);
    // viewing still works
    fireEvent.click(within(t.tr(RATIO.id)).getByRole('button', { name: `Show ${RATIO.name}` }));
    expect(within(t.main()).getByTestId('benchmarks-detail').textContent).toContain(RATIO.name);
    expect(t.served.posts).toHaveLength(0);
  });
});

describe('G12: accessibility', () => {
  it('has no serious or critical axe violations (read, edit and viewer)', async () => {
    const rules = { 'color-contrast': { enabled: false } }; // jsdom has no layout or computed colours
    const bad = (r: axe.AxeResults) => r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
    const t = await mount();
    await ready(t);
    expect(bad(await axe.run(t.main(), { rules }))).toEqual([]);
    fireEvent.click(within(t.tr(VCPU!.id)).getByRole('button', { name: `Edit ${VCPU!.name}` }));
    expect(bad(await axe.run(t.main(), { rules }))).toEqual([]);
    cleanup();
    const v = await mount({ role: 'viewer' });
    await ready(v);
    expect(bad(await axe.run(v.main(), { rules }))).toEqual([]);
  }, 15_000);
});
