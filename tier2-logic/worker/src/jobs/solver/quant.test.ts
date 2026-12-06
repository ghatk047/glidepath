import type { SolverRunRecord } from '@glidepath/data-access';
import type { SolverTrace } from '@glidepath/solvers';
import { describe, expect, it } from 'vitest';
import { HandlerRegistry, defaultRegistry } from '../../runtime';
import { FakeClock } from '../../runtime/testing/fake-clock';
import { defaultSolverDeps } from './deps';
import { engineCellKey, specOf, toEngineParams } from './load';
import { registerQuantHandlers, registerSolverHandlers, quantQueues } from './register';
import { TRACE_KEEP, TraceWriter } from './trace';
import type { TraceSnapshot } from './trace';

/** QNT-04 in the worker: the quant queues, stored specs in the engine's cell form, the trace writer. */

const deps = () => defaultSolverDeps({ specDir: '/nonexistent' });

describe('QNT-04 quant queues', () => {
  it('solver.cvar_frontier and solver.sobol are registered beside the JOB-03 set, and on the default registry', () => {
    const reg = new HandlerRegistry();
    registerQuantHandlers(reg, deps);
    expect(reg.queues()).toEqual(['solver.confidence', 'solver.cvar_frontier', 'solver.device_lifecycle', 'solver.leaseback', 'solver.licence_mix', 'solver.location_plan', 'solver.network_design', 'solver.robust_plan', 'solver.sobol', 'solver.why_not']);
    expect(quantQueues().sort()).toEqual(reg.queues());
    // The JOB-03 registration is unchanged by them.
    const core = new HandlerRegistry();
    registerSolverHandlers(core, deps);
    expect(core.queues()).not.toContain('solver.sobol');
    expect(defaultRegistry.queues()).toEqual(expect.arrayContaining(['solver.cvar_frontier', 'solver.sobol', 'solver.robust_plan', 'solver.confidence', 'solver.why_not', 'solver.device_lifecycle', 'solver.licence_mix', 'solver.network_design', 'solver.leaseback', 'solver.location_plan', 'solver.monte_carlo']));
  });
});

describe('QNT-04 stored specs as the solvers take them', () => {
  it('cell-valued parameters in the wire form (`res.net[]`) become engine cells; the rest is passed as stored', () => {
    expect(engineCellKey('res.net[]')).toBe('res.net');
    expect(engineCellKey('vp.net[vp_x]')).toBe('vp.net[vp_x]');
    expect(engineCellKey('res.net')).toBe('res.net');
    expect(toEngineParams('cvar_frontier', { output: 'res.net[]', points: 3, levers: ['L01'] })).toEqual({ output: 'res.net', points: 3, levers: ['L01'] });
    expect(toEngineParams('sobol', { output: 'res.gap[]', inputs: ['lev.realize[L01]', 'lev.L01.cut[]'], top: 2 })).toEqual({
      output: 'res.gap',
      inputs: ['lev.realize[L01]', 'lev.L01.cut'],
      top: 2,
    });
    // CNF-01
    expect(toEngineParams('robust_plan', { output: 'res.net[]', bar: 90 })).toEqual({ output: 'res.net', bar: 90 });
    // WHY-01: the original plan's contract changes become engine cells; forced wire cells are left to the solver.
    expect(
      toEngineParams('why_not', {
        base: { problem: 'min_risk_mix', params: {} },
        forced: [{ kind: 'cell', cell: 'lev.L03.pct[]', value: 0.5 }],
        original: { status: 'feasible', metrics: { 'res.net[]': 1, 'risk_exposure': 2 }, changes: [{ target: 'variable', key: 'lev.L03.pct', member: '', value: 0.4 }, { target: 'variable', key: 'lev.start', member: 'L03', value: 2 }] },
      }),
    ).toEqual({
      base: { problem: 'min_risk_mix', params: {} },
      forced: [{ kind: 'cell', cell: 'lev.L03.pct[]', value: 0.5 }],
      original: { status: 'feasible', metrics: { 'res.net': 1, risk_exposure: 2 }, changes: [{ target: 'variable', cell: 'lev.L03.pct', value: 0.4 }, { target: 'variable', cell: 'lev.start[L03]', value: 2 }] },
    });
    expect(toEngineParams('confidence', { output: 'res.net[]', priors: { slippage: { max: 4 } } })).toEqual({ output: 'res.net', priors: { slippage: { max: 4 } } });
    expect(toEngineParams('monte_carlo', { outputs: ['res.net[]', 'val.px[fy27it]'] })).toEqual({ outputs: ['res.net', 'val.px[fy27it]'] });
    expect(toEngineParams('goal_seek', { var: 'lev.L01.cut[]', output: 'res.net[]', target: 1 })).toEqual({ var: 'lev.L01.cut', output: 'res.net', target: 1 });
    // Idempotent; problems without cells (and unknown ones) unchanged.
    const once = toEngineParams('sobol', { output: 'res.net[]', inputs: ['x[]'] });
    expect(toEngineParams('sobol', once)).toEqual(once);
    const wave = { window: { from: 1, to: 9 }, levers: ['L03'] };
    expect(toEngineParams('wave_plan', wave)).toBe(wave);
  });

  it('specOf reads {problem, params} from the run and converts its cells', () => {
    const run = { id: 'r', spec: { problem: 'sobol', params: { output: 'res.net[]' }, cache: { paramsHash: 'p', inputHash: 'h' } } } as unknown as SolverRunRecord;
    expect(specOf(run)).toEqual({ problem: 'sobol', params: { output: 'res.net' } });
    expect(specOf({ id: 'r', spec: { problem: 'sobol' } } as unknown as SolverRunRecord)).toEqual({ problem: 'sobol', params: {} });
  });
});

const event = (iter: number): SolverTrace => ({ iter, objective: iter, bestSoFar: iter, constraints: [], samples: iter * 10, note: `event ${iter}` });
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('QNT-04 TraceWriter: the live trace snapshot', () => {
  it('writes the first event at once, then at most every 250 ms with the newest snapshot; never two writes at once', async () => {
    const clock = new FakeClock();
    const writes: TraceSnapshot[] = [];
    let release: (() => void) | undefined;
    const w = new TraceWriter(
      (s) => {
        writes.push(s);
        return new Promise<void>((r) => (release = r));
      },
      () => undefined,
      clock,
    );
    expect(w.snapshot()).toBeNull();
    w.push(event(1));
    expect(writes.map((s) => s.seq)).toEqual([1]);
    w.push(event(2));
    w.push(event(3));
    clock.advance(300);
    expect(writes).toHaveLength(1); // the first write is still in flight
    release!();
    await flush();
    await flush();
    expect(writes.map((s) => s.seq)).toEqual([1, 3]);
    expect(writes[1]!.events.map((e) => e.iter)).toEqual([1, 2, 3]);
    release!();
    await flush();
    // Nothing new: no write.
    clock.advance(1000);
    await flush();
    expect(writes).toHaveLength(2);
  });

  it('keeps the newest TRACE_KEEP events with the running count; close waits for the write in flight and stops writing', async () => {
    const clock = new FakeClock();
    const writes: TraceSnapshot[] = [];
    let release: (() => void) | undefined;
    const w = new TraceWriter(
      (s) => {
        writes.push(s);
        return new Promise<void>((r) => (release = r));
      },
      () => undefined,
      clock,
    );
    for (let i = 1; i <= TRACE_KEEP + 10; i++) w.push(event(i));
    const snap = w.snapshot()!;
    expect(snap.seq).toBe(TRACE_KEEP + 10);
    expect(snap.events).toHaveLength(TRACE_KEEP);
    expect(snap.events[0]!.iter).toBe(11);
    let closed = false;
    const closing = w.close().then(() => (closed = true));
    await flush();
    expect(closed).toBe(false); // waits for the write in flight
    release!();
    await closing;
    w.push(event(999));
    clock.advance(1000);
    await flush();
    expect(writes).toHaveLength(1);
  });

  it('a failed write is reported and dropped, never thrown', async () => {
    const errors: unknown[] = [];
    const w = new TraceWriter(() => Promise.reject(new Error('db down')), (e) => errors.push(e), new FakeClock());
    w.push(event(1));
    await flush();
    await w.close();
    expect(errors).toHaveLength(1);
    expect(w.snapshot()!.seq).toBe(1);
  });
});
