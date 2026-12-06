import type { z } from 'zod';
import type { AskJob } from '../ask';
import type { askRoutes, AskRouteId } from '../routes';
import type { RouteFixture } from './core';

/** ASK-01 wire fixtures: one per ask route. Tenant `zz` ("Fixture Air") is fictional; numbers are test data only. */
export type AskRouteFixtures = {
  [Id in AskRouteId]: RouteFixture<(typeof askRoutes)[Id]>;
};

const tenant = 'zz';
const at = '2026-12-04T10:00:00.000Z';

const change = { var: 'lev.start', member: 'L03', label: 'Start month in 2027 (1 = Jan)', memberLabel: 'Relocate onshore contractor roles', unit: 'month', from: 3, to: 4 };

export const askReady: z.input<typeof AskJob> = {
  id: 'ask-1',
  scenarioId: 'sc-preset-c',
  scenarioVersion: 3,
  question: 'What if we start the relocation in Q2?',
  status: 'ready',
  stage: 'done',
  intent: 'what_if',
  calls: [{ tool: 'set_input', status: 'ok', change }],
  preview: {
    changes: [change],
    results: [{ node: 'res.net', label: 'Net savings', unit: '$M', before: 119.3, after: 117.1, delta: -2.2 }],
    violations: [],
  },
  answer: [
    { kind: 'text', text: 'With this change ' },
    { kind: 'label', text: 'Net savings' },
    { kind: 'text', text: ' moves ' },
    { kind: 'delta', cell: 'res.net[]', from: 119.3, to: 117.1, unit: '$M' },
    { kind: 'text', text: '.' },
  ],
  summary: 'Start the relocation lever later.',
  solver: null,
  trace: [],
  error: null,
  source: 'fixture',
  changesetId: null,
  runId: null,
  appliedScenarioId: null,
  createdAt: at,
  updatedAt: at,
};

export const askRouteFixtures = {
  askStatus: {
    params: { tenant },
    response: {
      available: true,
      provider: 'claude-cli',
      hint: null,
      fixture: false,
      estimate: { seconds: { low: 10, high: 40 }, tokens: { low: 8000, high: 20000 }, basis: 'default', runs: 0 },
    },
  },
  askCreate: {
    params: { tenant },
    body: { scenarioId: 'sc-preset-c', question: 'What if we start the relocation in Q2?' },
    response: { ...askReady, status: 'queued', stage: null, intent: null, calls: [], preview: null, answer: [], summary: null, source: null },
  },
  askList: { params: { tenant }, query: { scenarioId: 'sc-preset-c', limit: 5 }, response: { asks: [askReady] } },
  askGet: { params: { tenant, id: 'ask-1' }, response: askReady },
  askApply: {
    params: { tenant, id: 'ask-1' },
    body: { clientRequestId: 'req-ask-1' },
    response: {
      changesetId: 'cs-ask-1',
      scenarioId: 'sc-custom-c',
      runId: null,
      answer: askReady.answer,
      job: { ...askReady, status: 'applied', changesetId: 'cs-ask-1', appliedScenarioId: 'sc-custom-c' },
    },
  },
  askDiscard: { params: { tenant, id: 'ask-1' }, response: { ...askReady, status: 'discarded' } },
} satisfies AskRouteFixtures;
