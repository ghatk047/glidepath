/**
 * CNF-01: `robust_plan`, a plan that survives a bad year.
 *
 *   maximise  E[output(k)]   subject to   CVaR_α of the output ≥ X   (the average of the worst 1 − α of the futures),
 *
 * over one intensity k per lever (the decision of `cvar_frontier`, QNT-02), on the seeded Monte Carlo futures of
 * SOL-06 (5,000 by default). X is the bar the caller gives, else the start point's `res.bar`.
 *
 * Formulation: with the loss of a scenario defined as minus its output, CVaR_α(loss) = −(average of the worst
 * 1 − α outputs), so the constraint is the Rockafellar–Uryasev budget CVaR_α(loss) ≤ −X, which is exactly the
 * budgeted subproblem the frontier solves (`maxGainLp`). The only change from the frontier is the loss: the
 * frontier measures the shortfall against the mix's own plan (a trade-off by construction, see frontier.ts); a
 * floor on the absolute outcome is the question here, so `Frontier` runs with `loss: 'absolute'`. The output is not
 * linear in the intensities (frontier.ts measures the curvature and the lever interactions on the seed model), so
 * the same sequential linearisation is used: per-scenario finite-difference gradients, the RU linear program
 * (cutting planes, exact on the linear model) inside a trust region, a candidate accepted only if the engine
 * confirms it.
 *
 * Search: the max-E anchor from the start (every k = 1). If it already meets the bar it is the answer (the
 * constraint does not bind). Otherwise the min-CVaR anchor is found; if even that falls short, no plan clears X
 * and the min-CVaR plan is reported (`clears: false`). Otherwise the constrained problem is solved from the
 * min-CVaR anchor and from the farthest point of min-CVaR → max-E that meets the bar, and the best feasible mix,
 * the start point included, is kept. Only true engine evaluations are reported, at the inputs as the scenario
 * builder saves them (integer inputs rounded).
 */
import { SolverError } from '../errors';
import type { ProblemSolver, SolverRun } from '../run';
import type { PlanFigures, RobustPlanParams, SolverOutcome } from '../types';
import { budgetTol, tailRisk } from './cvar';
import { ROBUST_PLAN_DEFAULTS as DEFAULTS } from './defaults';
import { worstCasePlan } from './worst-case';
import { changesOf, Frontier, leverIntensities, savedValue, type Iterate, type PointEval, type Settings } from './frontier';

const PERCENT = 100;
/** Progress shares: the max-E anchor, the min-CVaR anchor; the constrained solves take the rest. */
const HIGH_END = 0.3;
const LOW_END = 0.55;
const SOLVE_SHARE = 0.9;
const isCount = (x: unknown, min: number): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= min;
const bad = (message: string): SolverError => new SolverError('BAD_PARAMS', `robust_plan: ${message}`);
const engineCell = (cell: string): string => cell.replace(/\[\]$/, '');

interface Plan extends Settings {
  readonly bar: number;
}

function settings(run: SolverRun<'robust_plan'>, p: RobustPlanParams | undefined): Plan {
  const scenarios = p?.scenarios ?? DEFAULTS.scenarios;
  const seed = p?.seed ?? DEFAULTS.seed;
  const alpha = p?.alpha ?? DEFAULTS.alpha;
  const output = engineCell(p?.output ?? DEFAULTS.output);
  const method = p?.method ?? DEFAULTS.method;
  if (!isCount(scenarios, 1)) throw bad(`scenarios ${String(scenarios)} is not a positive integer`);
  if (!isCount(seed, 0)) throw bad(`seed ${String(seed)} is not a non-negative integer`);
  if (typeof alpha !== 'number' || !(alpha > 0 && alpha < 1)) throw bad(`alpha ${String(alpha)} is not in (0, 1)`);
  if (!run.model.base.has(output)) throw bad(`output ${output} is not a cell of the model`);
  if (method !== 'lp' && method !== 'projected_gradient') throw bad(`unknown method ${String(method)}`);
  const bar = p?.bar ?? (run.model.base.has(DEFAULTS.barCell) ? run.model.base.get(DEFAULTS.barCell) : Number.NaN);
  if (!Number.isFinite(bar)) throw bad('bar: give the bar, the model has no default one');
  return { points: 2, scenarios, seed, alpha, output, method, loss: 'absolute', bar };
}

/** Figures of one evaluation over the live scenarios. */
function figures(f: Frontier, ev: PointEval, bar: number, alpha: number): PlanFigures {
  const outs: number[] = [];
  for (let i = 0; i < f.size; i++) if (f.alive[i] === 1) outs.push(ev.net[i]!);
  let sum = 0;
  let clear = 0;
  for (const x of outs) {
    sum += x;
    if (x >= bar) clear += 1;
  }
  return { expectedNet: sum / outs.length, pClear: clear / outs.length, worstAvg: -tailRisk(outs.map((x) => -x), alpha).cvar };
}

const money = (x: number): string => `$${Math.round(x).toLocaleString('en-US')}M`;

const money1 = (x: number): string => `$${x.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}M`;

/**
 * The verdict of a plan, in words. A plan that cannot clear the bar says what the best one still does: it lifts the
 * bad-year average from the start's (`currentWorstAvg`, when given) to its own.
 */
export function sentenceOf(clears: boolean, bar: number, worstAvg: number, alpha: number, currentWorstAvg?: number): string {
  const tail = `worst ${Math.round((1 - alpha) * PERCENT)}% average`;
  if (clears) return `This plan clears ${money(bar)} in a bad year (${tail}).`;
  if (currentWorstAvg === undefined) return `No plan clears ${money(bar)} in a bad year; the best ${tail} is ${money(worstAvg)}.`;
  const lift =
    worstAvg > currentWorstAvg + budgetTol(bar)
      ? `Best plan lifts the bad-year average from ${money1(currentWorstAvg)} to ${money1(worstAvg)}.`
      : `No plan lifts the bad-year average above ${money1(currentWorstAvg)}.`;
  return `No plan clears ${money(bar)} in a bad year. ${lift}`;
}

/** The `robust_plan` problem (registered in `PROBLEMS`). */
export const robustPlanProblem: ProblemSolver<'robust_plan'> = async (run, params) => {
  if (params?.mode !== undefined && params.mode !== 'bad_year' && params.mode !== 'worst_case') throw bad(`unknown mode ${String(params.mode)}`);
  if (params?.mode === 'worst_case') return worstCasePlan(run, params, leverIntensities(run.model, params.levers));
  const s = settings(run, params);
  const levers = leverIntensities(run.model, params?.levers);
  const f = new Frontier(run, levers, s);
  const budget = -s.bar;
  const phase = (from: number, to: number, label: string) => (x: number) => run.progress(from + (to - from) * x, label);

  const ones = new Float64Array(levers.length).fill(1);
  const current = await f.at(ones);
  const high = await f.improve({ kind: 'max_gain', budget: Infinity }, current, 'max E', phase(0, HIGH_END, 'best on average'));
  let best: Iterate | undefined;
  const consider = (it: Iterate) => {
    const x = f.fresh(it);
    if (f.meets(x.risk, budget) && (best === undefined || x.risk.expectedNet > f.fresh(best).risk.expectedNet)) best = x;
  };
  consider(current);
  consider(high);
  let fallback: Iterate = f.fresh(high);
  if (!f.meets(fallback.risk, budget)) {
    const low = await f.improve({ kind: 'min_risk' }, current, 'min CVaR', phase(HIGH_END, LOW_END, 'protecting the bad year'));
    fallback = f.fresh(low);
    if (f.meets(fallback.risk, budget)) {
      consider(low);
      const toward = await f.lineSearch(budget, fallback, high.k);
      const starts = [fallback, ...(toward === undefined ? [] : [toward])];
      for (const [i, from] of starts.entries()) {
        const span = (1 - LOW_END) * SOLVE_SHARE;
        const share = phase(LOW_END + (span * i) / starts.length, LOW_END + (span * (i + 1)) / starts.length, 'maximising the average');
        consider(await f.improve({ kind: 'max_gain', budget }, from, `plan, start ${i + 1}`, share));
      }
    }
  }
  const chosen: Iterate = best ?? fallback;
  const clears = best !== undefined;

  // Report at the inputs as the builder saves them, over the same live scenarios.
  const planEv = await f.evaluate(chosen.k, savedValue);
  const curEv = await f.evaluate(ones, savedValue);
  const plan = figures(f, planEv, s.bar, s.alpha);
  const cur = figures(f, curEv, s.bar, s.alpha);
  const met = clears && plan.worstAvg >= s.bar - budgetTol(s.bar);
  run.trace(
    () => ({
      iter: f.outer,
      objective: plan.expectedNet,
      bestSoFar: plan.expectedNet,
      constraints: [{ name: 'worst average', value: plan.worstAvg, limit: s.bar }],
      samples: f.lanes,
      note: met ? 'plan clears the bar in a bad year' : 'no plan clears the bar',
    }),
    true,
  );
  run.progress(1);
  return {
    status: met ? 'feasible' : 'infeasible',
    changes: changesOf(f.levers, chosen.k),
    metrics: {
      bar: s.bar,
      expected_net: plan.expectedNet,
      p_clear_bar: plan.pClear,
      worst_avg: plan.worstAvg,
      current_expected_net: cur.expectedNet,
      current_p_clear_bar: cur.pClear,
      current_worst_avg: cur.worstAvg,
      scenarios: f.scenarios,
      evaluations: f.lanes,
      outer_iterations: f.outer,
    },
    seed: s.seed,
    detail: {
      bar: s.bar,
      alpha: s.alpha,
      scenarios: f.scenarios,
      seed: s.seed,
      clears: met,
      plan,
      current: cur,
      mix: Object.fromEntries(f.levers.map((l, j) => [l.lever, chosen.k[j]!])),
      sentence: sentenceOf(met, s.bar, plan.worstAvg, s.alpha, cur.worstAvg),
    },
  } satisfies SolverOutcome<'robust_plan'>;
};
