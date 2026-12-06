// @vitest-environment jsdom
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
import {
  ScenarioId,
  TenantSlug,
  apiRoutes,
  type ChangesetRequest,
} from '@glidepath/api-contract';
import {
  coreRouteFixtures,
  createMockSession,
  presetSnapshot,
  specFixtures,
} from '@glidepath/api-contract/testing';
import { fmt } from '@glidepath/ui/format';
import { viewStore } from '../../app/view-store';
import { parseViewSearch } from '../../app/search';
import { DataProvider, createDataClient, createServerState } from '../../data';
import { GlobalLayout } from '../../global/shell';
import { createSessionClient } from '../../session';
import Baseline from './index';
import { showAmount } from './LineAmount';

// ---------------------------------------------------------------------------------------------
// Fixtures: spec ids verbatim; values come from the generated spec fixtures (never typed in here).
// The tier 2 double below only repackages them into the views and cells tier 2 would push.
// ---------------------------------------------------------------------------------------------

const BASE = 'http://tier2.test';
const fx = coreRouteFixtures;
const tenant = TenantSlug.parse(specFixtures.tenant);
const C = presetSnapshot('C');
const PRESET_C = ScenarioId.parse(C.scenarioId);
const cell = (id: string, member = '') => C.cells[`${id}[${member}]`] as number;

const dims = specFixtures.members.dimensions;
const lineMembers = dims['line']!;
const attr = (l: (typeof lineMembers)[number], k: string) => String(l.attrs[k]);
const lineOf = (key: string) => lineMembers.find((l) => l.key === key)!;
/** UAT-02: tier 2 names each line's vendor (`vendor_name`, from line_item.vendor_text); here the seed's text. */
const vendorOf = (l: (typeof lineMembers)[number]) => attr(l, 'vendor');
const membersBody = {
  ...specFixtures.members,
  dimensions: {
    ...dims,
    line: lineMembers.map((l) => ({ ...l, attrs: { ...l.attrs, vendor_name: vendorOf(l) } })),
  },
};

/** `baseline.groups` as tier 2 would send it, grouped by a line attribute (fixture builder). */
const groupsBy = (by: 'pool' | 'domain') => {
  const groups = dims[by]!
    .map((g) => {
      const lines = lineMembers
        .filter((l) => attr(l, by) === g.key)
        .map((l) => ({ key: l.key, value: cell('line.amount', l.key) }));
      return { key: g.key, label: g.label, value: lines.reduce((s, l) => s + l.value, 0), lines };
    })
    .filter((g) => g.lines.length > 0);
  return { total: cell('base.total'), groups };
};
const poolView = groupsBy('pool');
const domainView = groupsBy('domain');
const vpView = {
  total: cell('base.total'),
  groups: dims['vp']!.slice(0, 2).map((g, i) => ({
    key: g.key,
    label: g.label,
    value: 10 + i,
    lines: [{ key: lineMembers[i]!.key, value: 10 + i }],
  })),
};
const SUMMARY = { lines: lineMembers.length, linesInScope: lineMembers.length - 21 };

const viewMsg = (view: string, params: Record<string, unknown>, payload: unknown) =>
  ({ v: 1, type: 'view', view, params, seq: null, payload }) as never;
const views = [
  viewMsg('baseline.summary', {}, SUMMARY),
  viewMsg('baseline.groups', { by: 'pool' }, poolView),
  viewMsg('baseline.groups', { by: 'domain' }, domainView),
  viewMsg('baseline.groups', { by: 'vp' }, vpView),
];

/** Pool-level cells the preset snapshot does not carry (tier 2 pushes them on subscribe). */
const POOL_OUTLAY: Record<string, number> = Object.fromEntries(
  poolView.groups.map((g) => [g.key, g.value]),
);
const POOL_ADDRESSABLE: Record<string, number> = Object.fromEntries(
  poolView.groups.map((g, i) => [g.key, g.value / (i + 2)]),
);
const snapshot = {
  ...C,
  cells: {
    ...C.cells,
    ...Object.fromEntries(
      poolView.groups.flatMap((g) => [
        [`base.pool_outlay[${g.key}]`, POOL_OUTLAY[g.key]!],
        [`base.pool_addressable[${g.key}]`, POOL_ADDRESSABLE[g.key]!],
      ]),
    ),
  },
};

const first = poolView.groups[0]!;
const second = poolView.groups[1]!;

// ---------------------------------------------------------------------------------------------
// tier 2 double (msw) and the WS session (the contract's mock session)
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

async function mount(search = '', members: unknown = membersBody) {
  const posts: ChangesetRequest[] = [];
  server.use(
    http.get(`${BASE}${apiRoutes.me.path}`, () => HttpResponse.json(fx.me.response)),
    http.get(`${BASE}${apiRoutes.tenants.path}`, () =>
      HttpResponse.json({ tenants: [{ ...fx.tenants.response.tenants[0]!, slug: tenant }] }),
    ),
    http.get(`${BASE}${apiRoutes.bundle.path}`, () => HttpResponse.json(specFixtures.bundle)),
    http.get(`${BASE}${apiRoutes.members.path}`, () => HttpResponse.json(members as never)),
    http.get(`${BASE}${apiRoutes.scenarios.path}`, () =>
      HttpResponse.json(specFixtures.scenarios),
    ),
    http.get(`${BASE}${apiRoutes.scenarioInputs.path}`, ({ params }) =>
      HttpResponse.json({
        scenarioId: String(params['id']),
        version: 0,
        inputs: [],
        overrides: [],
      }),
    ),
    http.get(`${BASE}${apiRoutes.scenarioCalc.path}`, ({ params }) =>
      HttpResponse.json({ ...fx.scenarioCalc.response, scenarioId: String(params['id']) }),
    ),
    http.get(`${BASE}${apiRoutes.changesetHistory.path}`, ({ params }) =>
      HttpResponse.json({ scenarioId: String(params['id']), changesets: [], nextCursor: null }),
    ),
    http.post(`${BASE}${apiRoutes.changesetApply.path}`, async ({ request }) => {
      const body = (await request.json()) as ChangesetRequest;
      posts.push(body);
      return HttpResponse.json({
        ...fx.changesetApply.response,
        scenarioId: body.scenarioId,
        version: body.baseVersion + 1,
        forkedFrom: undefined,
      });
    }),
  );
  const mock = createMockSession({ snapshots: [snapshot], views });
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
    const s = moduleRoute.useSearch();
    useEffect(() => {
      viewStore.getState().syncSelection(s);
    }, [s]);
    return (
      <GlobalLayout
        tenant={tenant}
        scenarioId={PRESET_C}
        module="baseline"
        session={session}
        glass={{ frameSampling: false }}
      >
        <Baseline />
      </GlobalLayout>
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
    history: createMemoryHistory({ initialEntries: [`/${tenant}/${PRESET_C}/baseline${search}`] }),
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
  const until = async (check: () => void) => {
    for (let i = 0; ; i++) {
      await settle();
      try {
        check();
        return;
      } catch (e) {
        if (i > 60) throw e;
      }
    }
  };
  return { mock, router, posts, settle, until, view };
}

const kpi = (id: string) => document.querySelector<HTMLElement>(`[data-kpi="${id}"]`)!;
const search = (t: Awaited<ReturnType<typeof mount>>) => t.router.state.location.search as object;

// ---------------------------------------------------------------------------------------------

describe('AC1: header strip and group-by', () => {
  it('shows base.total, opex, capex, locked share and line counts as tier 2 sent them', async () => {
    const t = await mount();
    await t.until(() => {
      expect(kpi('base.total').textContent).toBe(fmt.money(cell('base.total'), { digits: 0 }));
      expect(kpi('base.opex_total').textContent).toBe(fmt.money(cell('base.opex_total')));
      expect(kpi('base.capex_total').textContent).toBe(fmt.money(cell('base.capex_total')));
      expect(kpi('base.locked_share').textContent).toBe(fmt.pct(cell('base.locked_share')));
      expect(kpi('lines').textContent).toBe(
        `${SUMMARY.lines} · ${SUMMARY.linesInScope} in scope`,
      );
    });
    expect(t.mock.views.map((v) => v.view)).toContain('baseline.summary');
  });

  it('group-by segmented Cost pool / Domain / VP subscribes the matching view and sets ?group', async () => {
    const t = await mount();
    await t.until(() => expect(screen.getByRole('group', { name: 'Group by' })).toBeTruthy());
    const seg = screen.getByRole('group', { name: 'Group by' });
    expect(within(seg).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Cost pool',
      'Domain',
      'VP',
    ]);
    expect(within(seg).getByRole('button', { name: 'Cost pool' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    fireEvent.click(within(seg).getByRole('button', { name: 'Domain' }));
    await t.until(() => expect(search(t)).toEqual({ group: 'domain' }));
    await t.until(() =>
      expect(t.mock.views).toContainEqual({ view: 'baseline.groups', params: { by: 'domain' } }),
    );
    await t.until(() =>
      expect(
        screen.getByRole('button', { name: new RegExp(`^${domainView.groups[0]!.label}`) }),
      ).toBeTruthy(),
    );
  });
});

describe('AC2: treemap from baseline.groups', () => {
  it('draws a group per view group and clicking one sets ?group and ?key', async () => {
    const t = await mount();
    await t.until(() =>
      expect(screen.getByRole('group', { name: /Treemap of CY26 IT outlay/ })).toBeTruthy(),
    );
    const tm = screen.getByRole('group', { name: /Treemap of CY26 IT outlay/ });
    expect(within(tm).getAllByRole('button')).toHaveLength(poolView.groups.length);
    const btn = within(tm).getByRole('button', { name: new RegExp(`^${second.label} `) });
    fireEvent.click(btn);
    await t.until(() => expect(search(t)).toEqual({ group: 'pool', key: second.key }));
    await t.until(() =>
      expect(btn.getAttribute('aria-pressed')).toBe('true'),
    );
  });

  it('colours cells by the addr attribute of each line from members', async () => {
    const t = await mount();
    await t.until(() => {
      const cells = document.querySelectorAll('.gp-treemap-cell');
      expect(cells.length).toBeGreaterThan(0);
      expect(document.querySelectorAll('.gp-treemap-cell[data-slot="none"]').length).toBe(0);
    });
  });
});

describe('UAT-04: no group detail card beside the treemap', () => {
  it('shows the treemap and the line table only: the pool card that repeated the lines is gone', async () => {
    const t = await mount(`?group=pool&key=${first.key}`);
    await t.until(() => expect(screen.getByRole('table')).toBeTruthy());
    expect(document.querySelector('.gp-bl-detail')).toBeNull();
    expect(document.querySelector('[data-testid="group-total"]')).toBeNull();
    expect(document.querySelector('.gp-bl-map .gp-treemap')).not.toBeNull();
  });
});

describe('AC4: line table', () => {
  it('lists the group lines with category, vendor, domain, addressability, confidence, capex and amount (UAT-02)', async () => {
    const t = await mount(`?group=pool&key=${first.key}`);
    await t.until(() => expect(screen.getByRole('table')).toBeTruthy());
    const table = screen.getByRole('table');
    const heads = within(table)
      .getAllByRole('columnheader')
      .map((h) => h.textContent);
    expect(heads).toEqual([
      'Line',
      'Category',
      'Vendor',
      'Domain',
      'Addressability',
      'Conf.',
      'Capex',
      'CY26 $M',
      '', // UAT-8: the delete column (named "Delete" for assistive tech)
    ]);
    const sorted = [...first.lines].sort((a, b) => b.value - a.value);
    const rows = within(table.querySelector('tbody')!).getAllByRole('row');
    expect(rows).toHaveLength(first.lines.length);
    const l0 = lineOf(sorted[0]!.key);
    const domainLabel = dims['domain']!.find((d) => d.key === attr(l0, 'domain'))!.label;
    await t.until(() => {
      const r = rows[0]!;
      const tds = within(r).getAllByRole('cell');
      expect(within(r).getByRole('rowheader').textContent).toBe(l0.label);
      expect(tds[0]!.textContent).toBe(attr(l0, 'l2'));
      expect(tds[1]!.textContent).toBe(vendorOf(l0));
      expect(tds[2]!.textContent).toBe(domainLabel);
      // addressability and confidence: selects showing the line's own values, options from tier 2 and the contract
      const addr = within(tds[3]!).getByRole('combobox', { name: `Addressability of ${l0.label}` }) as HTMLSelectElement;
      expect(addr.value).toBe(attr(l0, 'addr'));
      expect([...addr.options].map((o) => o.textContent)).toEqual(dims['addr_tag']!.map((d) => d.label));
      const conf = within(tds[4]!).getByRole('combobox', { name: `Confidence of ${l0.label}` }) as HTMLSelectElement;
      expect(conf.value).toBe(attr(l0, 'confidence'));
      expect([...conf.options].map((o) => o.value)).toEqual(['H', 'M', 'L']);
      expect(tds[5]!.textContent).toBe(fmt.pct(cell('line.capex_share', l0.key), { digits: 0 }));
      expect(tds[6]!.textContent).toBe(showAmount(cell('line.amount', l0.key)));
    });
  });

  it('a line with no vendor name shows nothing in the vendor cell (UAT-02)', async () => {
    const sorted = [...first.lines].sort((a, b) => b.value - a.value);
    const key = sorted[0]!.key;
    const t = await mount(`?group=pool&key=${first.key}`, {
      ...membersBody,
      dimensions: {
        ...membersBody.dimensions,
        line: lineMembers.map((l) => (l.key === key ? l : { ...l, attrs: { ...l.attrs, vendor_name: vendorOf(l) } })),
      },
    });
    await t.until(() => expect(document.querySelector(`tr[data-line="${key}"] th`)?.textContent).toBe(lineOf(key).label));
    // the seed's own `vendor` attribute is a key column in tier 2, never shown as a name
    expect(document.querySelector(`tr[data-line="${key}"] [data-line-vendor]`)!.textContent).toBe('');
  });

  it('addressability and confidence edits commit merged structural changes of that column only (UAT-02)', async () => {
    const t = await mount(`?group=pool&key=${first.key}`);
    await t.until(() => expect(screen.getByRole('table')).toBeTruthy());
    const sorted = [...first.lines].sort((a, b) => b.value - a.value);
    const l0 = lineOf(sorted[0]!.key);
    const addr = await screen.findByRole('combobox', { name: `Addressability of ${l0.label}` });
    const other = dims['addr_tag']!.find((d) => d.key !== attr(l0, 'addr'))!.key;
    fireEvent.change(addr, { target: { value: other } });
    await waitFor(() => expect(t.posts).toHaveLength(1), { timeout: 3000 });
    expect(t.posts[0]!.changes).toEqual([
      { target: 'structural', key: 'line', member: l0.key, value: { addr_tag: other }, merge: true },
    ]);
    const conf = screen.getByRole('combobox', { name: `Confidence of ${l0.label}` });
    const grade = attr(l0, 'confidence') === 'H' ? 'L' : 'H';
    fireEvent.change(conf, { target: { value: grade } });
    await waitFor(() => expect(t.posts).toHaveLength(2), { timeout: 3000 });
    expect(t.posts[1]!.changes).toEqual([
      { target: 'structural', key: 'line', member: l0.key, value: { confidence: grade }, merge: true },
    ]);
  });

  it('capex share is edited in place and commits line.capex_share for that line (UAT-02)', async () => {
    const t = await mount(`?group=pool&key=${first.key}`);
    await t.until(() => expect(screen.getByRole('table')).toBeTruthy());
    const sorted = [...first.lines].sort((a, b) => b.value - a.value);
    const key = sorted[0]!.key;
    const row = document.querySelector<HTMLElement>(`tr[data-line="${key}"]`)!;
    const capex = () => row.querySelector<HTMLElement>('[data-cell="capex"] [data-id="line.capex_share"]');
    await t.until(() => expect(capex()).not.toBeNull());
    fireEvent.click(capex()!);
    const field = await screen.findByRole('textbox', { name: /Capex share/ });
    fireEvent.change(field, { target: { value: '40%' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(t.posts).toHaveLength(1), { timeout: 3000 });
    expect(t.posts[0]!.changes).toEqual([
      expect.objectContaining({ target: 'variable', key: 'line.capex_share', member: key }),
    ]);
  });

  it('editing a line amount commits line.amount for that line', async () => {
    const t = await mount(`?group=pool&key=${first.key}`);
    await t.until(() => expect(screen.getByRole('table')).toBeTruthy());
    const top = [...first.lines].sort((a, b) => b.value - a.value)[0]!;
    const row = document.querySelector<HTMLElement>(`tr[data-line="${top.key}"]`)!;
    await t.until(() =>
      expect(row.querySelector('[data-id="line.amount"]')?.textContent).toBe(showAmount(cell('line.amount', top.key))),
    );
    fireEvent.click(row.querySelector('[data-id="line.amount"]')!);
    const field = await screen.findByRole('textbox', { name: /CY26 \$M$/ });
    fireEvent.change(field, { target: { value: '12.5' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(t.posts).toHaveLength(1), { timeout: 3000 });
    expect(t.posts[0]!.changes).toEqual([
      expect.objectContaining({ target: 'variable', key: 'line.amount', member: top.key, value: 12.5 }),
    ]);
  });

  it('"Edit in Excel" goes to the Excel module', async () => {
    const t = await mount(`?group=pool&key=${first.key}`);
    await t.until(() => expect(screen.getByRole('table')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Edit in Excel' }));
    await t.until(() =>
      expect(t.router.state.location.pathname).toBe(`/${tenant}/${PRESET_C}/excel`),
    );
  });
});

describe('UAT-8: line items renamed and deleted in place, through applyChangeset', () => {
  const firstRow = () => {
    const sorted = [...first.lines].sort((a, b) => b.value - a.value);
    return lineOf(sorted[0]!.key);
  };

  it('a name is edited in place: Enter commits a merged structural change of the name only', async () => {
    const t = await mount(`?group=pool&key=${first.key}`);
    await t.until(() => expect(screen.getByRole('table')).toBeTruthy());
    const l0 = firstRow();
    fireEvent.click(screen.getByRole('button', { name: l0.label }));
    const field = screen.getByRole('textbox', { name: `Rename ${l0.label}` });
    fireEvent.change(field, { target: { value: '  Renamed line  ' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(t.posts).toHaveLength(1), { timeout: 3000 });
    expect(t.posts[0]!.changes).toEqual([
      { target: 'structural', key: 'line', member: l0.key, value: { name: 'Renamed line' }, merge: true },
    ]);
  });

  it('Escape cancels a rename, and an unchanged name sends nothing', async () => {
    const t = await mount(`?group=pool&key=${first.key}`);
    await t.until(() => expect(screen.getByRole('table')).toBeTruthy());
    const l0 = firstRow();
    fireEvent.click(screen.getByRole('button', { name: l0.label }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: `Rename ${l0.label}` }), { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: l0.label }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: `Rename ${l0.label}` }), { key: 'Enter' });
    await new Promise((r) => setTimeout(r, 600));
    expect(t.posts).toHaveLength(0);
  });

  it('delete asks first, then removes the line softly (active false); Undo reverts that changeset', async () => {
    const reverts: string[] = [];
    const t = await mount(`?group=pool&key=${first.key}`);
    server.use(
      http.post(`${BASE}${apiRoutes.changesetRevert.path}`, ({ params }) => {
        reverts.push(String(params['id']));
        return HttpResponse.json({
          ...fx.changesetApply.response,
          scenarioId: PRESET_C,
          version: 2,
          forkedFrom: undefined,
          reverts: String(params['id']),
        });
      }),
    );
    await t.until(() => expect(screen.getByRole('table')).toBeTruthy());
    const l0 = firstRow();
    fireEvent.click(screen.getByRole('button', { name: `Delete ${l0.label}` }));
    expect(t.posts).toHaveLength(0); // only asked
    const ask = screen.getByRole('group', { name: `Delete ${l0.label}?` });
    fireEvent.click(within(ask).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(t.posts).toHaveLength(1), { timeout: 3000 });
    expect(t.posts[0]!.changes).toEqual([
      { target: 'structural', key: 'line', member: l0.key, value: { active: false }, merge: true },
    ]);
    const note = await screen.findByText(`Deleted ${l0.label}.`);
    fireEvent.click(within(note.closest('[data-line-deleted]') as HTMLElement).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(reverts).toEqual([fx.changesetApply.response.changesetId]), { timeout: 3000 });
  });

  it('"Keep" cancels a delete', async () => {
    const t = await mount(`?group=pool&key=${first.key}`);
    await t.until(() => expect(screen.getByRole('table')).toBeTruthy());
    const l0 = firstRow();
    fireEvent.click(screen.getByRole('button', { name: `Delete ${l0.label}` }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('group', { name: `Delete ${l0.label}?` })).toBeNull();
    await new Promise((r) => setTimeout(r, 600));
    expect(t.posts).toHaveLength(0);
  });

  it('full screen: Edit in Excel, rename and delete are there too', async () => {
    const t = await mount(`?group=pool&key=${first.key}`);
    await t.until(() => expect(screen.getByRole('table')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^Expand Line items`) }));
    const dialog = await screen.findByRole('dialog', { name: /Line items/ });
    const l0 = firstRow();
    expect(within(dialog).getByRole('button', { name: l0.label })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: `Delete ${l0.label}` })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit in Excel' }));
    await t.until(() => expect(t.router.state.location.pathname).toBe(`/${tenant}/${PRESET_C}/excel`));
  });
});

describe('AC5: values come from the session, never computed in tier 1', () => {
  it('a pushed change shows in the strip without any local arithmetic', async () => {
    const t = await mount(`?group=pool&key=${first.key}`);
    await t.until(() =>
      expect(kpi('base.total').textContent).toBe(fmt.money(cell('base.total'), { digits: 0 })),
    );
    const pushed = cell('base.total') + 100;
    act(() => {
      t.mock.emit({
        v: 1,
        type: 'delta',
        seq: null,
        version: 99,
        cells: { 'base.total[]': pushed },
      } as never);
    });
    await t.until(() =>
      expect(kpi('base.total').querySelector('[data-value]')?.getAttribute('data-value')).toBe(
        String(pushed),
      ),
    );
  });
});

describe('G12: accessibility', () => {
  it('has no serious or critical axe violations', async () => {
    const t = await mount(`?group=pool&key=${first.key}`);
    await t.until(() => expect(screen.getByRole('table')).toBeTruthy());
    const result = await axe.run(t.view.container, {
      rules: { 'color-contrast': { enabled: false } }, // jsdom has no layout or computed colours
    });
    const bad = result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(bad.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
