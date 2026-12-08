import type { z } from 'zod';
import type { InventoryImport } from '../inventory';
import type { StudyDataView, StudyImport, StudyReconcile } from '../study-data';
import type { InventoryRouteId, StudiesRouteId, inventoryRoutes, studiesRoutes } from '../routes';
import type { RouteFixture } from './core';

/** INV-01 and STU-01 wire fixtures: one per route. Tenant `zz` ("Fixture Air") is fictional; numbers are test data only. */
export type InventoryRouteFixtures = { [Id in InventoryRouteId]: RouteFixture<(typeof inventoryRoutes)[Id]> };
export type StudiesRouteFixtures = { [Id in StudiesRouteId]: RouteFixture<(typeof studiesRoutes)[Id]> };

const tenant = 'zz';
const at = '2026-12-04T10:00:00.000Z';

export const inventoryReady: z.input<typeof InventoryImport> = {
  id: 'inv-1',
  status: 'ready',
  stage: 'check',
  kind: 'site',
  fileName: 'sites.xlsx',
  score: 1,
  mapping: [
    { column: 'Site ID', field: 'id', auto: true },
    { column: 'Site name', field: 'label', auto: true },
    { column: 'Type', field: 'kind', auto: true },
    { column: 'Region', field: 'region', auto: true },
    { column: 'Users', field: 'users', auto: true },
  ],
  fields: [
    { id: 'id', label: 'Site ID', required: true },
    { id: 'label', label: 'Site name', required: true },
    { id: 'kind', label: 'Type', required: true },
    { id: 'region', label: 'Region', required: true },
    { id: 'users', label: 'Users', required: true },
  ],
  headers: ['Site ID', 'Site name', 'Type', 'Region', 'Users'],
  missing: [],
  preview: { rows: 412, kept: 405, members: 405, rejected: [{ row: 12, reason: 'Type "spaceport" is not a known site type' }], rejectedCount: 7, totals: { sites: 405, users: 51200 }, replaces: 380 },
  error: null,
  changesetId: null,
  createdAt: at,
  updatedAt: at,
};

export const inventoryRouteFixtures = {
  inventoryView: {
    params: { tenant },
    response: {
      kinds: [
        { kind: 'site', rows: 405, at, by: 'Pat Owner', file: 'sites.xlsx' },
        { kind: 'asset', rows: 0, at: null, by: null, file: null },
        { kind: 'licence', rows: 0, at: null, by: null, file: null },
        { kind: 'usage', rows: 0, at: null, by: null, file: null },
        { kind: 'offer', rows: 0, at: null, by: null, file: null },
      ],
    },
  },
  inventoryTemplate: { params: { tenant, kind: 'site' }, response: { fileName: 'site-template.csv', csv: 'Site ID,Site name,Type,Region,Users\nS-001,Main campus,hq,na,1200\n' } },
  inventoryImportCreate: {
    params: { tenant },
    body: { name: 'sites.xlsx', contentBase64: 'UEsDBBQA' },
    response: { ...inventoryReady, status: 'queued', stage: null, kind: null, score: null, mapping: [], headers: [], missing: [], preview: null },
  },
  inventoryImportGet: { params: { tenant, id: 'inv-1' }, response: inventoryReady },
  inventoryImportMapping: { params: { tenant, id: 'inv-1' }, body: { kind: 'site', mapping: { region: 'Zone' } }, response: inventoryReady },
  inventoryImportApply: { params: { tenant, id: 'inv-1' }, body: { clientRequestId: 'req-inv-1' }, response: { changesetId: 'cs-inv-1', kind: 'site', rows: 405 } },
  inventoryImportDiscard: { params: { tenant, id: 'inv-1' }, response: { ...inventoryReady, status: 'discarded' } },
} satisfies InventoryRouteFixtures;

/** UAT-06: a Devices data view with one group, and a ready upload of it. */
export const studyReconcileFixture: z.input<typeof StudyReconcile> = {
  measure: { id: 'annual', label: 'Annual cost', unit: 'usd_m' },
  itemised: 21.6,
  model: { ids: ['lv.euc'], label: 'End-user', value: 21.6 },
  remainder: 0,
  covered: 1,
  internal: { groups: 21.6, total: 21.6, ok: true },
  sharedTie: null,
  note: 'Book value is not in the model',
};

const deviceValues = { units: 4594, nbv: 3.3, annual: 21.6 };

export const studyDataViewFixture: z.input<typeof StudyDataView> = {
  study: 'dev',
  source: 'sample',
  kinds: [{ kind: 'asset', rows: 0, at: null, editable: true }],
  shared: ['slb'],
  columns: [
    { id: 'units', label: 'Units', unit: 'count', total: true },
    { id: 'nbv', label: 'Book value', unit: 'usd_m', total: true },
    { id: 'annual', label: 'Annual cost', unit: 'usd_m', total: true },
  ],
  groups: [{ id: 'laptop', label: 'Laptop', values: deviceValues, lines: [{ id: 'laptop|Dell|Latitude 5440', label: 'Dell Latitude 5440', values: deviceValues }], moreLines: 0 }],
  totals: deviceValues,
  tiles: [
    { id: 'units', label: 'Units', value: 4594, unit: 'count', ties: false },
    { id: 'nbv', label: 'Book value', value: 3.3, unit: 'usd_m', ties: false },
    { id: 'annual', label: 'Annual cost', value: 21.6, unit: 'usd_m', ties: true },
  ],
  reconcile: studyReconcileFixture,
  asOf: 2026,
  members: 1,
  warnings: [],
};

export const studyImportReady: z.input<typeof StudyImport> = {
  id: 'inv-2',
  study: 'dev',
  status: 'ready',
  fileName: 'devices.xlsx',
  missing: [],
  error: null,
  delta: {
    from: 'sample',
    added: 1,
    changed: 1,
    removed: 0,
    unchanged: 0,
    lines: [{ group: 'Laptop', label: 'Dell Latitude 5440', status: 'changed', before: 4594, after: 4700 }],
    moreLines: 0,
    tiles: [{ id: 'units', label: 'Units', unit: 'count', before: 4594, after: 4700 }],
    reconcile: { before: studyReconcileFixture, after: { ...studyReconcileFixture, itemised: 21.9, remainder: -0.3 } },
    rejected: { count: 0, first: [] },
    alsoChanges: ['slb'],
  },
};

export const studiesRouteFixtures = {
  studiesView: {
    params: { tenant },
    query: { scenarioId: 'sc-preset-c' },
    response: {
      tiles: [
        { study: 'tel', problem: 'network_design', title: 'Network', available: true, data: [{ kind: 'site', rows: 405, at }, { kind: 'offer', rows: 0, at: null }], ready: true, run: null, inPlan: false },
        {
          study: 'dev', problem: 'device_lifecycle', title: 'Devices', available: true, data: [{ kind: 'asset', rows: 0, at: null }], ready: false,
          run: { runId: 'run-dev-1', at, status: 'done', sample: true, headline: { value: 4.2, unit: '$M/yr', label: 'Run-rate' }, stale: false }, inPlan: true,
        },
        { study: 'lic', problem: 'licence_mix', title: 'Licences', available: true, data: [{ kind: 'licence', rows: 0, at: null }, { kind: 'usage', rows: 0, at: null }], ready: false,
          run: { runId: 'run-lic-1', at, status: 'done', sample: true, headline: { value: 1.9, unit: '$M/yr', label: 'Run-rate' }, stale: false }, inPlan: false,
        },
        {
          study: 'slb', problem: 'leaseback', title: 'Leaseback', available: true, data: [{ kind: 'asset', rows: 0, at: null }], ready: false,
          run: { runId: 'run-slb-1', at, status: 'done', sample: true, headline: { value: 89, unit: '$M', label: 'Cash' }, stale: false }, inPlan: false,
        },
        { study: 'loc', problem: 'location_plan', title: 'Footprint', available: true, data: [], ready: true, run: null, inPlan: false },
      ],
      backed: { amount: 41, of: 143, levers: [{ lever: 'L14', study: 'dev', runId: 'run-dev-1' }] },
    },
  },
  footprintToday: {
    params: { tenant },
    body: { scenarioId: 'sc-preset-c' },
    response: {
      locations: [
        { id: 'us', label: 'United States', country: 'US', channel: 'employee_onshore', home: true, linked: { rate: { dev: 'bls-oews-15-1252-software-developers-median-annual' }, wageInflation: null }, rate: { dev: 176774 }, wageInflation: 0.03, attrition: 0.08, talentShare: 0.1 },
        { id: 'in_gcc', label: 'India GCC', country: 'IN', channel: 'captive', home: false, linked: { rate: { dev: 'offshore-india-software-developer-i-median-salary' }, wageInflation: 'offshore-india-gcc-projected-salary-hike-2025' }, rate: { dev: 42900 }, wageInflation: 0.099, attrition: 0.17, talentShare: 0.12 },
      ],
      families: [{ family: 'dev', label: 'Development', icon: '<path d="M8 8l-4 4 4 4"/>', today: { us: 900, in_gcc: 315 }, split: { employee_onshore: 0.3, captive: 0.35 } }],
      total: 1215,
      warnings: [],
    },
  },
  studyDataView: { params: { tenant, study: 'dev' }, query: { scenarioId: 'sc-preset-c' }, response: studyDataViewFixture },
  studyDataLines: {
    params: { tenant, study: 'lic' },
    query: { scenarioId: 'sc-preset-c', q: 'suite', page: 1 },
    response: {
      study: 'lic',
      source: 'sample',
      columns: [{ id: 'owned', label: 'Owned', unit: 'count', total: true }],
      lines: [{ id: 'Suite|E5|user', group: 'Publisher A', groupLabel: 'Publisher A', label: 'Suite · E5', sub: 'user', values: { owned: 600 }, edit: ['owned'] }],
      matched: 1,
      total: 5,
      totals: { owned: 600 },
      page: 1,
      pages: 1,
    },
  },
  studyDataEdit: {
    params: { tenant, study: 'dev' },
    body: { scenarioId: 'sc-preset-c', group: 'laptop', column: 'units', value: 4000, clientRequestId: 'req-sde-1' },
    response: { changesetIds: ['cs-inv-3'], scenarioId: 'sc-preset-c' },
  },
  studyWorkbook: { params: { tenant, study: 'dev' }, query: { scenarioId: 'sc-preset-c' }, response: { fileName: 'zz-dev-2026-12-04.xlsx', contentBase64: 'UEsDBA==' } },
  studyImportCreate: {
    params: { tenant, study: 'dev' },
    body: { scenarioId: 'sc-preset-c', name: 'devices.xlsx', contentBase64: 'UEsDBA==' },
    response: { ...studyImportReady, status: 'checking', delta: null },
  },
  studyImportGet: { params: { tenant, study: 'dev', id: 'inv-2' }, query: { scenarioId: 'sc-preset-c' }, response: studyImportReady },
  studyImportApply: { params: { tenant, study: 'dev', id: 'inv-2' }, body: { scenarioId: 'sc-preset-c', clientRequestId: 'req-sdi-1' }, response: { changesetIds: ['cs-inv-2'], scenarioId: 'sc-preset-c' } },
  studyImportDiscard: { params: { tenant, study: 'dev', id: 'inv-2' }, response: { ...studyImportReady, status: 'discarded', delta: null } },
  studyParticipation: {
    params: { tenant, study: 'dev' },
    body: { scenarioId: 'sc-preset-c', on: true, clientRequestId: 'req-part-1' },
    response: { state: 'on', scenarioId: 'sc-custom-c', forkedFrom: 'sc-preset-c', runId: 'run-dev-1', changesetId: 'cs-study-2', net: { from: 119.3, to: 119.9 } },
  },
  solverRunApply: {
    params: { tenant, id: 'run-dev-1' },
    body: { clientRequestId: 'req-run-1' },
    response: { changesetId: 'cs-study-1', scenarioId: 'sc-custom-c', forkedFrom: 'sc-preset-c', net: { from: 119.3, to: 122.4 } },
  },
} satisfies StudiesRouteFixtures;
