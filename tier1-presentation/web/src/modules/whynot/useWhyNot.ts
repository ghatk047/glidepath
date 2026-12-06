import { useCallback, useEffect, useRef } from 'react';
import type { ForcedDecision, ScenarioId, SolverResult, SolverRun, TenantSlug, WhyNotBase } from '@glidepath/api-contract';
import { dataKeys, useServerState } from '../../data';
import { useShellNavigation, useToast } from '../../global/shell';
import { terminal, useSolverRun } from '../path/useSolverRun';
import { COPY } from './copy';

/** The plan the question is about: what tier 2 re-runs. */
export interface WhyNotAsk {
  readonly base: WhyNotBase;
  readonly original: Pick<SolverResult, 'status' | 'changes' | 'metrics'>;
}

/**
 * One "why not" of a solver result: `POST /solver-runs` with the `why_not` problem (the plan's own spec, the forced
 * decision, the plan's stored result), followed like any worker job. "Use this instead" asks the same again with
 * `save: true`, which tier 2 saves as a scenario of the user's draft, then opens it. Nothing is computed here.
 */
export function useWhyNot(tenant: TenantSlug, scenarioId: ScenarioId, plan: WhyNotAsk) {
  const runner = useSolverRun(tenant, scenarioId);
  const saver = useSolverRun(tenant, scenarioId);
  const serverState = useServerState();
  const nav = useShellNavigation();
  const toast = useToast();
  const { start } = runner;
  const { start: saveStart } = saver;

  const spec = useCallback(
    (forced: ForcedDecision) => ({
      problem: 'why_not' as const,
      params: {
        base: plan.base,
        forced: [forced],
        original: {
          status: plan.original.status === 'cancelled' ? ('infeasible' as const) : plan.original.status,
          changes: [...plan.original.changes],
          metrics: { ...plan.original.metrics },
        },
      },
    }),
    [plan],
  );

  const ask = useCallback((forced: ForcedDecision) => start({ quick: false, spec: spec(forced) }), [start, spec]);
  const save = useCallback(() => {
    if (runner.ask) void saveStart(runner.ask, { save: true });
  }, [runner.ask, saveStart]);

  const done = useRef<string | null>(null);
  const savedRun = saver.run;
  useEffect(() => {
    if (!savedRun || savedRun.status !== 'done' || !savedRun.resultScenarioId || done.current === savedRun.id) return;
    done.current = savedRun.id;
    const id = savedRun.resultScenarioId;
    void serverState.invalidate(dataKeys.scenarios(tenant), { exact: true }).then(() => {
      toast(COPY.saved);
      nav.toScenario(id);
    });
  }, [savedRun, serverState, tenant, toast, nav]);

  const run: SolverRun | null = runner.run;
  const detail = run?.status === 'done' && run.result?.detail?.problem === 'why_not' ? run.result.detail : null;
  const failure =
    runner.error ??
    saver.error ??
    (run && terminal(run.status) && run.status !== 'done' ? (run.error?.detail ?? COPY.failed) : null);
  return { ask, save, detail, busy: runner.busy, saving: saver.busy, error: failure };
}
