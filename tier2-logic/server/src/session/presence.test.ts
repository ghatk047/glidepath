import { TenantId, UserId, WS_PROTOCOL_VERSION } from '@glidepath/api-contract';
import type { ScenarioId, ServerMessage } from '@glidepath/api-contract';
import { describe, expect, it } from 'vitest';
import { createPresence } from './presence';
import type { PresenceSession } from './presence';
import { FakeClock } from './testing/fake-clock';

const T1 = TenantId.parse('00000000-0000-4000-8000-0000000000a1');
const T2 = TenantId.parse('00000000-0000-4000-8000-0000000000a2');
const tom = UserId.parse('00000000-0000-4000-8000-000000000001');
const joe = UserId.parse('00000000-0000-4000-8000-000000000002');

class FakeSession implements PresenceSession {
  isClosed = false;
  lastActivity = 0;
  readonly got: ServerMessage[] = [];
  constructor(
    readonly userId: UserId,
    readonly tenant: { tenantId: TenantId },
    public scenarioId: ScenarioId = 'sc-a' as ScenarioId,
  ) {}
  deliver(m: ServerMessage) {
    this.got.push(m);
  }
  get last() {
    const m = this.got.at(-1);
    return m?.type === 'presence' ? m.people : undefined;
  }
}

const setup = () => {
  const clock = new FakeClock();
  const presence = createPresence({ clock, editingMs: 60_000, debounceMs: 200 });
  return { clock, presence };
};

describe('presence aggregation (MUS-01)', () => {
  it('join and leave are broadcast to the tenant, debounced into one message', () => {
    const { clock, presence } = setup();
    const a = new FakeSession(tom, { tenantId: T1 });
    const b = new FakeSession(joe, { tenantId: T1 });
    const other = new FakeSession(joe, { tenantId: T2 });
    presence.join(a, 'Tom');
    presence.join(b, 'Joe');
    presence.join(other, 'Joe');
    clock.advance(100);
    expect(a.got).toHaveLength(0);
    clock.advance(100);
    expect(a.got).toHaveLength(1);
    expect(a.last?.map((p) => p.name)).toEqual(['Joe', 'Tom']);
    expect(a.got[0]).toMatchObject({ v: WS_PROTOCOL_VERSION, type: 'presence' });
    expect(other.last?.map((p) => p.name)).toEqual(['Joe']); // another tenant sees only its own
    b.isClosed = true;
    presence.leave(b);
    clock.advance(200);
    expect(a.last?.map((p) => p.name)).toEqual(['Tom']);
  });

  it('shows the screen they are on and the scenario their session is on', () => {
    const { clock, presence } = setup();
    const a = new FakeSession(tom, { tenantId: T1 });
    presence.join(a, 'Tom');
    presence.report(a, { module: 'levers' });
    a.scenarioId = 'sc-b' as ScenarioId;
    clock.advance(200);
    expect(a.last).toEqual([
      { userId: tom, name: 'Tom', module: 'levers', scenarioId: 'sc-b', editing: false, editingTenantDefaults: false },
    ]);
  });

  it('editing lasts the window after an edit signal, then goes back to not editing with a broadcast', () => {
    const { clock, presence } = setup();
    const a = new FakeSession(tom, { tenantId: T1 });
    const b = new FakeSession(joe, { tenantId: T1 });
    presence.join(a, 'Tom');
    presence.join(b, 'Joe');
    presence.report(b, { module: 'levers', editing: true });
    clock.advance(200);
    expect(a.last?.find((p) => p.userId === joe)?.editing).toBe(true);
    clock.advance(60_000);
    expect(a.last?.find((p) => p.userId === joe)?.editing).toBe(false);
  });

  it('a commit counts as editing without any frame; a client that stops editing clears it', () => {
    const { clock, presence } = setup();
    const a = new FakeSession(tom, { tenantId: T1 });
    presence.join(a, 'Tom');
    presence.committed(T1, tom);
    expect(presence.people(T1)[0]?.editing).toBe(true);
    presence.report(a, { module: null, editing: false });
    clock.advance(200);
    expect(a.last?.[0]?.editing).toBe(false);
  });

  it('editing on the baseline is flagged as editing the tenant defaults', () => {
    const { presence } = setup();
    const a = new FakeSession(tom, { tenantId: T1 });
    presence.join(a, 'Tom');
    presence.report(a, { module: 'baseline', editing: true });
    expect(presence.people(T1)[0]).toMatchObject({ editing: true, editingTenantDefaults: true });
    presence.report(a, { module: 'levers', editing: true });
    expect(presence.people(T1)[0]).toMatchObject({ editing: true, editingTenantDefaults: false });
  });

  it('every screen that writes tenant defaults flags it, and scenario screens do not', () => {
    const { presence } = setup();
    const a = new FakeSession(tom, { tenantId: T1 });
    presence.join(a, 'Tom');
    for (const module of ['baseline', 'sourcing', 'plan', 'data', 'benchmarks'] as const) {
      presence.report(a, { module, editing: true });
      expect(presence.people(T1)[0], module).toMatchObject({ editingTenantDefaults: true });
    }
    for (const module of ['cockpit', 'wizard', 'levers', 'vps', 'path', 'market', 'excel', 'builder', 'quant', 'journal'] as const) {
      presence.report(a, { module, editing: true });
      expect(presence.people(T1)[0], module).toMatchObject({ editingTenantDefaults: false });
    }
  });

  it('two sessions of one person are one entry; a closed session (idle close) drops out', () => {
    const { clock, presence } = setup();
    const a1 = new FakeSession(tom, { tenantId: T1 });
    const a2 = new FakeSession(tom, { tenantId: T1 });
    a2.lastActivity = 10;
    presence.join(a1, 'Tom');
    presence.join(a2, 'Tom');
    presence.report(a1, { module: 'cockpit' });
    presence.report(a2, { module: 'plan' });
    expect(presence.people(T1)).toHaveLength(1);
    expect(presence.people(T1)[0]?.module).toBe('plan'); // the latest active session
    a2.isClosed = true;
    presence.leave(a2);
    clock.advance(200);
    expect(presence.people(T1)[0]?.module).toBe('cockpit');
    a1.isClosed = true;
    presence.leave(a1);
    expect(presence.people(T1)).toEqual([]);
  });
});
