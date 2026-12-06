/* eslint-disable no-magic-numbers -- progress shares and method constants of RMO-11, documented one by one in the header */
/**
 * RMO-11: `robust_plan` mode `worst_case`, the plan whose worst outcome is best over a drawn set.
 *
 * Over a finite set of S points, min-max is exactly CVaR at α = 1 − 1/S (the worst point is the whole tail), so the
 * `Frontier` of CNF-01 (finite-difference gradients, the Rockafellar–Uryasev cutting-plane LP, a trust region, an
 * engine check on every step) solves it unchanged, fed the points of the set (`robust-set.ts`) in place of Monte Carlo
 * draws. No random numbers: the same input gives the same plan.
 *
 * Search: (1) the anchor, the min-risk mix from the start, whose worst output W* is the best worst case; (2) the bar
 * W* − give · max(1, |W*|), and the existing constrained max-E steps from the anchor and from the farthest point of
 * anchor → max-E that holds the bar, so the plan is not needlessly timid; (3) an adversarial check on the chosen mix:
 * from its 3 worst points, 3 interior moves per off-centre family (¼, ½, ¾ of the way back to the centre) in one engine
 * batch; a point worse than the set's worst becomes a lane and the mix is re-solved from where it stands, at most 2
 * rounds. The model is not convex, so the result is the worst found, not a proof (the trace note says so, and
 * `checked` counts the lanes the check evaluated). Reported on engine values at the inputs as the builder saves them.
 */
import type { SolverRun } from '../run';
import type { PlanFigures, RobustPlanParams, SolverOutcome, WorstCaseDetail, WorstCaseFigures, RobustFamily } from '../types';
import { budgetTol } from './cvar';
import { ROBUST_PLAN_DEFAULTS as DEFAULTS } from './defaults';
import { changesOf, Frontier, savedValue, type Iterate, type LeverIntensity, type PointEval, type Settings } from './frontier';
import { atOnceOf, centreOf, laneCells, resolveFamilies, ROBUST_SET_DEFAULTS, setPoints, type Point, type ResolvedFamily } from './robust-set';

const ROUNDS = 2;
/** Worst points the adversarial check starts from, and the interior moves it tries per off-centre family. */
const WORST_POINTS = 3;
const BACK_TO_CENTRE = [0.25, 0.5, 0.75] as const;
const PERCENT = 100;
const MAX_POINTS = 400;

const engineCell = (cell: string): string => cell.replace(/\[\]$/, '');

const money = (x: number): string => `${x < 0 ? '-' : ''}$${Math.abs(Math.round(x)).toLocaleString('en-US')}M`;

/** `Worst case $112M (today $94M).` */
export const worstCaseSentence = (worst: number, today: number): string => `Worst case ${money(worst)} (today ${money(today)}).`;

/** The shock of family `f` at value `v` as a short phrase: `+15%`, `-20%`, `+3 mo`, `+2 pts`. */
export function shockText(f: Pick<RobustFamily, 'effect' | 'unit'>, v: number): string {
  const d = v - centreOf(f);
  const sign = d < 0 ? '-' : '+';
  const a = Math.abs(d);
  const r = (x: number): string => String(Math.round(x * 100) / 100);
  return f.unit === '%' ? `${sign}${r(a * PERCENT)}%` : f.unit === 'pts' ? `${sign}${r(a * PERCENT)} pts` : `${sign}${r(a)} mo`;
}

interface Round {
  readonly f: Frontier;
  readonly chosen: Iterate;
  readonly ones: Float64Array;
}

export async function worstCasePlan(run: SolverRun<'robust_plan'>, p: RobustPlanParams | undefined, levers: readonly LeverIntensity[]): Promise<SolverOutcome<'robust_plan'>> {
  const output = engineCell(p?.output ?? DEFAULTS.output);
  const method = p?.method ?? DEFAULTS.method;
  const families = resolveFamilies(run.model, p?.set);
  const atOnce = atOnceOf(p?.set);
  let points: Point[] = setPoints(families, atOnce);
  if (points.length > MAX_POINTS) points = points.slice(0, MAX_POINTS);
  const barGiven = p?.bar;
  const bar = barGiven ?? (run.model.base.has(DEFAULTS.barCell) ? run.model.base.get(DEFAULTS.barCell) : 0);
  const ones = new Float64Array(levers.length).fill(1);
  const give = ROBUST_SET_DEFAULTS.giveShare;
  let lanes = 0;
  let outer = 0;
  let checked = 0;

  const frontierOf = (pts: readonly Point[], settings?: Partial<Settings>): Frontier => {
    const s: Settings = { points: 2, scenarios: pts.length, seed: 0, alpha: 1 - 1 / pts.length, output, method, loss: 'absolute', ...settings };
    return new Frontier(run, levers, s, { size: pts.length, cells: laneCells(run.model, families, pts) });
  };
  const phase = (from: number, to: number, label: string) => (x: number) => run.progress(from + (to - from) * x, label);

  /** Steps 1 and 2 on the set `pts`, from `start`. */
  async function solve(pts: readonly Point[], start: Float64Array, from: number, to: number): Promise<Round> {
    const f = frontierOf(pts);
    const cur = await f.at(start);
    const span = to - from;
    const low = f.fresh(await f.improve({ kind: 'min_risk' }, cur, 'protecting the worst case', phase(from, from + 0.4 * span, 'protecting the worst case')));
    const worst = -low.risk.cvar95;
    const budget = -(worst - give * Math.max(1, Math.abs(worst)));
    const high = await f.improve({ kind: 'max_gain', budget: Infinity }, cur, 'best on average', phase(from + 0.4 * span, from + 0.6 * span, 'best on average'));
    let best: Iterate | undefined;
    const consider = (it: Iterate) => {
      const x = f.fresh(it);
      if (f.meets(x.risk, budget) && (best === undefined || x.risk.expectedNet > f.fresh(best).risk.expectedNet)) best = x;
    };
    consider(low);
    consider(cur);
    consider(high);
    const toward = await f.lineSearch(budget, low, high.k);
    const starts = [low, ...(toward === undefined ? [] : [toward])];
    for (const [i, s] of starts.entries()) {
      const a = from + (0.6 + (0.4 * i) / starts.length) * span;
      const b = from + (0.6 + (0.4 * (i + 1)) / starts.length) * span;
      consider(await f.improve({ kind: 'max_gain', budget }, s, `plan, start ${i + 1}`, phase(a, b, 'maximising the average')));
    }
    lanes += f.lanes;
    outer += f.outer;
    return { f, chosen: best ?? low, ones };
  }

  const worstOf = (f: Frontier, ev: PointEval): { worst: number; at: number } => {
    let worst = Infinity;
    let at = 0;
    for (let i = 0; i < f.size; i++) {
      if (f.alive[i] === 1 && ev.net[i]! < worst) {
        worst = ev.net[i]!;
        at = i;
      }
    }
    return { worst, at };
  };

  const figuresOf = (f: Frontier, ev: PointEval): WorstCaseFigures => {
    let sum = 0;
    let n = 0;
    for (let i = 0; i < f.size; i++) {
      if (f.alive[i] !== 1) continue;
      sum += ev.net[i]!;
      n += 1;
    }
    return { worst: worstOf(f, ev).worst, average: sum / n, nominal: ev.plan };
  };

  let round = await solve(points, ones, 0, 0.7);
  for (let r = 0; r < ROUNDS; r++) {
    const { f, chosen } = round;
    const ev = await f.evaluate(chosen.k, savedValue);
    const { worst } = worstOf(f, ev);
    const order = [...Array(f.size).keys()].filter((i) => f.alive[i] === 1).sort((a, b) => ev.net[a]! - ev.net[b]! || a - b).slice(0, WORST_POINTS);
    const candidates: Point[] = [];
    for (const i of order) {
      const pt = points[i]!;
      families.forEach((fam, j) => {
        const c = centreOf(fam);
        if (pt[j] === c) return;
        for (const t of BACK_TO_CENTRE) {
          const q = [...pt];
          q[j] = pt[j]! + t * (c - pt[j]!);
          candidates.push(q);
        }
      });
    }
    if (candidates.length === 0) break;
    const probe = frontierOf(candidates, { alpha: 0.5 });
    const pev = await probe.evaluate(chosen.k, savedValue);
    lanes += probe.lanes;
    checked += candidates.length;
    const worse = candidates
      .map((q, i) => ({ q, net: pev.net[i]!, ok: probe.alive[i] === 1 }))
      .filter((c) => c.ok && c.net < worst - budgetTol(worst))
      .sort((a, b) => a.net - b.net)
      .slice(0, WORST_POINTS);
    if (worse.length === 0) break;
    points = [...points, ...worse.map((c) => c.q)];
    round = await solve(points, chosen.k, 0.7 + (0.25 * r) / ROUNDS, 0.7 + (0.25 * (r + 1)) / ROUNDS);
  }

  const { f, chosen } = round;
  const planEv = await f.evaluate(chosen.k, savedValue);
  const curEv = await f.evaluate(ones, savedValue);
  lanes += 2 * (f.size + 1);
  const plan = figuresOf(f, planEv);
  const cur = figuresOf(f, curEv);
  let badYear: WorstCaseDetail['badYear'] = null;
  if (p?.compare?.mix !== undefined) {
    const mix = p.compare.mix;
    const k = Float64Array.from(levers, (l) => mix[l.lever] ?? 1);
    const bev = await f.evaluate(k, savedValue);
    lanes += f.size + 1;
    const b = figuresOf(f, bev);
    badYear = { runId: p.compare.runId, worst: b.worst, nominal: b.nominal };
  }
  const at = worstOf(f, planEv).at;
  const worstPoint = families.flatMap((fam, j) => {
    const v = points[at]![j]!;
    return v === centreOf(fam) ? [] : [{ id: fam.id, label: fam.label, at: v, text: `${fam.label} ${shockText(fam, v)}` }];
  });
  const live = [...Array(f.size).keys()].filter((i) => f.alive[i] === 1);
  const pClear = live.filter((i) => planEv.net[i]! >= bar).length / live.length;
  const curClear = live.filter((i) => curEv.net[i]! >= bar).length / live.length;
  const tol = give * Math.max(1, Math.abs(cur.worst)) + budgetTol(cur.worst);
  const feasible = plan.worst >= cur.worst - tol;
  const clears = barGiven === undefined ? feasible : plan.worst >= barGiven - budgetTol(barGiven);
  const priceOfSafety = cur.nominal - plan.nominal;
  const figures: PlanFigures = { expectedNet: plan.average, pClear, worstAvg: plan.worst };
  const detail: WorstCaseDetail = {
    families: families.map(({ id, label, unit, lo, hi, symmetric, bounds, reach, text }) => ({ id, label, unit, lo, hi, symmetric, bounds, reach, text })),
    atOnce,
    points: f.size,
    checked,
    plan,
    current: cur,
    badYear,
    worstPoint,
    worstGain: plan.worst - cur.worst,
    priceOfSafety,
  };
  run.trace(
    () => ({
      iter: outer,
      objective: plan.average,
      bestSoFar: plan.average,
      constraints: [{ name: 'worst case', value: plan.worst, limit: barGiven ?? null }],
      samples: lanes,
      note: `worst found over ${f.size} points, ${checked} checked`,
    }),
    true,
  );
  run.progress(1);
  return {
    status: feasible ? 'feasible' : 'infeasible',
    changes: changesOf(f.levers, chosen.k),
    metrics: {
      bar,
      expected_net: plan.average,
      p_clear_bar: pClear,
      worst_avg: plan.worst,
      current_expected_net: cur.average,
      current_p_clear_bar: curClear,
      current_worst_avg: cur.worst,
      worst_nominal: plan.nominal,
      scenarios: f.size,
      evaluations: lanes,
      outer_iterations: outer,
    },
    seed: 0,
    detail: {
      bar,
      alpha: 1 - 1 / f.size,
      scenarios: f.size,
      seed: 0,
      clears,
      plan: figures,
      current: { expectedNet: cur.average, pClear: curClear, worstAvg: cur.worst },
      mix: Object.fromEntries(f.levers.map((l, j) => [l.lever, chosen.k[j]!])),
      sentence: worstCaseSentence(plan.worst, cur.worst),
      mode: 'worst_case',
      worstCase: detail,
    },
  } satisfies SolverOutcome<'robust_plan'>;
}

export type { ResolvedFamily };
