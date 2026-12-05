/**
 * QNT-01 acceptance:
 * 1. trace events {iter, objective, bestSoFar, constraints[], samples, note} emitted at a bounded rate by
 *    min-risk, blend and Monte Carlo (the throttle: by iteration count, a cap, the final event always);
 * 2. results unchanged: on the G5 runs (min-risk mix from C with the reference bounds, blend C → D for
 *    res.gap = 0, Monte Carlo from C) the result with a trace sink equals the result without one, bit for bit
 *    (only the wall time differs), so the G5 acceptance numbers are identical.
 */
import { REFERENCE_DECISION_BOUNDS } from '@glidepath/spec';
import { beforeAll, describe, expect, it } from 'vitest';
import { presetValues, seedModel } from '../test/helpers';
import { withDecisionBounds } from './decision-sets';
import { SolverError } from './errors';
import type { SolverModel } from './model';
import { runSolver, type RunOptions } from './run';
import { TRACE_LIMIT, TraceThrottle, cleanTrace, type SolverTrace } from './trace';
import type { ProblemId, SolverResult, SolverSpec } from './types';

const noYield = () => Promise.resolve();

const event = (iter: number, extra: Partial<SolverTrace> = {}): SolverTrace => ({
  iter,
  objective: iter,
  bestSoFar: iter,
  constraints: [],
  ...extra,
});

describe('QNT-01 TraceThrottle: bounded by iteration count, final event always, lazy', () => {
  it('passes the 1st, (1 + every)th … report until the limit, then only the final event', () => {
    const got: number[] = [];
    const t = new TraceThrottle((e) => got.push(e.iter), 3, 4);
    for (let i = 0; i < 30; i++) t.report(() => event(i));
    t.report(() => event(99), true);
    t.report(() => event(100), true);
    expect(got).toEqual([0, 3, 6, 9, 99]);
    expect(t.emitted).toBe(5);
    expect(t.active).toBe(true);
  });

  it('builds an event only when it passes; without a sink nothing is built', () => {
    let built = 0;
    const build = () => {
      built += 1;
      return event(built);
    };
    const t = new TraceThrottle(() => undefined, 2, 1);
    for (let i = 0; i < 10; i++) t.report(build);
    expect(built).toBe(1);
    const off = new TraceThrottle(undefined);
    off.report(build, true);
    expect(built).toBe(1);
    expect(off.active).toBe(false);
    expect(off.emitted).toBe(0);
  });

  it('defaults: every report passes up to TRACE_LIMIT', () => {
    let n = 0;
    const t = new TraceThrottle(() => (n += 1));
    for (let i = 0; i < TRACE_LIMIT + 10; i++) t.report(() => event(i));
    expect(n).toBe(TRACE_LIMIT);
  });

  it('rejects a bad stride or limit with BAD_PARAMS (and so does runSolver)', async () => {
    expect(() => new TraceThrottle(undefined, 0)).toThrow(SolverError);
    expect(() => new TraceThrottle(undefined, 1.5)).toThrow(/traceEvery/);
    expect(() => new TraceThrottle(undefined, 1, -1)).toThrow(/traceLimit/);
    const model = await seedModel();
    await expect(runSolver(model, { problem: 'monte_carlo', params: { iterations: 10 } }, { traceEvery: 0 })).rejects.toMatchObject({ code: 'BAD_PARAMS' });
  });

  it('cleans events to the contract schema: drops non-finite objectives, bad constraints and samples; one-line notes', () => {
    expect(cleanTrace(event(1, { objective: Number.NaN }))).toBeNull();
    expect(cleanTrace(event(1, { bestSoFar: Infinity }))).toBeNull();
    expect(cleanTrace({ ...event(0), iter: -1 })).toBeNull();
    expect(cleanTrace({ ...event(0), iter: 1.5 })).toBeNull();
    expect(
      cleanTrace(
        event(2, {
          constraints: [
            { name: ' cvar ', value: 3, limit: 4 },
            { name: 'nan', value: Number.NaN, limit: null },
            { name: 'inf', value: 1, limit: Infinity },
            { name: '  ', value: 1, limit: null },
            { name: 'var', value: 2, limit: null },
          ],
          samples: 1.5,
          note: '  two\nlines \t here ',
        }),
      ),
    ).toEqual({
      iter: 2,
      objective: 2,
      bestSoFar: 2,
      constraints: [
        { name: 'cvar', value: 3, limit: 4 },
        { name: 'var', value: 2, limit: null },
      ],
      note: 'two lines here',
    });
    expect(cleanTrace(event(3, { samples: 7, note: ' \n ' }))).toEqual({ ...event(3), samples: 7 });
    // A dropped event does not count against the limit.
    const got: number[] = [];
    const t = new TraceThrottle((e) => got.push(e.iter), 1, 1);
    t.report(() => event(0, { objective: Number.NaN }));
    t.report(() => event(1));
    expect(got).toEqual([1]);
  });
});

/** Runs `spec` with and without a trace sink; returns both results and the events. */
async function traced<P extends ProblemId>(model: SolverModel, spec: Extract<SolverSpec, { problem: P }>, options: RunOptions = {}) {
  const events: SolverTrace[] = [];
  const quiet = await runSolver(model, spec, { yield: noYield, ...options });
  const loud = await runSolver(model, spec, { yield: noYield, ...options, onTrace: (e) => events.push(e) });
  return { quiet, loud, events };
}

const sameResult = <P extends ProblemId>(a: SolverResult<P>, b: SolverResult<P>) => {
  expect({ ...b, diagnostics: { ...b.diagnostics, ms: 0 } }).toEqual({ ...a, diagnostics: { ...a.diagnostics, ms: 0 } });
};

/** Every event is schema-clean: integer iter, finite numbers, one-line note. */
function wellFormed(events: readonly SolverTrace[]): void {
  for (const e of events) {
    expect(cleanTrace(e)).toEqual(e);
    expect(Number.isSafeInteger(e.iter) && e.iter >= 0).toBe(true);
  }
}

describe('QNT-01 min-risk, blend and Monte Carlo stream traces; G5 results are unchanged', () => {
  let c: SolverModel;
  beforeAll(async () => {
    c = await seedModel('C');
  });

  it('min_risk_mix (G5: from C, reference bounds): one event per greedy step and a final one; result bit-identical', async () => {
    const model = withDecisionBounds(c, REFERENCE_DECISION_BOUNDS);
    const { quiet, loud, events } = await traced(model, { problem: 'min_risk_mix', params: {} });
    sameResult(quiet, loud);
    wellFormed(events);
    const steps = quiet.metrics.steps!;
    expect(events).toHaveLength(Math.min(steps, TRACE_LIMIT) + 1);
    expect(events.map((e) => e.iter).slice(0, 3)).toEqual([1, 2, 3]);
    const last = events[events.length - 1]!;
    expect(last.note).toBe('done step ' + steps);
    expect(last.objective).toBeCloseTo(quiet.metrics.risk_exposure!, 6);
    expect(last.bestSoFar).toBe(last.objective);
    // The total bar's shortfall (res.bar − res.net) is held to ≤ 0, met at the end.
    expect(last.constraints.find((k) => k.name === 'total')).toMatchObject({ limit: 0 });
    expect(last.constraints.find((k) => k.name === 'total')!.value).toBeLessThanOrEqual(1e-6);
    // Before the bar is met, the incumbent is the current point and the note says so.
    expect(events[0]!.note).toMatch(/^greedy step 1, infeasible$/);
    // Each step prices a batch; the final event reports the end point (no new evaluations).
    for (let i = 1; i < events.length - 1; i++) expect(events[i]!.samples!).toBeGreaterThan(events[i - 1]!.samples!);
    expect(last.samples).toBe(quiet.metrics.evaluations);
  }, 60_000);

  it('min_risk_mix production: the refinement steps are traced too; bestSoFar falls with the objective', async () => {
    const model = withDecisionBounds(c, REFERENCE_DECISION_BOUNDS);
    const { quiet, loud, events } = await traced(model, { problem: 'min_risk_mix', params: { method: 'production' } }, { traceLimit: 1000 });
    sameResult(quiet, loud);
    const refine = events.filter((e) => e.note?.startsWith('refine'));
    for (const e of refine) expect(e.bestSoFar).toBe(e.objective);
  }, 60_000);

  it('a stride and a cap bound the stream: traceEvery 5, traceLimit 3 → 3 events and the final one', async () => {
    const model = withDecisionBounds(c, REFERENCE_DECISION_BOUNDS);
    const { quiet, loud, events } = await traced(model, { problem: 'min_risk_mix', params: {} }, { traceEvery: 5, traceLimit: 3 });
    sameResult(quiet, loud);
    expect(events.map((e) => e.iter).slice(0, 3)).toEqual([1, 6, 11]);
    expect(events).toHaveLength(4);
  }, 60_000);

  it('scenario_blend (G5: C → D for res.gap = 0): one event per batch, residual and λ; result bit-identical', async () => {
    const model: SolverModel = { ...c, scenarios: new Map([['C', await presetValues('C')], ['D', await presetValues('D')]]) };
    const { quiet, loud, events } = await traced(model, { problem: 'scenario_blend', params: { from: 'C', to: 'D' } });
    sameResult(quiet, loud);
    wellFormed(events);
    expect(events[0]!.note).toBe('scan of 11 points');
    expect(events[0]!.samples).toBe(11);
    for (let i = 1; i < events.length; i++) expect(events[i]!.bestSoFar).toBeLessThanOrEqual(events[i - 1]!.bestSoFar);
    const last = events[events.length - 1]!;
    expect(last.note).toBe('solved');
    expect(last.constraints).toEqual([{ name: 'lambda', value: quiet.metrics.lambda, limit: null }]);
    expect(last.objective).toBeCloseTo(0, 6);
  }, 60_000);

  it('scenario_blend not reachable: the final event says why', async () => {
    const model: SolverModel = { ...c, scenarios: new Map([['C', await presetValues('C')], ['D', await presetValues('D')]]) };
    const { quiet, loud, events } = await traced(model, { problem: 'scenario_blend', params: { from: 'C', to: 'D', target: 1e6 } });
    sameResult(quiet, loud);
    expect(events[events.length - 1]!.note).toBe('not reachable (out_of_range)');
  }, 60_000);

  it('monte_carlo (G5 seed 1, 2,000 draws from C): one event per batch, P50 so far, probabilities; result bit-identical', async () => {
    const { quiet, loud, events } = await traced(c, { problem: 'monte_carlo', params: { seed: 1 } });
    sameResult(quiet, loud);
    wellFormed(events);
    expect(events.map((e) => e.samples)).toEqual([500, 1000, 1500, 2000]);
    expect(events.map((e) => e.iter)).toEqual([1, 2, 3, 4]);
    const last = events[3]!;
    expect(last.objective).toBe(quiet.metrics['res.net.p50']);
    expect(last.constraints.find((k) => k.name === 'p_clear_bar')).toEqual({ name: 'p_clear_bar', value: quiet.metrics.p_clear_bar, limit: null });
    expect(last.constraints.find((k) => k.name === 'res.net.p10')!.value).toBe(quiet.metrics['res.net.p10']);
    expect(last.note).toBe('2000/2000 draws');
  }, 60_000);

  it('monte_carlo with no outputs: the trace has no objective to show and stays empty; the result is unchanged', async () => {
    const { quiet, loud, events } = await traced(c, { problem: 'monte_carlo', params: { seed: 1, iterations: 50, outputs: [] } });
    sameResult(quiet, loud);
    expect(events).toEqual([]);
  });

  it('vp_feasible shares the mix search and its trace', async () => {
    const model = withDecisionBounds(c, REFERENCE_DECISION_BOUNDS);
    const { quiet, loud, events } = await traced(model, { problem: 'vp_feasible', params: {} });
    sameResult(quiet, loud);
    expect(events.length).toBeGreaterThan(0);
    expect(events.some((e) => e.constraints.some((k) => k.name.startsWith('per_vp[')))).toBe(true);
  }, 120_000);
});
