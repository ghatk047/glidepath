// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { apiRoutes } from '@glidepath/api-contract';
import {
  coreRouteFixtures,
  createMockSession,
  presetSnapshot,
  specFixtures,
} from '@glidepath/api-contract/testing';
import { createDataClient, createServerState } from '../data';
import { createSessionClient } from '../session';
import { MODULE_IDS, loadModule, type ModuleId } from './modules';
import { createAppRouter } from './router';
import { viewStore } from './view-store';

/**
 * POP-02: every GlassPanel with a header in every module can be expanded. The audit walks the
 * module registry through the real app tree; with no solver views the panels show their loading
 * body, which is enough: the header, the Expand button and the moved body are what is checked.
 */

/** Panels that opt out with `expandable={false}`: none (tiles have no header, the wizard step frame is no panel). */
const OPT_OUTS: readonly string[] = [];

const BASE = 'http://tier2.test';
const fx = coreRouteFixtures;
const tenant = specFixtures.tenant;
const presets = specFixtures.scenarios.scenarios;
const SCENARIO = presetSnapshot('C').scenarioId;
const tenantRow = { ...fx.tenants.response.tenants[0]!, slug: tenant };

const server = setupServer();
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'bypass' });
  window.scrollTo = () => undefined;
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  viewStore.getState().clearSelection();
});
afterAll(() => server.close());

async function mount(id: ModuleId) {
  server.use(
    http.get(`${BASE}${apiRoutes.me.path}`, () => HttpResponse.json(fx.me.response)),
    http.get(`${BASE}${apiRoutes.tenants.path}`, () => HttpResponse.json({ tenants: [tenantRow] })),
    http.get(`${BASE}${apiRoutes.bundle.path}`, () => HttpResponse.json(specFixtures.bundle)),
    http.get(`${BASE}${apiRoutes.scenarios.path}`, () => HttpResponse.json({ scenarios: presets })),
    http.get(`${BASE}${apiRoutes.scenarioInputs.path}`, ({ params }) =>
      HttpResponse.json({ scenarioId: String(params['id']), version: 0, inputs: [], overrides: [] }),
    ),
    http.get(`${BASE}${apiRoutes.scenarioCalc.path}`, ({ params }) =>
      HttpResponse.json({ ...fx.scenarioCalc.response, scenarioId: String(params['id']), stale: false }),
    ),
    http.get(`${BASE}${apiRoutes.members.path}`, () => HttpResponse.json({ members: [] })),
    http.get(`${BASE}${apiRoutes.changesetHistory.path}`, ({ params }) =>
      HttpResponse.json({ scenarioId: String(params['id']), changesets: [], nextCursor: null }),
    ),
    http.get(`${BASE}${apiRoutes.search.path}`, ({ request }) =>
      HttpResponse.json({ q: new URL(request.url).searchParams.get('q') ?? '', results: [] }),
    ),
    // anything else a module asks for is simply not there: its panels keep their loading body
    http.all(`${BASE}/*`, () => new HttpResponse(null, { status: 404 })),
  );
  const mock = createMockSession({ snapshots: presets.map((p) => presetSnapshot(p.key)) });
  const frames: (() => void)[] = [];
  const router = createAppRouter(
    createMemoryHistory({ initialEntries: [`/${tenant}/${SCENARIO}/${id}`] }),
    {
      client: createDataClient({ baseUrl: BASE }),
      serverState: createServerState(),
      createSession: (t, s) =>
        createSessionClient({
          tenant: t,
          scenario: s,
          origin: 'ws://localhost:8080',
          connect: mock.connect,
          requestFrame: (cb) => void frames.push(cb),
          random: () => 0,
        }),
    },
  );
  await loadModule(id);
  render(<RouterProvider router={router} />);
  const settle = async (rounds: number) => {
    for (let i = 0; i < rounds; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
        await mock.flush();
      });
      act(() => {
        for (const cb of frames.splice(0)) cb();
      });
    }
  };
  // wait for the module's own panels, then let the data hooks settle
  for (let i = 0; i < 80 && !document.querySelector('.gp-panel-h'); i++) await settle(1);
  await settle(6);
}

const headed = () =>
  [...document.querySelectorAll<HTMLElement>('.gp-panel')].filter(
    (p) => !p.classList.contains('gp-expand') && p.querySelector(':scope > .gp-panel-h'),
  );

describe('every module panel with a header can be expanded (POP-02)', () => {
  for (const id of MODULE_IDS) {
    it(`expand_audit_${id}`, async () => {
      await mount(id);
      const panels = headed();
      expect(panels.length, `${id} shows no panel with a header`).toBeGreaterThan(0);
      const missing: string[] = [];
      for (const panel of panels) {
        const label = panel.querySelector(':scope > .gp-panel-h > .gp-label')?.textContent?.trim();
        if (!label || OPT_OUTS.includes(label)) continue;
        const btn = panel.querySelector<HTMLButtonElement>(':scope > .gp-panel-h > .gp-expand-btn');
        if (!btn) missing.push(label);
      }
      expect(missing, `panels without an Expand button in ${id}`).toEqual([]);
      for (const panel of panels) {
        const btn = panel.querySelector<HTMLButtonElement>(':scope > .gp-panel-h > .gp-expand-btn');
        const label = panel.querySelector(':scope > .gp-panel-h > .gp-label')?.textContent?.trim();
        if (btn && label && /^Expand\s/.test(btn.getAttribute('aria-label') ?? ''))
          expect(btn.getAttribute('aria-label')).toBe(`Expand ${label}`);
      }

      // open the first one: a dialog titled like the panel, holding the panel's own body
      const first = panels[0]!;
      const btn = first.querySelector<HTMLButtonElement>(':scope > .gp-panel-h > .gp-expand-btn')!;
      const before = first.querySelector(':scope > .gp-body')!;
      const text = before.textContent;
      expect(before.childElementCount).toBeGreaterThan(0);
      fireEvent.click(btn);
      const dialog = await screen.findByRole('dialog', { name: /./ });
      const body = dialog.querySelector(':scope > .gp-body');
      expect(body).toBe(before);
      expect(body!.textContent).toBe(text);
      expect(within(dialog).getByRole('button', { name: 'Close' })).toBeTruthy();
      fireEvent.keyDown(dialog, { key: 'Escape' });
      expect(screen.queryByRole('dialog', { name: /./ })).toBeNull();
    });
  }
});
