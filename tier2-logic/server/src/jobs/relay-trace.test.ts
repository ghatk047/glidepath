import { ServerMessage } from '@glidepath/api-contract';
import type { ScenarioId, TenantId, UserId } from '@glidepath/api-contract';
import type { SolverRunRecord } from '@glidepath/data-access';
import type { JsonValue } from '@glidepath/domain';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../session/testing/fake-clock';
import { cachedResult } from './cache';
import { createJobRelay, DEFAULT_JOB_RELAY_POLL_MS, jobMessage, RELAY_TRACE_MAX, traceSince, traceSnapshot } from './relay';
import type { JobTarget } from './relay';

/** QNT-04: the solver trace on WS `job` messages (fake clock, no database). */

const T1 = 't1' as TenantId;
const U = 'u' as UserId;

class Target implements JobTarget {
  readonly got: ServerMessage[] = [];
  isClosed = false;
  readonly tenant = { tenantId: T1 };
  readonly userId = U;
  constructor(public scenarioId: ScenarioId) {}
  deliver(m: ServerMessage) {
    this.got.push(m);
  }
}

const event = (iter: number) => ({ iter, objective: iter / 10, bestSoFar: iter / 10, constraints: [{ name: 'cvar', value: 1, limit: 2 }], samples: iter * 100, note: `outer ${iter}` });
const events = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => event(from + i));

const run = (id: string, p: Partial<SolverRunRecord> = {}): SolverRunRecord => ({
  id,
  kind: 'optimize',
  scenario_id: 's1',
  spec: {},
  status: 'running',
  result: {},
  result_scenario_id: null,
  created_at: '2026-01-01T00:00:00Z',
  progress: 0,
  progress_note: null,
  cancel_requested: false,
  updated_at: '2026-01-01T00:00:00Z',
  ...p,
});
const traced = (seq: number, list: unknown[]): JsonValue => ({ trace: { seq, events: list } }) as JsonValue;
const traceOf = (m: ServerMessage) => (m.type === 'job' ? (m.trace ?? []).map((e) => e.iter) : []);

describe('QNT-04 trace on the job messages', () => {
  it('each session gets the events it has not had, oldest first; a message without new events has no trace', async () => {
    const clock = new FakeClock();
    const t = new Target('s1' as ScenarioId);
    let table: SolverRunRecord[] = [];
    const relay = createJobRelay({ targets: () => [t], source: async () => table, clock });
    const tick = async () => {
      relay.start();
      clock.advance(DEFAULT_JOB_RELAY_POLL_MS);
      await relay.stop();
    };
    await tick(); // baseline, nothing there

    table = [run('r1', { progress: 0.2, result: traced(3, events(1, 3)) })];
    await tick();
    table = [run('r1', { progress: 0.4, result: traced(5, events(1, 5)) })];
    await tick();
    table = [run('r1', { progress: 0.5, result: traced(5, events(1, 5)) })]; // progress only
    await tick();
    // Done: the final result keeps the last snapshot; its unseen event comes with the done message.
    table = [run('r1', { status: 'done', progress: 1, result: { problem: 'cvar_frontier', ...(traced(6, events(1, 6)) as object) } as JsonValue })];
    await tick();

    expect(t.got.map((m) => (m.type === 'job' ? m.status : m.type))).toEqual(['running', 'running', 'running', 'done']);
    expect(t.got.map(traceOf)).toEqual([[1, 2, 3], [4, 5], [], [6]]);
    expect(t.got[2]).not.toHaveProperty('trace');
    for (const m of t.got) ServerMessage.parse(m);
  });

  it('a session that first looks at a live run gets its newest events, at most RELAY_TRACE_MAX; a finished run is not replayed', async () => {
    const clock = new FakeClock();
    const t = new Target('s1' as ScenarioId);
    const table = [run('live', { result: traced(100, events(37, 100)) }), run('old', { status: 'done', result: traced(4, events(1, 4)) })];
    const relay = createJobRelay({ targets: () => [t], source: async () => table, clock });
    relay.start();
    clock.advance(DEFAULT_JOB_RELAY_POLL_MS);
    await relay.stop();
    expect(t.got).toHaveLength(1);
    expect(traceOf(t.got[0]!)).toEqual(events(100 - RELAY_TRACE_MAX + 1, 100).map((e) => e.iter));
  });

  it('snapshots are read defensively and events checked against the contract', () => {
    expect(traceSnapshot(run('x'))).toBeNull();
    expect(traceSnapshot(run('x', { result: { trace: { seq: 'a', events: [] } } as JsonValue }))).toBeNull();
    expect(traceSnapshot(run('x', { result: { trace: [] } as JsonValue }))).toBeNull();
    expect(traceSnapshot(run('x', { result: null as unknown as JsonValue }))).toBeNull();
    // More events than the count: only the last `seq` count.
    expect(traceSnapshot(run('x', { result: traced(2, events(1, 5)) }))!.events).toHaveLength(2);
    const snap = { seq: 4, events: [event(1), { iter: -1, objective: 0 }, event(3), event(4)] };
    expect(traceSince(snap, 0).map((e) => e.iter)).toEqual([1, 3, 4]);
    expect(traceSince(snap, 3).map((e) => e.iter)).toEqual([4]);
    expect(traceSince(snap, 4)).toEqual([]);
    expect(traceSince(snap, 0, 2).map((e) => e.iter)).toEqual([3, 4]);
    expect(jobMessage(run('x'), [])).not.toHaveProperty('trace');
  });

  it('a cache hit stores the result without the trace of the run that computed it', () => {
    expect(cachedResult({ problem: 'sobol', trace: { seq: 1, events: [] } } as JsonValue)).toEqual({ problem: 'sobol' });
    const plain = { problem: 'sobol' } as JsonValue;
    expect(cachedResult(plain)).toBe(plain);
    expect(cachedResult(null)).toBeNull();
  });
});
