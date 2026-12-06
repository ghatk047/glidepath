import { WS_PROTOCOL_VERSION } from '@glidepath/api-contract';
import type { AppModule, PresenceEntry, ScenarioId, ServerMessage, TenantId, UserId } from '@glidepath/api-contract';
import type { Clock, Timer } from './clock';

/**
 * Presence (MUS-01): who is on a tenant, from the hub's live sessions. One entry per person (their most
 * recently active session); `editing` is true while any of their sessions reported pending edits or committed
 * within the editing window (`PRESENCE_EDITING_SEC`, a default in config). A person who edits on a screen of
 * the tenant defaults (the baseline) is flagged `editingTenantDefaults`, so others on that screen get the
 * "is editing the baseline" banner. Changes are broadcast to every session of the tenant, debounced
 * (`PRESENCE_DEBOUNCE_MS`). A session leaves with its socket, so the idle close of the hub removes it too.
 */

/**
 * Screens whose edits change the tenant defaults, shared by every scenario: structural rows (baseline lines, on
 * `baseline`; sourcing parameters, on `sourcing` and `plan`), the tenant's bundle import (`data`) and its
 * benchmark overrides (`benchmarks`). Scenario inputs (levers, VPs, market) are per scenario and not listed.
 */
export const TENANT_DEFAULT_MODULES: readonly AppModule[] = ['baseline', 'sourcing', 'plan', 'data', 'benchmarks'];

/** The parts of a session presence reads and writes. */
export interface PresenceSession {
  readonly userId: UserId;
  readonly tenant: { readonly tenantId: TenantId };
  readonly scenarioId: ScenarioId;
  readonly isClosed: boolean;
  readonly lastActivity: number;
  deliver(message: ServerMessage): void;
}

export interface PresenceOptions {
  readonly clock: Clock;
  /** How long a person counts as editing after their last edit signal. */
  readonly editingMs: number;
  /** Quiet time collected before a change is broadcast. */
  readonly debounceMs: number;
  /** Tenant-default screens; default {@link TENANT_DEFAULT_MODULES}. */
  readonly tenantDefaultModules?: readonly AppModule[];
}

interface Entry {
  readonly session: PresenceSession;
  readonly name: string;
  module: AppModule | null;
  /** Clock time until which the session counts as editing; 0: not editing. */
  editUntil: number;
}

export interface Presence {
  join(session: PresenceSession, name: string): void;
  leave(session: PresenceSession): void;
  /** The client told where it is and whether edits are pending. */
  report(session: PresenceSession, frame: { module: AppModule | null; editing?: boolean | undefined }): void;
  /** `userId` committed on `tenantId` (or the scenario of a session changed): counts as editing. */
  committed(tenantId: TenantId, userId: UserId): void;
  /** Something presence shows changed (e.g. a session moved to another scenario). */
  touch(tenantId: TenantId): void;
  /** The people on `tenantId` now. */
  people(tenantId: TenantId): PresenceEntry[];
  /** Stops the timers. */
  close(): void;
}

export function createPresence(options: PresenceOptions): Presence {
  const { clock, editingMs, debounceMs } = options;
  const defaults = options.tenantDefaultModules ?? TENANT_DEFAULT_MODULES;
  const entries = new Map<PresenceSession, Entry>();
  const timers = new Map<TenantId, Timer>();
  const expiries = new Map<TenantId, Timer>();

  const live = (tenantId: TenantId) =>
    [...entries.values()].filter((e) => !e.session.isClosed && e.session.tenant.tenantId === tenantId);

  function people(tenantId: TenantId): PresenceEntry[] {
    const now = clock.now();
    const byUser = new Map<UserId, Entry[]>();
    for (const e of live(tenantId)) byUser.set(e.session.userId, [...(byUser.get(e.session.userId) ?? []), e]);
    const out: PresenceEntry[] = [];
    for (const [userId, mine] of byUser) {
      const latest = mine.reduce((a, b) => (b.session.lastActivity >= a.session.lastActivity ? b : a));
      const editor = mine.find((e) => e.editUntil > now);
      const at = editor ?? latest;
      out.push({
        userId,
        name: latest.name,
        module: at.module,
        scenarioId: at.session.scenarioId,
        editing: editor !== undefined,
        editingTenantDefaults: editor !== undefined && editor.module !== null && defaults.includes(editor.module),
      });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId));
  }

  function broadcast(tenantId: TenantId): void {
    const list = people(tenantId);
    const message: ServerMessage = { v: WS_PROTOCOL_VERSION, type: 'presence', people: list };
    for (const e of live(tenantId)) e.session.deliver(message);
    // Someone stops editing when their window ends: tell the others then.
    expiries.get(tenantId)?.cancel();
    expiries.delete(tenantId);
    const now = clock.now();
    const next = Math.min(...live(tenantId).map((e) => e.editUntil).filter((t) => t > now));
    if (Number.isFinite(next)) expiries.set(tenantId, clock.after(next - now, () => schedule(tenantId)));
  }

  function schedule(tenantId: TenantId): void {
    if (timers.has(tenantId)) return;
    timers.set(
      tenantId,
      clock.after(debounceMs, () => {
        timers.delete(tenantId);
        broadcast(tenantId);
      }),
    );
  }

  return {
    join(session, name) {
      entries.set(session, { session, name, module: null, editUntil: 0 });
      schedule(session.tenant.tenantId);
    },
    leave(session) {
      if (entries.delete(session)) schedule(session.tenant.tenantId);
    },
    report(session, frame) {
      const e = entries.get(session);
      if (!e) return;
      e.module = frame.module;
      if (frame.editing !== undefined) e.editUntil = frame.editing ? clock.now() + editingMs : 0;
      schedule(session.tenant.tenantId);
    },
    committed(tenantId, userId) {
      const until = clock.now() + editingMs;
      for (const e of live(tenantId)) if (e.session.userId === userId) e.editUntil = until;
      schedule(tenantId);
    },
    touch: schedule,
    people,
    close() {
      for (const t of [...timers.values(), ...expiries.values()]) t.cancel();
      timers.clear();
      expiries.clear();
      entries.clear();
    },
  };
}
