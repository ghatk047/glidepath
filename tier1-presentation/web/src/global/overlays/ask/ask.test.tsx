// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import axe from 'axe-core';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ScenarioId, TenantSlug, apiRoutes, type AskApplyRequest, type AskRequest } from '@glidepath/api-contract';
import { apiRouteFixtures, coreRouteFixtures, createMockSession, presetSnapshot, specFixtures } from '@glidepath/api-contract/testing';
import { isModuleId, type ModuleId } from '../../../app/modules';
import { parseViewSearch } from '../../../app/search';
import { viewStore } from '../../../app/view-store';
import { Value } from '../../../bind';
import { DataProvider, createDataClient, createServerState } from '../../../data';
import { createSessionClient } from '../../../session';
import { GlobalLayout } from '../../shell';
import { GlobalOverlays, createOverlayController, type OverlayController } from '../index';
import { ASK_POLL_MS } from './BoundAskSheet';
import { askChip, askQualifies } from './copy';

const BASE = 'http://tier2.test';
const fx = coreRouteFixtures;
const ask = apiRouteFixtures;
const tenant = TenantSlug.parse(specFixtures.tenant);
const C = presetSnapshot('C');
const PRESET_C = ScenarioId.parse(C.scenarioId);
const bundle = specFixtures.bundle;
const vars = new Map(bundle.variables.map((v) => [v.id, v]));

const server = setupServer();
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  window.scrollTo = () => undefined;
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  viewStore.getState().closeAllPanels();
});
afterAll(() => server.close());

function inputsBody() {
  const inputs = Object.entries(C.cells).flatMap(([cell, value]) => {
    const m = /^(.*)\[(.*)\]$/.exec(cell)!;
    const def = vars.get(m[1]!);
    if (!def) return [];
    return [{ var: m[1]!, member: m[2]!, value, from: def.scenarioVaries ? 'scenario' : 'tenant', fromScenarioId: def.scenarioVaries ? C.scenarioId : null, confidence: null, note: null }];
  });
  return { scenarioId: C.scenarioId, version: C.version, inputs, overrides: [] };
}

interface Tier2 {
  status: object;
  created: object;
  /** What each read of the job answers, in turn; the last one repeats. */
  reads: object[];
  applied: object;
  creates: AskRequest[];
  applies: AskApplyRequest[];
  discards: string[];
  statusReads: number;
}
const tier2 = (over: Partial<Tier2> = {}): Tier2 => ({
  status: ask.askStatus.response,
  created: ask.askCreate.response,
  reads: [ask.askGet.response],
  applied: ask.askApply.response,
  creates: [],
  applies: [],
  discards: [],
  statusReads: 0,
  ...over,
});

function serve(t: Tier2) {
  let read = 0;
  server.use(
    http.get(`${BASE}${apiRoutes.me.path}`, () => HttpResponse.json(fx.me.response)),
    http.get(`${BASE}${apiRoutes.tenants.path}`, () => HttpResponse.json({ tenants: [{ ...fx.tenants.response.tenants[0]!, slug: tenant }] })),
    http.get(`${BASE}${apiRoutes.bundle.path}`, () => HttpResponse.json(bundle)),
    http.get(`${BASE}${apiRoutes.scenarios.path}`, () => HttpResponse.json(specFixtures.scenarios)),
    http.get(`${BASE}${apiRoutes.scenarioInputs.path}`, () => HttpResponse.json(inputsBody())),
    http.get(`${BASE}${apiRoutes.scenarioCalc.path}`, ({ params }) => HttpResponse.json({ ...fx.scenarioCalc.response, scenarioId: String(params['id']) })),
    http.get(`${BASE}${apiRoutes.changesetHistory.path}`, ({ params }) => HttpResponse.json({ scenarioId: String(params['id']), changesets: [], nextCursor: null })),
    http.get(`${BASE}${apiRoutes.search.path}`, ({ request }) => HttpResponse.json({ q: new URL(request.url).searchParams.get('q'), results: [] })),
    http.get(`${BASE}${apiRoutes.nodeExplain.path}`, () => HttpResponse.json(fx.nodeExplain.response)),
    http.get(`${BASE}${apiRoutes.askStatus.path}`, () => {
      t.statusReads++;
      return HttpResponse.json(t.status);
    }),
    http.get(`${BASE}${apiRoutes.askList.path}`, () => HttpResponse.json({ asks: [ask.askGet.response] })),
    http.post(`${BASE}${apiRoutes.askCreate.path}`, async ({ request }) => {
      t.creates.push((await request.json()) as AskRequest);
      return HttpResponse.json(t.created, { status: 201 });
    }),
    http.get(`${BASE}${apiRoutes.askGet.path}`, () => HttpResponse.json(t.reads[Math.min(read++, t.reads.length - 1)])),
    http.post(`${BASE}${apiRoutes.askApply.path}`, async ({ request }) => {
      t.applies.push((await request.json()) as AskApplyRequest);
      return HttpResponse.json(t.applied);
    }),
    http.post(`${BASE}${apiRoutes.askDiscard.path}`, ({ params }) => {
      t.discards.push(String(params['id']));
      return HttpResponse.json({ ...ask.askDiscard.response });
    }),
  );
}

async function mount(t: Tier2) {
  serve(t);
  const controller: OverlayController = createOverlayController(viewStore);
  const mock = createMockSession({ snapshots: [C] });
  const frames: (() => void)[] = [];
  const session = createSessionClient({ tenant, scenario: PRESET_C, origin: 'ws://localhost:8080', connect: mock.connect, requestFrame: (cb) => void frames.push(cb), random: () => 0 });
  function Screen() {
    const p = moduleRoute.useParams();
    return (
      <GlobalLayout tenant={TenantSlug.parse(p.tenant)} scenarioId={ScenarioId.parse(p.scenario)} module={p.module as ModuleId} session={session} onTrace={controller.openTrace} glass={{ frameSampling: false }}>
        <GlobalOverlays tenant={TenantSlug.parse(p.tenant)} scenarioId={ScenarioId.parse(p.scenario)} controller={controller} />
        <main aria-label="Module">
          <Value node="res.net" className="module-net" />
        </main>
      </GlobalLayout>
    );
  }
  const rootRoute = createRootRoute({ component: Outlet });
  const moduleRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '$tenant/$scenario/$module',
    params: {
      parse: ({ tenant: a, scenario: s, module: md }) => {
        if (!isModuleId(md)) throw new Error('unknown module');
        return { tenant: a, scenario: s, module: md };
      },
      stringify: (p) => p,
    },
    validateSearch: (raw: Record<string, unknown>) => parseViewSearch(raw),
    component: Screen,
  });
  const router = createRouter({ routeTree: rootRoute.addChildren([moduleRoute]), history: createMemoryHistory({ initialEntries: [`/${tenant}/${PRESET_C}/cockpit`] }) });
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
  const until = async (check: () => void, tries = 80) => {
    for (let i = 0; ; i++) {
      await settle();
      try {
        check();
        return;
      } catch (e) {
        if (i > tries) throw e;
      }
    }
  };
  await until(() => expect(document.querySelector('.gp-app')).not.toBeNull());
  return { ...t, controller, router, settle, until };
}

const sheet = () => screen.queryByTestId('ask-sheet');
const field = () => screen.getByLabelText('Your question') as HTMLTextAreaElement;
const askButton = () => screen.getByRole('button', { name: 'Ask' }) as HTMLButtonElement;
const openSheet = () => fireEvent.keyDown(document, { key: 'j', ctrlKey: true });
const openPalette = () => fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
const palette = () => screen.getByRole('dialog', { name: 'Find any number' });
const typeQuery = (q: string) => fireEvent.change(within(palette()).getByRole('combobox'), { target: { value: q } });

describe('copy', () => {
  it('⌘K offers the row for three or more words, or a question mark', () => {
    expect(askQualifies('cloud')).toBe(false);
    expect(askQualifies('net target')).toBe(false);
    expect(askQualifies('what if we move contractors')).toBe(true);
    expect(askQualifies('gap?')).toBe(true);
    expect(askQualifies('   ')).toBe(false);
  });
  it('the chip is tier 2\'s estimate in words, "Recorded" for fixtures, and says so for the Claude plan', () => {
    expect(askChip(null)).toBe('Estimating…');
    expect(askChip(ask.askStatus.response as never)).toBe('~10–40 s · ~8–20k tokens · your Claude plan');
    expect(askChip({ ...(ask.askStatus.response as object), fixture: true } as never)).toBe('Recorded');
    expect(askChip({ ...(ask.askStatus.response as object), provider: 'openrouter', estimate: { seconds: { low: 90, high: 600 }, tokens: { low: 9000, high: 900000 }, basis: 'actuals', runs: 4 } } as never)).toBe('~2–10 min · ~9–900k tokens');
  });
});

describe('ASK-01 in the shell', () => {
  it('⌘J opens the sheet; where Ask is not set up the field is disabled, the hint says what to set, nothing is sent', async () => {
    const t = await mount(tier2({ status: { ...ask.askStatus.response, available: false, provider: 'claude-cli', hint: 'Ask needs Claude Code on this Mac: set CLAUDE_CODE_OAUTH_TOKEN.' } }));
    expect(sheet()).toBeNull();
    expect(t.statusReads).toBe(0); // nothing is asked of tier 2 until the sheet opens
    openSheet();
    await t.until(() => expect(within(sheet()!).getByRole('status').textContent).toContain('CLAUDE_CODE_OAUTH_TOKEN'));
    expect(field().disabled).toBe(true);
    expect(askButton().disabled).toBe(true);
    expect(t.creates).toEqual([]);
  });

  it('the estimate chip is shown and never blocks: a long estimate leaves the field and Ask on', async () => {
    const long = { ...(ask.askStatus.response as object), estimate: { seconds: { low: 300, high: 900 }, tokens: { low: 400000, high: 900000 }, basis: 'actuals', runs: 8 } };
    const t = await mount(tier2({ status: long }));
    openSheet();
    await t.until(() => expect(screen.getByTestId('ask-estimate').textContent).toContain('5–15 min'));
    fireEvent.change(field(), { target: { value: 'Why is the gap what it is?' } });
    expect(field().disabled).toBe(false);
    expect(askButton().disabled).toBe(false);
  });

  it('⌘K ends with "Ask the model" for a question, not for a short query; picking it opens the sheet with the typed question', async () => {
    const t = await mount(tier2());
    openPalette();
    typeQuery('cloud');
    expect(within(palette()).queryByRole('option', { name: /Ask the model/ })).toBeNull();
    typeQuery('what if we start the relocation in Q2');
    const opts = within(palette()).getAllByRole('option');
    expect(opts.at(-1)!.textContent).toBe('Ask the model⏎');
    fireEvent.click(opts.at(-1)!);
    await t.until(() => expect(sheet()).not.toBeNull());
    expect(field().value).toBe('what if we start the relocation in Q2');
    expect(screen.queryByRole('dialog', { name: 'Find any number' })).toBeNull();
    expect(t.creates).toEqual([]); // opening is not asking
  });

  it('asks, follows the job to ready, shows CHANGES, RESULT and the composed answer in each unit, then applies to the draft', async () => {
    const queued = { ...(ask.askCreate.response as object) };
    const running = { ...(ask.askGet.response as object), status: 'running', stage: 'validate', calls: [], preview: null, answer: [], summary: null };
    const t = await mount(tier2({ created: queued, reads: [running, ask.askGet.response] }));
    openSheet();
    await t.until(() => expect(askButton()).toBeTruthy());
    fireEvent.change(field(), { target: { value: 'What if we start the relocation in Q2?' } });
    await waitFor(() => expect(askButton().disabled).toBe(false));
    fireEvent.click(askButton());
    await t.until(() => expect(within(sheet()!).getByRole('status').textContent).toBe('Waiting for the worker…'));
    expect(t.creates).toEqual([{ scenarioId: PRESET_C, question: 'What if we start the relocation in Q2?' }]);

    await waitFor(() => expect(within(sheet()!).getByRole('status').textContent).toBe('Checking against the model…'), { timeout: 3000 });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Apply to draft' })).toBeTruthy(), { timeout: ASK_POLL_MS * 4 });
    const changes = screen.getByRole('region', { name: 'Changes' }).textContent!;
    expect(changes).toContain('Relocate onshore contractor roles');
    expect(changes).toContain('→');
    const result = screen.getByRole('region', { name: 'Result' }).textContent!;
    expect(result).toContain('Net savings');
    const answer = screen.getByRole('region', { name: 'Answer' });
    expect(answer.textContent).toContain('Start the relocation lever later.');
    // every number of the answer is a part tier 2 sent, formatted in its unit; the text around it has no digit
    expect([...answer.querySelectorAll('b')].map((b) => b.getAttribute('data-cell'))).toEqual(['res.net[]']);
    for (const s of answer.querySelectorAll(':scope > p > span:not([data-part])')) expect(s.textContent).not.toMatch(/[0-9]/);

    fireEvent.click(screen.getByRole('button', { name: 'Apply to draft' }));
    await t.until(() => expect(screen.getByRole('button', { name: 'Open draft' })).toBeTruthy());
    expect(t.applies).toHaveLength(1);
    expect(t.applies[0]!.clientRequestId.length).toBeGreaterThan(8);
    expect(screen.queryByRole('button', { name: 'Apply to draft' })).toBeNull();
  });

  it('a failed ask says why and offers Try again', async () => {
    const failed = { ...(ask.askGet.response as object), status: 'failed', stage: 'failed', calls: [], preview: null, answer: [], summary: null, error: { title: 'Could not read the reply', detail: 'Claude Code answered in a form this app could not read. Try again.' } };
    const t = await mount(tier2({ created: failed, reads: [failed] }));
    openSheet();
    await t.until(() => expect(askButton()).toBeTruthy());
    fireEvent.change(field(), { target: { value: 'Why is the gap?' } });
    await waitFor(() => expect(askButton().disabled).toBe(false));
    fireEvent.click(askButton());
    await t.until(() => expect(screen.getByRole('alert').textContent).toContain('Could not read the reply'));
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('discard sends the discard and clears the answer', async () => {
    const t = await mount(tier2({ created: ask.askGet.response }));
    openSheet();
    await t.until(() => expect(askButton()).toBeTruthy());
    fireEvent.change(field(), { target: { value: 'What if we start later?' } });
    await waitFor(() => expect(askButton().disabled).toBe(false));
    fireEvent.click(askButton());
    await t.until(() => expect(screen.getByRole('button', { name: 'Discard' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await t.until(() => expect(screen.queryByRole('button', { name: 'Apply to draft' })).toBeNull());
    expect(t.discards).toHaveLength(1);
  });

  it('one sheet at a time on the right: the trace drawer closes the ask sheet and the sheet closes the drawer', async () => {
    const t = await mount(tier2());
    openSheet();
    await t.until(() => expect(sheet()).not.toBeNull());
    act(() => t.controller.openTrace('res.net[]'));
    await t.until(() => expect(document.querySelector('.gp-drawer[data-state="open"]:not([data-testid])')).not.toBeNull());
    expect(sheet()!.getAttribute('data-state')).toBe('closed');
    act(() => t.controller.openAsk());
    await t.until(() => expect(sheet()!.getAttribute('data-state')).toBe('open'));
    expect(document.querySelector('.gp-drawer[data-state="open"]:not([data-testid])')).toBeNull();
  });

  it('stays inside the desktop viewport as the trace drawer does: fixed to the right edge, no wider than the drawer', async () => {
    const t = await mount(tier2());
    openSheet();
    await t.until(() => expect(sheet()).not.toBeNull());
    expect(sheet()!.className).toBe('gp-drawer');
    expect(document.querySelector('style[data-href="glidepath-overlays"]')?.textContent).toContain('.gp-drawer { position: fixed;');
  });

  it('has no axe violations open', async () => {
    const t = await mount(tier2());
    openSheet();
    await t.until(() => expect(sheet()).not.toBeNull());
    const res = await axe.run(sheet()!, { rules: { 'color-contrast': { enabled: false } } });
    expect(res.violations.map((v) => v.id)).toEqual([]);
  });
});
