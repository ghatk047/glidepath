import type { z } from 'zod';
import type { JournalRun } from '../journal';
import type { journalRoutes, JournalRouteId } from '../routes';
import { customC, type RouteFixture } from './core';

/** MUS-03 wire fixtures: one per journal route. Tenant `zz` ("Fixture Air") is fictional; numbers are test data only. */
export type JournalRouteFixtures = {
  [Id in JournalRouteId]: RouteFixture<(typeof journalRoutes)[Id]>;
};

const tenant = 'zz';
const at = '2026-12-04T10:00:00.000Z';

const run: z.input<typeof JournalRun> = {
  id: 'run-2',
  scenarioId: 'sc-custom-c',
  scenarioLabel: 'Custom (from Plan C)',
  scenarioVersion: 2,
  inputHash: 'sha256:9f2c',
  kind: 'save',
  author: { id: 'u-1', name: 'Pat Owner' },
  createdAt: at,
  note: 'Before the board call',
  headline: { 'res.net[]': 119.3, 'res.bar[]': 143, 'res.gap[]': -23.7 },
  changed: {
    count: 1,
    people: 1,
    top: [{ var: 'g.target_net', member: '', label: 'Net target', from: 100, to: 150, by: 'Pat Owner' }],
    delta: { 'res.net[]': 4.2, 'res.gap[]': 4.2 },
  },
};

export const journalRouteFixtures = {
  runSave: { params: { tenant, id: 'sc-custom-c' }, body: { note: 'Before the board call' }, response: run },
  journalList: {
    params: { tenant },
    query: { scenario: 'sc-custom-c', kind: 'save', q: 'board' },
    response: { runs: [run], nextCursor: null },
  },
  journalCompare: {
    params: { tenant },
    query: { a: 'run-1', b: 'run-2' },
    response: {
      a: { ...run, id: 'run-1', scenarioVersion: 1, kind: 'auto', note: null },
      b: run,
      inputs: [{ var: 'g.target_net', member: '', label: 'Net target', a: 100, b: 150 }],
      headline: [{ cell: 'res.net[]', label: 'Net savings', a: 115.1, b: 119.3, delta: 4.2 }],
    },
  },
  journalInsights: {
    params: { tenant },
    response: {
      challenged: [{ var: 'g.target_net', member: '', label: 'Net target', changes: 3, people: 2 }],
      unusedLevers: [{ id: 'lev.L07', label: 'Lever 7' }],
      drift: [
        {
          scenarioId: 'sc-custom-c',
          scenarioLabel: 'Custom (from Plan C)',
          cell: 'res.net[]',
          points: [
            { at: '2026-12-03T10:00:00.000Z', value: 115.1 },
            { at, value: 119.3 },
          ],
        },
      ],
    },
  },
  journalRestore: {
    params: { tenant, runId: 'run-1' },
    response: { scenario: { ...customC, id: 'sc-restored', label: 'Custom (from Plan C) · restored 4 Dec' }, run: { ...run, id: 'run-3', kind: 'restore' } },
  },
} satisfies JournalRouteFixtures;
