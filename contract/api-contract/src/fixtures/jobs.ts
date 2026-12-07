import type { z } from 'zod';
import type { DeltaReport, ImportJob } from '../excel';
import type { ReconfigJob } from '../ai';
import type { ProblemId, SolverResult, SolverRun, SolverSpec } from '../solvers';
import type { ApiRouteId, apiRoutes, jobRoutes, JobRouteId } from '../routes';
import { coreRouteFixtures, type RouteFixture } from './core';
import { askRouteFixtures } from './ask';
import { inventoryRouteFixtures, studiesRouteFixtures } from './studies';
import { journalRouteFixtures } from './journal';
import { planRouteFixtures, sourcingRouteFixtures } from './sourcing';
import {
  adminRouteFixtures,
  authRouteFixtures,
  benchmarkRouteFixtures,
  builderRouteFixtures,
  capacityRouteFixtures,
  interactionRouteFixtures,
  onboardingRouteFixtures,
  peopleRouteFixtures,
  telemetryRouteFixtures,
  qualityRouteFixtures,
  tenancyRouteFixtures,
} from './m6';

/**
 * CON-03 wire fixtures: one per job route, one spec + result per solver problem id, and a
 * delta report. Tenant `zz` and "Fixture Air" are fictional; numbers are test data only.
 * Byte routes hold `Uint8Array` bodies (not JSON) for `fileDownload` and `importCreate`.
 */
export type JobRouteFixtures = { [Id in JobRouteId]: RouteFixture<(typeof jobRoutes)[Id]> };
export type ApiRouteFixtures = { [Id in ApiRouteId]: RouteFixture<(typeof apiRoutes)[Id]> };

const tenant = 'zz';
const at = '2026-11-20T09:30:00.000Z';
const later = '2026-11-20T09:30:04.000Z';

type ProblemFixture<P extends ProblemId> = {
  spec: Extract<z.input<typeof SolverSpec>, { problem: P }>;
  result: z.input<typeof SolverResult>;
};

const diagnostics = { iterations: 14, ms: 212 };

/** A stress shock's `set` as the catalog carries it (variable id → value or signed text). */
const shock = (set: Record<string, number | string>) => set;

/** One `SolverSpec` and one `SolverResult` per problem id (`solvers.json` + `extensionProblems`). */
export const solverProblemFixtures = {
  goal_seek: {
    spec: {
      problem: 'goal_seek',
      params: { var: 'lev.L05.nb[]', output: 'res.gap[]', target: 0, bounds: [0, 1] },
    },
    result: {
      problem: 'goal_seek',
      status: 'unreachable',
      changes: [{ target: 'variable', key: 'lev.L05.nb', member: '', value: 1 }],
      ranked: [{ cell: 'lev.L05.nb[]', from: 0.6, to: 1, impact: 4.1 }],
      metrics: { 'res.gap[]': -3.2 },
      diagnostics,
      detail: { problem: 'goal_seek', value: 1, output: -3.2, reachable: false },
    },
  },
  breakeven: {
    spec: { problem: 'breakeven', params: { output: 'res.gap[]', target: 0 } },
    result: {
      problem: 'breakeven',
      status: 'feasible',
      changes: [],
      ranked: [{ cell: 'lev.L03.pct[]', from: 0.2, to: 0.31, impact: 7.3 }],
      metrics: {},
      diagnostics,
      detail: {
        problem: 'breakeven',
        rows: [
          { cell: 'lev.L03.pct[]', current: 0.2, needed: 0.31, min: 0, max: 0.4, feasible: true },
          {
            cell: 'lev.L08.cut[]',
            current: 0.1,
            needed: null,
            min: 0,
            max: 0.2,
            feasible: false,
            best: 0.2,
            bestOutput: -3.4,
          },
        ],
      },
    },
  },
  scenario_blend: {
    spec: {
      problem: 'scenario_blend',
      params: { from: 'sc-preset-c', to: 'sc-preset-d', output: 'res.gap[]', target: 0 },
    },
    result: {
      problem: 'scenario_blend',
      status: 'feasible',
      changes: [{ target: 'variable', key: 'lev.L03.pct', member: '', value: 0.27 }],
      ranked: [],
      metrics: { lambda: 0.62 },
      diagnostics,
      detail: { problem: 'scenario_blend', lambda: 0.62 },
    },
  },
  min_risk_mix: {
    spec: {
      problem: 'min_risk_mix',
      params: {
        objective: 'min_risk_exposure',
        decisionSets: ['lever_intensity'],
        constraints: [{ id: 'total' }, { id: 'one_time_cap', value: 40 }],
        method: 'explainable',
        seed: 7,
      },
    },
    result: {
      problem: 'min_risk_mix',
      status: 'optimal',
      changes: [
        { target: 'variable', key: 'lev.L09.dc', member: '', value: 0.5 },
        { target: 'variable', key: 'lev.L06.gain', member: '', value: 0.3 },
      ],
      ranked: [
        { cell: 'lev.L09.dc[]', from: 0.3, to: 0.5, impact: 9.1 },
        { cell: 'lev.L06.gain[]', from: 0.2, to: 0.3, impact: 4.4 },
      ],
      binding: [{ constraint: 'total', shadowPrice: 0.42 }],
      metrics: {
        'res.net[]': 143,
        'res.risk[]': 42,
        risk_exposure: 42,
        // The Path scatter's reference points (SOL-13): net and risk of C, D and the all-VP plan.
        'net[C]': 119.3,
        'risk_exposure[C]': 37.3,
        'net[D]': 166.9,
        'risk_exposure[D]': 54.8,
        'net[allvps]': 148.1,
        'risk_exposure[allvps]': 43.6,
      },
      diagnostics: { ...diagnostics, seed: 7 },
      detail: { problem: 'min_risk_mix' },
    },
  },
  pareto: {
    spec: {
      problem: 'pareto',
      params: { axis: 'risk', sweep: { from: 100, to: 110, step: 5 } },
    },
    result: {
      problem: 'pareto',
      status: 'feasible',
      changes: [],
      ranked: [],
      metrics: {},
      diagnostics,
      detail: {
        problem: 'pareto',
        points: [
          { bar: 100, net: 100.2, risk: 21, oneTime: 30, feasible: true, scenarioId: null },
          { bar: 105, net: 105.1, risk: 24, oneTime: 31, feasible: true, scenarioId: null },
          { bar: 110, net: 110, risk: 28, oneTime: 33, feasible: true, scenarioId: null },
        ],
      },
    },
  },
  vp_feasible: {
    spec: {
      problem: 'vp_feasible',
      params: {
        constraints: [{ id: 'per_vp' }],
        decisionSets: ['lever_intensity', 'lever_timing'],
      },
    },
    result: {
      problem: 'vp_feasible',
      status: 'infeasible',
      changes: [],
      ranked: [],
      binding: [{ constraint: 'per_vp[vp_x]', shadowPrice: 1.3 }],
      metrics: { 'res.net[]': 148.1 },
      diagnostics,
      detail: { problem: 'vp_feasible', coverage: [{ vp: 'vp_x', coverage: 0.94 }] },
    },
  },
  monte_carlo: {
    spec: {
      problem: 'monte_carlo',
      params: { iterations: 200, seed: 1, outputs: ['res.net[]'] },
    },
    result: {
      problem: 'monte_carlo',
      status: 'feasible',
      changes: [],
      ranked: [],
      metrics: { pClear: 0.045 },
      diagnostics: { iterations: 200, ms: 820, seed: 1 },
      detail: {
        problem: 'monte_carlo',
        iterations: 200,
        seed: 1,
        percentiles: [{ cell: 'res.net[]', p10: 101, p50: 118, p90: 136 }],
        probabilities: [{ cell: 'res.net[]', against: 'res.bar[]', p: 0.045 }],
        histograms: [
          {
            cell: 'res.net[]',
            bins: [
              { lo: 90, hi: 110, count: 70 },
              { lo: 110, hi: 130, count: 100 },
              { lo: 130, hi: 150, count: 30 },
            ],
          },
        ],
        contributions: [{ lever: 'L05', share: 0.31 }],
      },
    },
  },
  sensitivity: {
    spec: {
      problem: 'sensitivity',
      params: { method: 'tornado', outputs: ['res.net[]'], range: { mode: 'registry' } },
    },
    result: {
      problem: 'sensitivity',
      status: 'feasible',
      changes: [],
      ranked: [{ cell: 'lev.L05.nb[]', from: 0, to: 1, impact: 12.5 }],
      metrics: {},
      diagnostics,
      detail: {
        problem: 'sensitivity',
        method: 'tornado',
        output: 'res.net[]',
        rows: [
          {
            cell: 'lev.L05.nb[]',
            category: 'lever',
            swing: 12.5,
            low: { input: 0, output: 110.1 },
            high: { input: 1, output: 122.6 },
            elasticity: null,
            first: null,
            total: null,
          },
        ],
      },
    },
  },
  stress_presets: {
    spec: { problem: 'stress_presets', params: { presets: ['GCC hiring freeze'] } },
    result: {
      problem: 'stress_presets',
      status: 'feasible',
      changes: [],
      ranked: [],
      metrics: {},
      diagnostics,
      detail: {
        problem: 'stress_presets',
        presets: [
          {
            name: 'GCC hiring freeze',
            scale: 1,
            outputs: { 'res.net[]': 104.2 },
            delta: { 'res.net[]': -15.1 },
          },
        ],
        catalog: [
          { name: 'GCC hiring freeze', set: shock({ 'lev.L03.pct': 0 }) },
          { name: 'Fixture shock', set: shock({ 'corp.jet_direct': '+0.30' }), shift: { 'lev.start': 3 } },
        ],
      },
    },
  },
  wave_plan: {
    spec: {
      problem: 'wave_plan',
      params: {
        window: { from: 1, to: 9 },
        quarterlyOneTimeCap: 8,
        maxLaunchesPerQuarter: 3,
        objective: 'net',
        levers: ['L03', 'L05'],
      },
    },
    result: {
      problem: 'wave_plan',
      status: 'feasible',
      changes: [{ target: 'variable', key: 'lev.start', member: 'L03', value: 2 }],
      ranked: [{ cell: 'lev.start[L03]', from: 4, to: 2, impact: 1.8 }],
      binding: [{ constraint: 'quarterly_one_time_cap[1]', shadowPrice: 0.4 }],
      metrics: { 'res.net[]': 121.8 },
      diagnostics,
      detail: {
        problem: 'wave_plan',
        levers: [
          { lever: 'L03', from: 4, to: 2, quarter: 1 },
          { lever: 'L05', from: 1, to: 1, quarter: 1 },
        ],
        quarters: [
          { quarter: 1, oneTime: 8, launches: 2, cap: 8, launchCap: 3 },
          { quarter: 2, oneTime: 0, launches: 0, cap: 8, launchCap: 3 },
          { quarter: 3, oneTime: 0, launches: 0, cap: 8, launchCap: 3 },
          { quarter: 4, oneTime: 0, launches: 0, cap: 8, launchCap: 3 },
        ],
        netBefore: 120,
        netAfter: 121.8,
        capacity: {
          slips: [{ lever: 'L03', from: 2, to: 4 }],
          unstaffable: [],
          over: [],
          spill: [{ lever: 'L05', role: 'architects', fteMonths: 0.5 }],
          objectiveUnconstrained: 122.3,
          costOfCapacity: 0.5,
        },
      },
    },
  },
  cvar_frontier: {
    spec: { problem: 'cvar_frontier', params: { points: 3, scenarios: 500, seed: 7, alpha: 0.95 } },
    result: {
      problem: 'cvar_frontier',
      status: 'optimal',
      changes: [{ target: 'variable', key: 'lev.L01.pct', member: '', value: 0.7 }],
      ranked: [{ cell: 'lev.L01.pct[]', from: 0.5, to: 0.7, impact: 3.4 }],
      metrics: { 'res.net[]': 124.1, cvar95: 18.2 },
      diagnostics: { iterations: 60, ms: 1840, seed: 7 },
      detail: {
        problem: 'cvar_frontier',
        alpha: 0.95,
        scenarios: 500,
        seed: 7,
        points: [
          { budget: 12, mix: { L01: 0.4, L09: 0.6 }, expectedNet: 112, var95: 9.1, cvar95: 12, efficient: true, scenarioId: null },
          { budget: 18, mix: { L01: 0.7, L09: 0.8 }, expectedNet: 124.1, var95: 14, cvar95: 18.2, efficient: true, scenarioId: null },
          { budget: 24, mix: { L01: 0.7, L09: 0.8 }, expectedNet: 124.1, var95: 14, cvar95: 18.2, efficient: false, scenarioId: null },
        ],
        current: { expectedNet: 119.3, var95: 13.5, cvar95: 19 },
      },
    },
  },
  sobol: {
    spec: { problem: 'sobol', params: { output: 'res.net[]', top: 2, samples: 1024, seed: 7 } },
    result: {
      problem: 'sobol',
      status: 'feasible',
      changes: [],
      ranked: [],
      metrics: {},
      diagnostics: { iterations: 4096, ms: 3120, seed: 7 },
      detail: {
        problem: 'sobol',
        output: 'res.net[]',
        samples: 1024,
        bootstrap: 200,
        confidence: 0.95,
        seed: 7,
        rows: [
          {
            input: 'lev.L01.pct[]',
            label: 'Contractor conversion',
            first: 0.42,
            total: 0.51,
            firstCi: { lo: 0.38, hi: 0.46 },
            totalCi: { lo: 0.47, hi: 0.55 },
          },
          {
            input: 'lev.L09.pct[]',
            label: 'Cloud rightsizing',
            first: 0.21,
            total: 0.27,
            firstCi: { lo: 0.18, hi: 0.24 },
            totalCi: { lo: 0.24, hi: 0.3 },
          },
        ],
      },
    },
  },
  robust_plan: {
    spec: { problem: 'robust_plan', params: { bar: 90, scenarios: 500, seed: 7, alpha: 0.95 } },
    result: {
      problem: 'robust_plan',
      status: 'feasible',
      changes: [{ target: 'variable', key: 'lev.L01.pct', member: '', value: 0.7 }],
      ranked: [],
      metrics: { expected_net: 112, p_clear_bar: 0.81, worst_avg: 91.2 },
      diagnostics: { iterations: 40, ms: 9200, seed: 7 },
      detail: {
        problem: 'robust_plan',
        bar: 90,
        alpha: 0.95,
        scenarios: 500,
        seed: 7,
        clears: true,
        plan: { expectedNet: 112, pClear: 0.81, worstAvg: 91.2 },
        current: { expectedNet: 104, pClear: 0.7, worstAvg: 80.5 },
        mix: { L01: 0.7, L09: 0.9 },
        sentence: 'This plan clears $90M in a bad year (worst 5% average).',
      },
    },
  },
  confidence: {
    spec: { problem: 'confidence', params: { priors: { slippage: { max: 4 } }, samples: 512, seed: 7, bar: 100 } },
    result: {
      problem: 'confidence',
      status: 'feasible',
      changes: [],
      ranked: [],
      metrics: { p_at_bar: 0.42 },
      diagnostics: { iterations: 4, ms: 400, seed: 7 },
      detail: {
        problem: 'confidence',
        output: 'res.net[]',
        samples: 512,
        seed: 7,
        bar: 100,
        pBar: 0.42,
        mean: 98,
        p10: 82,
        p50: 98,
        p90: 113,
        curve: [
          { s: 70, p: 1 },
          { s: 100, p: 0.42 },
          { s: 125, p: 0 },
        ],
        priors: [
          { id: 'slippage', label: 'Start delays', unit: 'months', min: 0, mode: 1, max: 4, bounds: { lo: 0, hi: 12, step: 0.5 } },
          { id: 'inflation', label: 'Inflation', unit: '%', min: -0.01, mode: 0.005, max: 0.04, bounds: { lo: -0.03, hi: 0.1, step: 0.001 } },
        ],
        drivers: [
          { id: 'slippage', label: 'Start delays', first: 0.6, total: 0.62 },
          { id: 'inflation', label: 'Inflation', first: 0.2, total: 0.22 },
        ],
        families: [
          { id: 'slippage', label: 'Start delays', first: 0.6, total: 0.62 },
          { id: 'inflation', label: 'Inflation', first: 0.2, total: 0.22 },
        ],
      },
    },
  },
  why_not: {
    spec: {
      problem: 'why_not',
      params: {
        base: { problem: 'min_risk_mix', params: {} },
        forced: [{ kind: 'lever', lever: 'L11', level: 0 }],
      },
    },
    result: {
      problem: 'why_not',
      status: 'feasible',
      changes: [{ target: 'variable', key: 'lev.L11.pct', member: '', value: 0 }],
      ranked: [],
      metrics: { net: 143.1, net_original: 147.3, net_delta: -4.2 },
      diagnostics: { iterations: 40, ms: 1800, seed: 1 },
      detail: {
        problem: 'why_not',
        inner: 'min_risk_mix',
        possible: true,
        breach: null,
        forced: [{ kind: 'lever', key: 'L11', label: 'Cloud', from: 0.5, to: 0, text: 'Keeping Cloud off' }],
        rows: [
          {
            id: 'net',
            label: 'Net savings',
            unit: '$M',
            original: 147.3,
            alternative: 143.1,
            delta: -4.2,
            originalText: '$147.3M',
            alternativeText: '$143.1M',
            deltaText: '-$4.2M',
          },
        ],
        shifts: [{ cell: 'lev.L12.life[]', label: 'Data centre', from: 0.15, to: 0.3, fromText: '15%', toText: '30%' }],
        sentence: 'Keeping Cloud off costs $4.2M of net savings; the solver compensates by turning up Data centre.',
      },
    },
  },
  device_lifecycle: {
    spec: { problem: 'device_lifecycle', params: { data: { source: 'sample' }, horizon: 5, options: ['buy', 'lease', 'daas'] } },
    result: {
      problem: 'device_lifecycle',
      status: 'optimal',
      changes: [
        { target: 'variable', key: 'lev.on', member: 'L14', value: 1 },
        { target: 'variable', key: 'lev.L14.pct', member: '', value: 0.17 },
      ],
      ranked: [],
      metrics: { saving: 4.9, p10: 4.1, p50: 4.9, p90: 5.7, capex_y1: 8.2 },
      diagnostics: { iterations: 3, ms: 40, seed: 1 },
      detail: {
        problem: 'device_lifecycle',
        sample: true,
        headline: { value: 4.9, unit: '$M/yr', label: 'Run-rate' },
        kpis: [
          { id: 'capex_y1', label: 'Refresh capex Y1', value: 8.2, unit: '$M' },
          { id: 'spares', label: 'Spares', value: 140, unit: 'units' },
          { id: 'tickets', label: 'Tickets', value: -0.12, unit: 'pct', tone: 'pos' },
        ],
        handoff: {
          rows: [{ lever: 'L14', var: 'lev.L14.pct', label: 'End-user cost reduction', unit: '%', from: 0.15, to: 0.17, rate: true, rr: { from: 4.3, to: 4.8 }, capped: null, kept: false }],
          net: { from: 119.3, to: 119.8 },
          assumed: 4.3,
          unmapped: [],
          warnings: [],
        },
        basis: { node: 'lv.euc', label: 'End-user spend', value: 29, covered: 1 },
        classes: [
          {
            class: 'mobile',
            label: 'Mobile',
            icon: '<rect x="8" y="3" width="8" height="18" rx="2"/>',
            family: 'end_user',
            count: 12000,
            today: { option: 'buy', cycle: 4, eac: 398 },
            best: { option: 'daas', cycle: 3, eac: 277 },
            saving: 1.45,
            spares: 60,
            sparesCost: 0.004,
          },
        ],
        years: [
          { year: 1, today: 30, best: 31 },
          { year: 2, today: 30, best: 27 },
        ],
        range: { p10: 4.1, p50: 4.9, p90: 5.7 },
      },
    },
  },
  licence_mix: {
    spec: { problem: 'licence_mix', params: { data: { source: 'sample' }, buffer: 0.03, moves: ['harvest', 'downgrade', 'rebundle', 'metric'], respectRenewals: true } },
    result: {
      problem: 'licence_mix',
      status: 'optimal',
      changes: [
        { target: 'variable', key: 'lev.on', member: 'L10', value: 1 },
        { target: 'variable', key: 'lev.L10.shelf', member: '', value: 0.15 },
      ],
      ranked: [],
      metrics: { saving: 1.9, in_year: 0.9, today: 8, best: 6.1 },
      diagnostics: { iterations: 1, ms: 12, seed: 0 },
      detail: {
        problem: 'licence_mix',
        sample: true,
        headline: { value: 1.9, unit: '$M/yr', label: 'Run-rate' },
        kpis: [
          { id: 'unused', label: 'Unused seats', value: 1200, unit: 'units' },
          { id: 'shortfall', label: 'Compliance gap', value: 0, unit: 'units' },
          { id: 'renewal', label: 'Next renewal', value: 7, unit: 'month' },
        ],
        handoff: {
          rows: [{ lever: 'L10', var: 'lev.L10.shelf', label: 'Shelfware harvested', unit: '%', from: 0.1, to: 0.15, rate: true, rr: { from: 33.5, to: 38.6 }, capped: 'max', kept: false }],
          net: { from: 119.3, to: 124.4 },
          assumed: 33.5,
          unmapped: [],
          warnings: [],
        },
        basis: { node: 'lev.L09.sw9', label: 'Software spend', value: 20, covered: 0.4 },
        today: 8,
        best: 6.1,
        steps: [
          { move: 'harvest', saving: 0.9 },
          { move: 'downgrade', saving: 0.6 },
          { move: 'rebundle', saving: 0.1 },
          { move: 'metric', saving: 0.4 },
          { move: 'compliance', saving: -0.1 },
        ],
        complianceGap: { seats: 20, cost: 0.1 },
        inYear: 0.9,
        products: [
          {
            publisher: 'Publisher A',
            product: 'Suite',
            owned: [{ item: 'E5', kind: 'edition', n: 6000 }],
            best: [
              { item: 'E1', kind: 'edition', n: 600 },
              { item: 'E3+Voice', kind: 'bundle', n: 400 },
            ],
            saving: 1.6,
            renewal: '2027-07',
          },
        ],
      },
    },
  },
  network_design: {
    spec: { problem: 'network_design', params: { data: { source: 'sample' }, tiers: { airport: 'gold' }, maxCarriers: 3, latencyScale: 1 } },
    result: {
      problem: 'network_design',
      status: 'optimal',
      changes: [
        { target: 'variable', key: 'lev.on', member: 'L13', value: 1 },
        { target: 'variable', key: 'lev.L13.pct', member: '', value: 0.07 },
      ],
      ranked: [],
      metrics: { designed: 7.9, bill: 10.4, gap: 2.5, one_time: 0.6 },
      diagnostics: { iterations: 1, ms: 20, seed: 0 },
      detail: {
        problem: 'network_design',
        sample: true,
        headline: { value: 2.5, unit: '$M/yr', label: 'Run-rate' },
        kpis: [
          { id: 'risk', label: 'Sites at risk', value: 3, unit: 'units', tone: 'warn' },
          { id: 'carriers', label: 'Carriers', value: 2, unit: 'units' },
          { id: 'onetime', label: 'One-time', value: 0.6, unit: '$M' },
        ],
        handoff: {
          rows: [{ lever: 'L13', var: 'lev.L13.pct', label: 'Network cost reduction', unit: '%', from: 0.22, to: 0.07, rate: true, rr: { from: 8.3, to: 2.3 }, capped: null, kept: false }],
          net: { from: 119.3, to: 113.3 },
          assumed: 8.3,
          unmapped: [],
          warnings: [],
        },
        basis: { node: 'lv.net', label: 'Network spend', value: 10.4, covered: 1 },
        prices: 'sample',
        bill: 10.4,
        designed: 7.9,
        gap: 2.5,
        oneTime: 0.6,
        atRisk: [{ site: 'S-001', label: 'Airport NA 1', reason: 'One carrier' }],
        unserved: [],
        carriers: [
          { carrier: 'Carrier B', share: 0.6, cost: 4.7 },
          { carrier: 'Carrier C', share: 0.4, cost: 3.2 },
        ],
        kinds: [{ kind: 'airport', label: 'Airport', tier: 'gold', sites: 6 }],
        sites: [
          {
            site: 'S-001',
            label: 'Airport NA 1',
            kind: 'airport',
            region: 'na',
            tier: 'gold',
            links: [
              { carrier: 'Carrier B', tech: 'dia', mbps: 100, monthly: 700, role: 'primary' },
              { carrier: 'Carrier C', tech: 'dia', mbps: 100, monthly: 720, role: 'second' },
            ],
          },
        ],
        siteTotal: 1,
        core: [],
      },
    },
  },
  leaseback: {
    spec: { problem: 'leaseback', params: { data: { source: 'sample' }, terms: [36], ends: ['buyback'], cashTarget: 'max', covenant: { cap: 3 }, families: ['dc', 'network', 'facility'], carveOut: { enabled: true } } },
    result: {
      problem: 'leaseback',
      status: 'optimal',
      changes: [{ target: 'variable', key: 'corp.slb', member: 'fy27', value: 338 }],
      ranked: [],
      metrics: { cash_now: 38, npv: -4.1, pnl_y1: -6.2, leverage_after: 5.8 },
      diagnostics: { iterations: 1, ms: 15, seed: 0 },
      detail: {
        problem: 'leaseback',
        sample: true,
        headline: { value: 38, unit: '$M', label: 'Cash' },
        kpis: [
          { id: 'pnl', label: 'P&L year 1', value: -6.2, unit: '$M', tone: 'warn' },
          { id: 'lease', label: 'Lease payments', value: 3.1, unit: '$M/yr' },
          { id: 'leverage', label: 'Leverage', value: 5.8, unit: 'x' },
        ],
        handoff: {
          rows: [{ lever: 'SLB', var: 'corp.slb', label: 'Sale-leaseback and asset sale proceeds', unit: '$M', from: 300, to: 338, rate: false, rr: null, capped: null, kept: false }],
          net: null,
          assumed: null,
          unmapped: [],
          warnings: [],
        },
        basis: null,
        plans: {
          hold: { cashNow: 0, npv: 0, pnlY1: 0, leverage: 5.83, itRunDelta: 0, implicitRate: null },
          leaseback: { cashNow: 38, npv: -4.1, pnlY1: -6.2, leverage: 5.8, itRunDelta: 3.1, implicitRate: 0.079 },
          carveOut: { cashNow: 21, npv: -2.4, pnlY1: -3.1, leverage: 5.81, itRunDelta: 1.2, implicitRate: 0.063 },
        },
        cohorts: [
          { class: 'server_x86', label: 'x86 server', icon: '<path d="M4 6h16v5H4z"/>', band: '0-1', count: 100, nbv: 0.6, fmv: 0.5, choice: { option: 'leaseback', term: 36, end: 'buyback' }, cash: 0.46, npv: -0.07 },
        ],
        leverage: { before: 5.83, after: 5.8, cap: null },
        debtRate: 0.052,
        finance: { ebitdar: { value: 40, source: 'model' }, netDebt: { value: 110, source: 'model' }, taxRate: { value: 0.05, source: 'model' } },
        soldShare: 0.6,
        gap: 0,
        maxCash: 38,
        feasible: true,
        carveFamilies: ['dc'],
      },
    },
  },
  location_plan: {
    spec: { problem: 'location_plan', params: { horizon: 5, locations: ['us', 'in_gcc'], concentrationCap: 0.5, allowSeverance: true } },
    result: {
      problem: 'location_plan',
      status: 'optimal',
      changes: [{ target: 'variable', key: 'lev.L05.rel', member: '', value: 0.0075 }],
      ranked: [],
      metrics: { cumulative: 46, npv: 33, year1: 3.2 },
      diagnostics: { iterations: 1, ms: 15, seed: 0 },
      detail: {
        problem: 'location_plan',
        sample: false,
        headline: { value: 8, unit: '$M/yr', label: 'Run-rate' },
        kpis: [
          { id: 'gcc', label: 'GCC', value: 120, unit: 'FTE' },
          { id: 'year1', label: 'Year-1 saving', value: 3.2, unit: '$M' },
          { id: 'binding', label: 'Binding', value: 2, unit: 'units' },
        ],
        handoff: {
          rows: [{ lever: 'L05', var: 'lev.L05.rel', label: 'Targeted US role relocation to GCC beyond attrition', unit: '% of US FTE', from: 0.015, to: 0.0075, rate: true, rr: { from: 1.1, to: 0.6 }, capped: null, kept: false }],
          net: { from: 119.3, to: 118.8 },
          assumed: 1.1,
          unmapped: ['Moves to Poland stay in the study'],
          warnings: [],
        },
        basis: null,
        horizon: 5,
        locations: [
          { id: 'us', label: 'United States', country: 'US', channel: 'employee_onshore', home: true, linked: { rate: { dev: 'bls-oews-15-1252-software-developers-median-annual' }, wageInflation: null }, rate: { dev: 176774 }, wageInflation: 0.03, attrition: 0.08, talentShare: 0.1 },
          { id: 'in_gcc', label: 'India GCC', country: 'IN', channel: 'captive', home: false, linked: { rate: { dev: 'offshore-india-software-developer-i-median-salary' }, wageInflation: 'offshore-india-gcc-projected-salary-hike-2025' }, rate: { dev: 42900 }, wageInflation: 0.099, attrition: 0.17, talentShare: 0.12 },
        ],
        years: [
          { year: 1, cost: 190.2, statusQuo: 193.4, saving: 3.2, heads: { us: 2800, in_gcc: 1020 } },
          { year: 2, cost: 188, statusQuo: 196, saving: 8, heads: { us: 2600, in_gcc: 1150 } },
        ],
        today: { us: 3000, in_gcc: 900 },
        families: [{ family: 'dev', label: 'Development', icon: '<path d="M8 8l-4 4 4 4"/>', today: { us: 900, in_gcc: 315 }, end: { us: 700, in_gcc: 600 } }],
        gccPath: [120, 80, 0, 0, -10],
        npv: 33,
        cumulative: 46,
        binding: [{ kind: 'talent', ref: 'in_gcc', label: 'Talent · India GCC', years: [1] }],
        moves: [{ from: 'us', to: 'in_gcc', year: 1, heads: 120 }],
      },
    },
  },
} satisfies { [P in ProblemId]: ProblemFixture<P> };

const solverRun = (
  problem: ProblemId,
  extra: Partial<z.input<typeof SolverRun>> = {},
): z.input<typeof SolverRun> => ({
  id: `job-${problem}`,
  scenarioId: 'sc-custom-c',
  scenarioVersion: 3,
  inputHash: 'sha256:9f2c',
  spec: solverProblemFixtures[problem].spec,
  quick: false,
  save: false,
  status: 'done',
  progress: 1,
  progressNote: null,
  cancelRequested: false,
  cached: false,
  result: solverProblemFixtures[problem].result,
  resultScenarioId: null,
  error: null,
  createdBy: 'u-1',
  createdAt: at,
  updatedAt: later,
  ...extra,
});

/** A complete `SolverRun` per problem id (done, with its result). */
export const solverRunFixtures = Object.fromEntries(
  (Object.keys(solverProblemFixtures) as ProblemId[]).map((p) => [p, solverRun(p)]),
) as Record<ProblemId, z.input<typeof SolverRun>>;

/** `excel_template.json` `delta_report_schema`, with the spec's example rows. */
export const deltaReportFixture = {
  import_job_id: 'imp-1',
  export_job_id: 'exp-1',
  mode: 'three_way',
  summary: {
    unchanged: 412,
    changed_in_excel: 1,
    changed_in_app: 0,
    conflict: 1,
    invalid: 0,
    new_rows: 0,
    deleted_rows: 0,
    ignored: 0,
  },
  changes: [
    {
      sheet: 'Levers',
      key: 'lev.L05.nb',
      member: '',
      scenario: 'C',
      export: 0.6,
      workbook: 0.75,
      current: 0.6,
      status: 'changed_in_excel',
      messages: [],
    },
    {
      sheet: 'Targets',
      key: 'g.target_net',
      member: '',
      scenario: null,
      export: 140,
      workbook: 150,
      current: 145,
      status: 'conflict',
      messages: ['Changed in the app after export.'],
    },
  ],
  impact: {
    scenario: 'C',
    'res.net': [119.3, 123.1],
    'res.gap': [-23.7, -19.9],
    'br.eps27': [0.091, 0.094],
  },
} satisfies z.input<typeof DeltaReport>;

const workbookBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);

const importJob = {
  id: 'imp-1',
  filename: 'zz_it_savings_C_20261120-0930.xlsx',
  exportId: 'exp-1',
  status: 'awaiting_review',
  progress: 1,
  progressNote: null,
  report: deltaReportFixture,
  violations: [],
  ignored: { sheets: ['Notes'], columns: [{ sheet: 'Levers', header: 'My comments' }] },
  changesetId: null,
  error: null,
  createdBy: 'u-1',
  createdAt: at,
} satisfies z.input<typeof ImportJob>;

const reconfigJob = {
  id: 'ai-1',
  prompt: 'Set up Fixture Air',
  tenant: null,
  status: 'review',
  step: 'review',
  progress: 1,
  progressNote: null,
  plan: {
    mode: 'new_tenant',
    tenant: { name: 'Fixture Air', slug: 'zz', monogram: 'ZZ', ticker: null, currency: 'USD' },
    baseYear: 2026,
    targetYear: 2027,
    produce: ['seed', 'lever_tuning'],
    steps: ['Research public filings', 'Draft the seed', 'Calibrate the last fiscal year'],
  },
  sources: [
    {
      id: 'src-1',
      title: 'Fixture Air annual report 2025',
      publisher: 'Fixture Air',
      url: 'https://example.com/fixture-air/annual-report-2025',
      publishedAt: '2026-02-14',
      retrievedAt: at,
    },
  ],
  facts: [
    {
      id: 'f-1',
      item: 'headcount',
      label: 'IT headcount',
      value: 1200,
      unit: 'FTE',
      sourceId: 'src-1',
      asOf: '2025-12-31',
      confidence: 'M',
    },
    {
      id: 'f-2',
      item: 'gcc',
      label: 'Global capability centre',
      value: 'none found',
      unit: '',
      sourceId: null,
      asOf: null,
      confidence: 'L',
    },
  ],
  drafts: [
    {
      kind: 'seed',
      title: 'Fixture Air seed',
      summary: 'Tenant, 212 baseline lines, org, workforce, vendors and drivers.',
      changes: 1840,
      sections: [
        { section: 'line_items', changes: 212 },
        { section: 'workforce', changes: 96 },
      ],
      warnings: [],
      impact: [{ cell: 'res.net[]', before: null, after: 61.4 }],
    },
    {
      kind: 'lever_tuning',
      title: 'Lever tuning',
      summary: 'No large GCC: L03–L05 start low.',
      changes: 9,
      sections: [{ section: 'levers', changes: 9 }],
      warnings: [],
      impact: [{ cell: 'res.net[]', before: 61.4, after: 58.2 }],
    },
  ],
  validation: [],
  calibration: {
    fiscalYear: 2025,
    tolerance: 0.01,
    passed: true,
    repairRounds: 1,
    lines: [
      { metric: 'Revenue', cell: null, reported: 10000, model: 10012, residual: 0.0012, ok: true },
    ],
  },
  openQuestions: [
    {
      id: 'q-1',
      question: 'Which unions represent the IT workforce?',
      context: null,
      item: 'unions',
      blocking: false,
    },
  ],
  onboarding: {
    steps: [
      { id: 'tenant_record', state: 'done' },
      { id: 'baseline_lines', state: 'review' },
      { id: 'sources', state: 'todo' },
    ],
    done: 1,
    total: 3,
  },
  costEstimate: {
    model: 'claude-opus-5-5',
    inputTokens: 400000,
    outputTokens: 60000,
    usd: 7.5,
    maxTokens: 1000000,
  },
  usage: { inputTokens: 380000, outputTokens: 52000, usd: 6.9 },
  error: null,
  createdBy: 'u-1',
  createdAt: at,
  updatedAt: later,
} satisfies z.input<typeof ReconfigJob>;

export const jobRouteFixtures = {
  solverRunStart: {
    params: { tenant },
    body: { scenarioId: 'sc-custom-c', spec: solverProblemFixtures.min_risk_mix.spec, save: true },
    response: solverRun('min_risk_mix', {
      save: true,
      status: 'queued',
      progress: 0,
      inputHash: null,
      result: null,
      updatedAt: at,
    }),
  },
  solverRunQuick: {
    params: { tenant },
    body: { scenarioId: 'sc-custom-c', spec: solverProblemFixtures.goal_seek.spec },
    response: solverRun('goal_seek', { quick: true }),
  },
  solverRunLookup: {
    params: { tenant },
    query: { scenarioId: 'sc-custom-c', problem: 'monte_carlo' },
    response: { run: solverRun('monte_carlo', { cached: true }), current: true, trials: 2000 },
  },
  quantRobustSet: {
    params: { tenant },
    query: { scenarioId: 'sc-custom-c' },
    response: {
      atOnce: 2,
      families: [
        { id: 'rates', label: 'Rates', unit: '%', lo: 0.85, hi: 1.15, symmetric: true, bounds: { lo: 0, hi: 0.5, step: 0.05 }, reach: 0.15, text: '±15%' },
        { id: 'delays', label: 'Delays', unit: 'mo', lo: 0, hi: 3, symmetric: false, bounds: { lo: 0, hi: 9, step: 1 }, reach: 3, text: '+3 mo' },
      ],
    },
  },
  solverRunGet: {
    params: { tenant, id: 'job-monte_carlo' },
    response: solverRun('monte_carlo', {
      status: 'running',
      progress: 0.4,
      progressNote: 'Draw 800 of 2,000',
      result: null,
    }),
  },
  solverRunCancel: {
    params: { tenant, id: 'job-pareto' },
    response: solverRun('pareto', {
      status: 'running',
      progress: 0.6,
      progressNote: 'Bar 160',
      cancelRequested: true,
      result: null,
    }),
  },
  exportCreate: {
    params: { tenant },
    body: { scenarioIds: ['sc-preset-c'], sheets: ['Levers', 'Targets'], format: 'xlsx' },
    response: {
      id: 'exp-1',
      templateVersion: '1.0',
      format: 'xlsx',
      scenarioIds: ['sc-preset-c'],
      sheets: ['README', 'Targets', 'Levers', '_lists', '_meta'],
      file: {
        id: 'file-1',
        filename: 'zz_it_savings_C_20261120-0930.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        size: 48213,
        expiresAt: '2026-12-20T09:30:00.000Z',
      },
      checksum: 'sha256:51ab',
      createdBy: 'u-1',
      createdAt: at,
    },
  },
  fileDownload: {
    params: { tenant, id: 'file-1' },
    response: {
      bytes: workbookBytes,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename: 'zz_it_savings_C_20261120-0930.xlsx',
      size: workbookBytes.byteLength,
    },
  },
  importCreate: {
    params: { tenant },
    query: { filename: 'zz_it_savings_C_20261120-0930.xlsx' },
    body: workbookBytes,
    response: {
      ...importJob,
      status: null,
      progress: 0,
      report: null,
      ignored: { sheets: [], columns: [] },
    },
  },
  importGet: {
    params: { tenant, id: 'imp-1' },
    response: importJob,
  },
  importApply: {
    params: { tenant, id: 'imp-1' },
    body: {
      accept: 'all',
      decisions: [
        { sheet: 'Targets', key: 'g.target_net', member: '', scenario: null, take: 'excel' },
      ],
      clientRequestId: 'req-imp-1',
    },
    response: {
      importId: 'imp-1',
      changesetId: 'cs-10',
      editsCount: 2,
      scenarios: [
        {
          scenarioId: 'sc-custom-c',
          version: 4,
          editsCount: 3,
          forkedFrom: 'sc-preset-c',
          scenarioLabel: 'Pat · from Plan C',
          draft: true,
        },
      ],
      warnings: [],
    },
  },
  aiReconfigStart: {
    body: { prompt: 'Set up Fixture Air', tenant: null, dryRun: true },
    response: {
      ...reconfigJob,
      status: 'estimated',
      step: 'scope',
      progress: 0.1,
      sources: [],
      facts: [],
      drafts: [],
      calibration: null,
      openQuestions: [],
      usage: null,
      updatedAt: at,
    },
  },
  aiReconfigList: {
    response: {
      jobs: [reconfigJob],
      parity: [{ tenant: 'zz', passed: 1005, total: 1005, recordedAt: at }],
    },
  },
  aiReconfigGet: {
    params: { id: 'ai-1' },
    response: reconfigJob,
  },
  aiReconfigApply: {
    params: { id: 'ai-1' },
    body: { drafts: ['seed'] },
    response: {
      jobId: 'ai-1',
      tenantId: 't-zz',
      tenant: 'zz',
      applied: [{ kind: 'seed', changesetId: 'cs-11', editsCount: 1840 }],
    },
  },
  marketRefresh: {
    params: { tenant },
    body: {
      source: 'manual',
      asOf: '2026-11-20',
      values: [
        { var: 'corp.price_now', member: '', value: 14.2 },
        { var: 'corp.brent', member: 'fy27', value: 78.5 },
      ],
    },
    response: {
      snapshotId: 'ms-1',
      asOf: '2026-11-20',
      source: 'Manual entry by Pat Owner',
      values: [
        { var: 'corp.price_now', member: '', from: 13.9, to: 14.2 },
        { var: 'corp.brent', member: 'fy27', from: 80, to: 78.5 },
      ],
      changesetId: 'cs-12',
    },
  },
} satisfies JobRouteFixtures;

/**
 * One fixture per route of `apiRoutes` (CON-01 core + CON-03 job + SRC-03 sourcing and plan routes + NXT-02
 * onboarding, tenancy, builder and benchmark routes).
 */
export const apiRouteFixtures = {
  ...coreRouteFixtures,
  ...jobRouteFixtures,
  ...sourcingRouteFixtures,
  ...planRouteFixtures,
  ...onboardingRouteFixtures,
  ...tenancyRouteFixtures,
  ...authRouteFixtures,
  ...adminRouteFixtures,
  ...peopleRouteFixtures,
  ...telemetryRouteFixtures,
  ...builderRouteFixtures,
  ...benchmarkRouteFixtures,
  ...qualityRouteFixtures,
  ...interactionRouteFixtures,
  ...capacityRouteFixtures,
  ...askRouteFixtures,
  ...inventoryRouteFixtures,
  ...studiesRouteFixtures,
  ...journalRouteFixtures,
} satisfies ApiRouteFixtures;
