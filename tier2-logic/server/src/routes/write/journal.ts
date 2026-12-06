import {
  JournalCompare,
  JournalCompareQuery,
  JournalInsights,
  JournalQuery,
  JournalResponse,
  JournalRun,
  JournalRunParams,
  RestoreRunResponse,
  SaveRunRequest,
  ScenarioParams,
  TenantParams,
} from '@glidepath/api-contract';
import {
  createJournalPort,
  getScenario,
  getScenarioRuns,
  listRunsForDrift,
  listScenarioRuns,
  loadResolvedInputs,
  loadVariableChanges,
} from '@glidepath/data-access';
import type { ScenarioRunRecord, TenantTx } from '@glidepath/data-access';
import {
  DEFAULT_BURST_GAP_MS,
  DEFAULT_HEADLINE_NODES,
  applyChangeset,
  challengedAssumptions,
  createScenario,
  diffHeadline,
  diffInputs,
  inputKey,
  inputsSnapshot,
  leverGroups,
  orderHeadline,
  overridesSnapshot,
  planDrift,
  recordRun,
  restoreChanges,
  restoreOverrideChanges,
  restoredLabel,
  unusedLevers,
} from '@glidepath/domain';
import type { ChangeFact, JournalKind, Outputs, RecordRunOptions } from '@glidepath/domain';
import type { ModelBundle } from '@glidepath/spec';
import type { Context, Hono } from 'hono';
import { ApiError } from '../../app/problem';
import type { AppEnv } from '../../app/tenant';
import { checked } from '../read/mappers';
import { guarded } from './errors';
import { afterCommit, noSessionHub } from './hub';
import type { SessionHub } from './hub';
import { authorOf, loadScenario, writeContext } from './support';
import type { WriteContext } from './support';

/** MUS-03 settings: the edit-burst gap and the headline output nodes (env: JOURNAL_BURST_GAP_MIN, JOURNAL_HEADLINE_NODES). */
export interface JournalOptions {
  readonly burstGapMs?: number;
  readonly headlineNodes?: readonly string[];
}

const noRun = (): ApiError => ApiError.notFound('No such run in this tenant. Check the run id.');

const labelsOf = (bundle: ModelBundle): ((variable: string) => string) => {
  const by = new Map(bundle.variables.map((v) => [v.id, v.label]));
  return (id) => by.get(id) ?? id;
};

/** A node's label for a cell key (`res.net[]`, `vp.net[vp_a]`): the node's label, then the member when there is one. */
const cellLabeller = (bundle: ModelBundle): ((cell: string) => string) => {
  const by = new Map(bundle.nodes.map((n) => [n.id, n.label]));
  return (cell) => {
    const at = cell.indexOf('[');
    const node = at < 0 ? cell : cell.slice(0, at);
    const member = at < 0 ? '' : cell.slice(at + 1, -1);
    const label = by.get(node) ?? node;
    return member === '' ? label : `${label} · ${member}`;
  };
};

const deltaOf = (r: ScenarioRunRecord): Record<string, number> | null => {
  const d = r.changed_summary['delta'];
  return d !== null && typeof d === 'object' ? (d as Record<string, number>) : null;
};

/** A stored run in the contract's shape. */
export function toJournalRun(
  r: ScenarioRunRecord,
  nodes: readonly string[] = DEFAULT_HEADLINE_NODES,
): JournalRun {
  return checked('journal run', JournalRun, {
    id: r.id,
    scenarioId: r.scenario_id,
    scenarioLabel: r.scenario_label,
    scenarioVersion: r.scenario_version,
    inputHash: r.input_hash,
    kind: r.kind,
    author: r.created_by_name === null ? null : { id: r.created_by, name: r.created_by_name },
    createdAt: r.created_at,
    note: r.note,
    headline: orderHeadline(r.headline, nodes),
    changed: {
      count: 0,
      people: 0,
      top: [],
      delta: null,
      ...r.changed_summary,
      ...(deltaOf(r) === null ? {} : { delta: orderHeadline(deltaOf(r)!, nodes) }),
    },
  });
}

/** What recording a run needs from the request: who, where, and the tenant's settings. */
export interface JournalContext {
  readonly tx: TenantTx;
  readonly actor: string;
  readonly bundle: ModelBundle;
  readonly options: JournalOptions;
}

/**
 * Keep a scenario in the journal (`recordRun` over this request's transaction): `outputs` and `inputHash` of the version
 * just written when the caller has them (an edit's recompute), else the scenario's latest calc_run.
 */
export function recordJournalRun(
  j: JournalContext,
  o: {
    readonly scenarioId: string;
    readonly kind: JournalKind;
    readonly note?: string | null;
    readonly outputs?: Outputs;
    readonly inputHash?: string;
    readonly resolved?: RecordRunOptions['resolved'];
    readonly changesetId?: string;
  },
): Promise<{ readonly id: string }> {
  return recordRun(createJournalPort(j.tx), {
    scenarioId: o.scenarioId,
    actor: j.actor,
    kind: o.kind,
    ...(o.note === undefined ? {} : { note: o.note }),
    ...(o.outputs === undefined ? {} : { outputs: o.outputs }),
    ...(o.inputHash === undefined ? {} : { inputHash: o.inputHash }),
    ...(o.resolved === undefined ? {} : { resolved: o.resolved }),
    ...(o.changesetId === undefined ? {} : { changesetId: o.changesetId }),
    headlineNodes: j.options.headlineNodes ?? DEFAULT_HEADLINE_NODES,
    burstGapMs: j.options.burstGapMs ?? DEFAULT_BURST_GAP_MS,
    labelOf: labelsOf(j.bundle),
    now: new Date().toISOString(),
  });
}

/** Run `fn` with the request's journal context (the tenant's pinned bundle, the caller). */
export const journalContext = (
  c: Context<AppEnv>,
  ctx: WriteContext,
  options: JournalOptions,
): JournalContext => ({
  tx: c.get('tenant').tx,
  actor: c.get('tenant').userId,
  bundle: ctx.bundle,
  options,
});

/**
 * The journal routes (MUS-03) on `/api/t/:tenant/*`: save a run, the tenant timeline with search, compare two runs,
 * the insights, and restore a run as the caller's new draft. Every write still goes through `applyChangeset`.
 */
export function registerJournalRoutes(
  app: Hono<AppEnv>,
  deps: {
    ctxOf: (c: Context<AppEnv>) => ReturnType<typeof writeContext>;
    options: JournalOptions;
    hub?: SessionHub;
  },
): void {
  const hub = deps.hub ?? noSessionHub;
  const nodes = deps.options.headlineNodes ?? DEFAULT_HEADLINE_NODES;

  app.post('/api/t/:tenant/scenarios/:id/runs', (c) =>
    guarded(c, async () => {
      const { id } = ScenarioParams.parse(c.req.param());
      const req = SaveRunRequest.parse(await c.req.json().catch(() => ({})));
      const t = c.get('tenant');
      if (!(await getScenario(t.tx, id)))
        throw ApiError.notFound('No such scenario in this tenant. Check the scenario id.');
      const ctx = await deps.ctxOf(c);
      const run = await recordJournalRun(journalContext(c, ctx, deps.options), {
        scenarioId: id,
        kind: 'save',
        note: req.note === undefined || req.note === '' ? null : req.note,
      });
      const [stored] = await getScenarioRuns(t.tx, [run.id]);
      return c.json(toJournalRun(stored!, nodes), 201);
    }),
  );

  app.get('/api/t/:tenant/journal', async (c) => {
    TenantParams.parse(c.req.param());
    const q = JournalQuery.parse(c.req.query());
    const { tx } = c.get('tenant');
    // a scenario of another tenant is as unknown as one that does not exist
    if (q.scenario !== undefined && !(await getScenario(tx, q.scenario)))
      throw ApiError.notFound('No such scenario in this tenant. Check the scenario id.');
    const page = await listScenarioRuns(tx, {
      ...(q.scenario === undefined ? {} : { scenarioId: q.scenario }),
      ...(q.user === undefined ? {} : { userId: q.user }),
      ...(q.kind === undefined ? {} : { kind: q.kind }),
      ...(q.q === undefined ? {} : { q: q.q }),
      ...(q.cursor === undefined ? {} : { cursor: q.cursor }),
      ...(q.limit === undefined ? {} : { limit: q.limit }),
    });
    const body = checked('journal', JournalResponse, {
      runs: page.runs.map((r) => toJournalRun(r, nodes)),
      nextCursor: page.nextCursor,
    });
    return c.json(body, 200, { 'cache-control': 'private, no-cache' });
  });

  app.get('/api/t/:tenant/journal/compare', async (c) => {
    TenantParams.parse(c.req.param());
    const q = JournalCompareQuery.parse(c.req.query());
    const { tx } = c.get('tenant');
    const found = await getScenarioRuns(tx, [q.a, q.b]);
    const a = found.find((r) => r.id === q.a);
    const b = found.find((r) => r.id === q.b);
    if (!a || !b) throw noRun();
    const ctx = await deps.ctxOf(c);
    const label = labelsOf(ctx.bundle);
    const cell = cellLabeller(ctx.bundle);
    const body = checked('journal compare', JournalCompare, {
      a: toJournalRun(a, nodes),
      b: toJournalRun(b, nodes),
      inputs: diffInputs(a.inputs ?? {}, b.inputs ?? {}).map((d) => ({
        var: d.var,
        member: d.member,
        label: label(d.var),
        a: d.a,
        b: d.b,
      })),
      headline: diffHeadline(a.headline, b.headline).map((d) => ({
        cell: d.cell,
        label: cell(d.cell),
        a: d.a,
        b: d.b,
        delta: d.delta,
      })),
    });
    return c.json(body, 200, { 'cache-control': 'private, no-cache' });
  });

  app.get('/api/t/:tenant/journal/insights', async (c) => {
    TenantParams.parse(c.req.param());
    const { tx } = c.get('tenant');
    const ctx = await deps.ctxOf(c);
    const label = labelsOf(ctx.bundle);
    const defaults = inputsSnapshot((await loadResolvedInputs(tx, null))?.values ?? []);
    const facts: ChangeFact[] = (await loadVariableChanges(tx)).map((r) => ({
      scenarioId: r.scenario_id,
      var: r.key,
      member: r.member_key,
      to: r.to,
      userId: r.by,
    }));
    const members = await ctx.store.transaction((st) => st.loadMembers());
    const leverLabel = (code: string): string | undefined =>
      members['lever']?.find((m) => m.id === code)?.label as string | undefined;
    const levers = leverGroups(
      ctx.bundle.variables.map((v) => v.id),
      leverLabel,
    );
    const away = facts
      .filter((f) => f.to !== null && f.to !== defaults[inputKey(f.var, f.member)])
      .map((f) => f.var);
    const runs = await listRunsForDrift(tx);
    const body = checked('journal insights', JournalInsights, {
      challenged: challengedAssumptions(facts, defaults, 3).map((r) => ({
        ...r,
        label: label(r.var),
      })),
      unusedLevers: unusedLevers(levers, away),
      drift: planDrift(
        runs.map((r) => ({
          scenarioId: r.scenario_id,
          scenarioLabel: r.scenario_label,
          at: r.created_at,
          headline: orderHeadline(r.headline, nodes),
        })),
      ),
    });
    return c.json(body, 200, { 'cache-control': 'private, no-cache' });
  });

  // A new draft of mine at a run's inputs: a copy of its scenario (my draft, MUS-02), then the run's values through
  // applyChangeset; recorded as a `restore` run.
  app.post('/api/t/:tenant/journal/:runId/restore', (c) =>
    guarded(c, async () => {
      const { runId } = JournalRunParams.parse(c.req.param());
      const t = c.get('tenant');
      const [source] = await getScenarioRuns(t.tx, [runId]);
      if (!source) throw noRun();
      const ctx = await deps.ctxOf(c);
      const author = await authorOf(t.tx, t.userId);
      const now = new Date().toISOString();
      const created = await createScenario(
        ctx.store,
        {
          mode: 'copy',
          from: source.scenario_id,
          label: restoredLabel(source.scenario_label, now),
        },
        { actor: t.userId, bundle: ctx.bundle, recompute: ctx.recompute },
      );
      const copied = await loadResolvedInputs(t.tx, created.scenario.id);
      const current = inputsSnapshot(copied?.values ?? []);
      // A copy brings the source scenario's pins as they are now; the run's are what to restore (and the same for inputs).
      const changes = [
        ...restoreChanges(current, source.inputs ?? {}),
        ...restoreOverrideChanges(overridesSnapshot(copied?.overrides ?? []), source.node_overrides ?? {}),
      ];
      let result: { outputs: Outputs; inputHash: string; changesetId: string } | null = null;
      if (changes.length > 0) {
        const applied = await applyChangeset(
          ctx.store,
          {
            origin: 'ui',
            scenario_id: created.scenario.id,
            base_scenario_version: created.scenario.version,
            changes,
          },
          {
            actor: t.userId,
            ...(author === null ? {} : { actorName: author.name }),
            bundle: ctx.bundle,
            recompute: ctx.recompute,
          },
        );
        if (applied.recomputed) {
          result = {
            outputs: applied.recomputed.outputs,
            inputHash: applied.recomputed.inputHash,
            changesetId: applied.changesetId,
          };
        }
      }
      const run = await recordJournalRun(journalContext(c, ctx, deps.options), {
        scenarioId: created.scenario.id,
        kind: 'restore',
        note: `Restored from ${source.created_at.slice(0, 10)}`,
        ...(result === null ? {} : { outputs: result.outputs, inputHash: result.inputHash }),
      });
      const [stored] = await getScenarioRuns(t.tx, [run.id]);
      const scenario = await loadScenario(t.tx, created.scenario.id);
      afterCommit(c, () =>
        hub.scenarioChanged({ tenantId: t.tenantId, change: 'created', scenario }),
      );
      const body = checked('restore', RestoreRunResponse, {
        scenario,
        run: toJournalRun(stored!, nodes),
      });
      return c.json(body, 201);
    }),
  );
}
