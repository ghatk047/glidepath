/**
 * QNT-02: `cvar_frontier`, the CVaR efficient frontier over lever intensities.
 *
 * Decision: one intensity k per lever (contract `mix`). As the scenario builder's recipe (SCN-01,
 * `leverIntensityValue`), k scales each of the lever's lever-intensity inputs (the solvers' `lever_intensity`
 * set: `lev.<lever>.*`, scalar, scenario-varying decisions) between its floor (registry min, 0 when open) and
 * the start value: floor + k (start − floor), exactly the start at k = 1. Bounds come from the set's bounds
 * (registry min/max with the stretch cap or the user's caps), never past the registry max the builder saves
 * within (SCN-01 refuses a value above it unless the start already is): k ranges over the intensities that keep
 * every input of the lever within them, widened to keep 1 (a start already past a bound may stay there), so
 * every point's mix can be saved as a scenario. The search
 * is continuous; a point's `changes` round integer inputs as the builder saves them, and the point's figures
 * are evaluated at those rounded inputs.
 *
 * Scenarios: the Monte Carlo sampler of SOL-06 (`drawMonteCarlo`, its distributions and lever-family copula)
 * draws `scenarios` seeded samples of the uncertain inputs (lever realisation, start slip, pool growth). One
 * engine batch evaluates a mix on every scenario plus one plan lane (the uncertain inputs at their start
 * values).
 *
 * Risk: the shortfall of a scenario's output against the mix's own plan, loss_s(k) = plan(k) − output_s(k),
 * and VaR / CVaR at α of it over the equally likely scenarios (Rockafellar–Uryasev, `cvar.ts`). Measured on the
 * seed tenant from C, the plain reading loss = −output gives no frontier: raising a lever's intensity lifts the
 * tail of the output with its mean for 13 of the 15 levers that add expected net (only L03 and L05 trade mean
 * for tail), so the min-CVaR and max-mean mixes nearly coincide. The plan shortfall is the tail of the plan's
 * non-delivery (realisation below plan, slipped starts, growth) and grows with every lever's intensity, which is
 * the trade-off the frontier shows (min-CVaR: the levers off; max-E: the costly levers off, the rest at cap).
 *
 * Method (chosen by testing linearity on the seed model): the output is not linear in the intensities.
 * Two inputs of one lever scaled by the same k give a k² term (curvature 25–32 % of the effect for L06, L07,
 * L08), and levers on the same pool interact (up to 1.8 $M on a 13 $M effect, L03 × L06). So the frontier is
 * found by sequential linearisation: at the current mix, per-scenario finite-difference gradients (one batch per
 * lever) give a linear scenario model; the Rockafellar–Uryasev program on that model is solved inside a trust
 * region (method `lp`: its cutting-plane LP, exact; `projected_gradient`: projected switching subgradient
 * steps); the candidate is evaluated on the engine and accepted only if it truly improves (higher E[output]
 * within the budget; lower CVaR for the min-CVaR anchor); a step past the budget is cut back to it by a short
 * bisection; a rejected step halves the trust radius, an accepted one doubles it. On a linear model the first
 * linearisation is exact and the first LP gives the optimum.
 *
 * Sweep: a min-CVaR anchor and a max-E[output] anchor (both from the start, every k = 1) bound the budgets;
 * `points` budgets evenly spaced between their CVaRs are solved in ascending order, each from the previous
 * point (feasible for the looser budget) and, for the inner points, also from the farthest point toward the
 * max-E anchor that meets the budget; the better result is kept, and an anchor within the budget replaces a
 * worse one. So every point meets its budget and E[output] never falls along the frontier, up to the rounding
 * of integer inputs in the reported figures; only true engine evaluations are reported. A point is efficient
 * unless another has higher E[output] for no more CVaR.
 *
 * The problem is not convex (the k² terms make E[output] convex in some intensities, with local maxima at the
 * bounds), so the frontier is locally optimal. The second start is what makes it good on the seed model: from
 * the warm start alone the sweep never moves L11 off 0 and ends 5.5 $M of E[net]
 * lower at the current plan's CVaR (84.5 against 90.0); a third start (from the previous point toward the
 * max-E anchor) found nothing better.
 *
 * Trace (QNT-01): one event per outer iteration (E[output] of the latest candidate, the incumbent's, CVaR vs
 * the budget, VaR, trust radius, engine lanes so far) and a final one. Pure: the model and the engine only.
 */
import type { CellKey } from '@glidepath/engine';
import { decisionSet, type DecisionVariable } from '../decision-sets';
import { SolverError } from '../errors';
import type { SolverModel } from '../model';
import { drawMonteCarlo } from '../problems/monte-carlo/draw';
import type { ProblemSolver, SolverRun } from '../run';
import type { Change, CvarFrontierMethod, CvarFrontierParams, CvarFrontierPoint, CvarRisk, SolverOutcome } from '../types';
import {
  budgetTol,
  maxGainBox,
  maxGainLp,
  maxGainPg,
  minRiskLp,
  minRiskPg,
  tailRisk,
  type Box,
  type LinearScenarios,
} from './cvar';
import { CVAR_FRONTIER_DEFAULTS as DEFAULTS } from './defaults';

const LEVER_DIM = 'lever';
const INT_TYPE = 'int';
/** `lev.<lever>.<input>` → lever. */
const LEVER_OF = /^lev\.([^.]+)\./;
const METHODS: readonly CvarFrontierMethod[] = ['lp', 'projected_gradient'];
/** An accepted step must raise E[output] by more than this, relative to 1 + |E|. */
const GAIN_EPS = 1e-12;
/** A candidate this close to the current mix (relative to each range) is the current mix: the phase has converged. */
const STEP_TOL = 1e-9;
const HALF = 0.5;
const GROW = 2;
/** A frontier has at least two points (its two ends). */
const MIN_POINTS = 2;
/** Phases before the sweep: the min-CVaR and max-E anchors. */
const ANCHORS = 2;

const bad = (message: string): SolverError => new SolverError('BAD_PARAMS', `cvar_frontier: ${message}`);

// ---------------------------------------------------------------------------------------------------
// Lever intensities
// ---------------------------------------------------------------------------------------------------

export interface IntensityCell {
  readonly d: DecisionVariable;
  /** Floor of the scale: the registry min, 0 when open (as the builder). */
  readonly floor: number;
}

export interface LeverIntensity {
  readonly lever: string;
  /** The lever's lever-intensity inputs that intensity moves (an input at its floor does not move). */
  readonly cells: readonly IntensityCell[];
  /** Intensity bounds (see the module comment): within the decision bounds and the registry max the builder saves within. */
  readonly lo: number;
  readonly hi: number;
}

/** One input at intensity `k`: floor + k (start − floor), exactly the start at 1. */
export function intensityValue(c: IntensityCell, k: number): number {
  return k === 1 ? c.d.value : c.floor + k * (c.d.value - c.floor);
}

/** As `intensityValue`, rounded for an integer input (the value the builder saves). */
export function savedValue(c: IntensityCell, k: number): number {
  const v = intensityValue(c, k);
  return c.d.type === INT_TYPE ? Math.round(v) : v;
}

/** The levers the frontier moves, in member order (or `levers` order), with their inputs and bounds. */
export function leverIntensities(model: SolverModel, levers?: readonly string[]): LeverIntensity[] {
  const byLever = new Map<string, IntensityCell[]>();
  for (const d of decisionSet(model, 'lever_intensity')) {
    const lever = LEVER_OF.exec(d.id)?.[1];
    if (lever === undefined) continue;
    const list = byLever.get(lever) ?? [];
    list.push({ d, floor: d.min ?? 0 });
    byLever.set(lever, list);
  }
  if (levers !== undefined) {
    if (levers.length === 0) throw bad('levers: give at least one lever or leave it out');
    if (new Set(levers).size !== levers.length) throw bad('levers: a lever is listed twice');
    for (const l of levers) if (!byLever.has(l)) throw bad(`levers: ${l} is not a lever with lever-intensity inputs`);
  }
  const members = (model.members[LEVER_DIM] ?? []).map((m) => m.id).filter((l) => byLever.has(l));
  const others = [...byLever.keys()].filter((l) => !members.includes(l)).sort();
  const out: LeverIntensity[] = [];
  for (const lever of levers ?? [...members, ...others]) {
    const cells = byLever.get(lever)!.filter((c) => c.d.value !== c.floor);
    if (cells.length === 0) {
      if (levers !== undefined) throw bad(`levers: every input of ${lever} is at its floor, so intensity does not move it`);
      continue;
    }
    let lo = -Infinity;
    let hi = Infinity;
    for (const c of cells) {
      const span = c.d.value - c.floor;
      // The builder's upper bound on a value it saves: the registry max, or the start when that is already past it.
      // A reference or user cap above it would propose a mix that cannot be saved.
      const top = c.d.max === null ? c.d.hi : Math.min(c.d.hi, Math.max(c.d.max, c.d.value));
      const a = (c.d.lo - c.floor) / span;
      const b = (top - c.floor) / span;
      lo = Math.max(lo, Math.min(a, b));
      hi = Math.min(hi, Math.max(a, b));
    }
    out.push({ lever, cells, lo: Math.min(lo, 1), hi: Math.max(hi, 1) });
  }
  if (out.length === 0) throw new SolverError('BAD_MODEL', 'cvar_frontier: no lever has a lever-intensity input to scale');
  return out;
}

// ---------------------------------------------------------------------------------------------------
// Parameters
// ---------------------------------------------------------------------------------------------------

export interface Settings {
  readonly points: number;
  /**
   * What a scenario's loss is: `shortfall` (the frontier: the plan's own value less the scenario's output) or
   * `absolute` (CNF-01, `robust_plan`: minus the output, so CVaR of the loss is minus the average of the worst
   * 1 − α of the outputs and a bar X on that average is the budget −X).
   */
  readonly loss?: 'shortfall' | 'absolute';
  readonly scenarios: number;
  readonly seed: number;
  readonly alpha: number;
  readonly output: CellKey;
  readonly method: CvarFrontierMethod;
}

const isCount = (x: unknown, min: number): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= min;

function settings(run: SolverRun<'cvar_frontier'>, params: CvarFrontierParams | undefined): Settings {
  const p = params ?? {};
  const points = p.points ?? DEFAULTS.points;
  const scenarios = p.scenarios ?? DEFAULTS.scenarios;
  const seed = p.seed ?? DEFAULTS.seed;
  const alpha = p.alpha ?? DEFAULTS.alpha;
  const output = p.output ?? DEFAULTS.output;
  const method = p.method ?? DEFAULTS.method;
  if (!isCount(points, MIN_POINTS)) throw bad(`points ${String(points)} is not an integer ≥ ${MIN_POINTS}`);
  if (!isCount(scenarios, 1)) throw bad(`scenarios ${String(scenarios)} is not a positive integer`);
  if (!isCount(seed, 0)) throw bad(`seed ${String(seed)} is not a non-negative integer`);
  if (typeof alpha !== 'number' || !(alpha > 0 && alpha < 1)) throw bad(`alpha ${String(alpha)} is not in (0, 1)`);
  if (!run.model.base.has(output)) throw bad(`output ${output} is not a cell of the model`);
  if (!METHODS.includes(method)) throw bad(`unknown method ${String(method)}`);
  return { points, scenarios, seed, alpha, output, method };
}

// ---------------------------------------------------------------------------------------------------
// The search
// ---------------------------------------------------------------------------------------------------

/** One mix evaluated on every scenario and on the plan lane. */
export interface PointEval {
  readonly net: Float64Array;
  readonly plan: number;
}

export interface Iterate {
  readonly k: Float64Array;
  readonly ev: PointEval;
  readonly risk: CvarRisk;
}

type Goal = { readonly kind: 'min_risk' } | { readonly kind: 'max_gain'; readonly budget: number };

type Value = (c: IntensityCell, k: number) => number;

/** Lanes handed to the frontier in place of sampled futures: `size` lanes, each cell's value in every one. */
export interface FixedLanes {
  readonly size: number;
  readonly cells: ReadonlyMap<CellKey, Float64Array>;
}

export class Frontier {
  /** Scenarios in the set. */
  readonly size: number;
  /** 0 for a scenario a lane of which the engine failed; it is left out of every measure from then on. */
  readonly alive: Uint8Array;
  /** Engine lanes evaluated (`samples`). */
  lanes = 0;
  /** Outer iterations over every phase (the trace's `iter`). */
  outer = 0;
  private readonly inputs: ReadonlyMap<CellKey, Float64Array>;
  private readonly lo: Float64Array;
  private readonly hi: Float64Array;
  private readonly range: Float64Array;

  constructor(
    private readonly run: SolverRun<'cvar_frontier' | 'robust_plan'>,
    readonly levers: readonly LeverIntensity[],
    readonly s: Settings,
    /** RMO-11: given lanes replace the Monte Carlo draws (`robust_plan` mode `worst_case`: the points of a drawn set). */
    fixed?: FixedLanes,
  ) {
    const { model } = run;
    const draws = fixed ?? drawMonteCarlo(model, { iterations: s.scenarios }, s.seed);
    const moved = new Set(levers.flatMap((l) => l.cells.map((c) => c.d.cell)));
    this.size = draws.size;
    this.alive = new Uint8Array(this.size).fill(1);
    // Scenario lanes of every sampled input, then the plan lane at the start value.
    const inputs = new Map<CellKey, Float64Array>();
    for (const [cell, values] of draws.cells) {
      if (moved.has(cell)) continue;
      const lane = new Float64Array(this.size + 1);
      lane.set(values);
      lane[this.size] = model.base.get(cell);
      inputs.set(cell, lane);
    }
    this.inputs = inputs;
    this.lo = Float64Array.from(levers, (l) => l.lo);
    this.hi = Float64Array.from(levers, (l) => l.hi);
    this.range = Float64Array.from(levers, (l) => l.hi - l.lo);
  }

  /** True when a scenario's loss is minus its output (see `Settings.loss`). */
  get absolute(): boolean {
    return this.s.loss === 'absolute';
  }

  get scenarios(): number {
    return this.alive.reduce((s, a) => s + a, 0);
  }

  /** Evaluates the mix `k` on every scenario and the plan lane (one engine batch). */
  async evaluate(k: ArrayLike<number>, value: Value = intensityValue): Promise<PointEval> {
    const S = this.size;
    const lanes = S + 1;
    const values = new Map(this.inputs);
    this.levers.forEach((l, j) => {
      for (const c of l.cells) values.set(c.d.cell, new Float64Array(lanes).fill(value(c, k[j]!)));
    });
    const res = await this.run.evaluateBatch({ size: lanes, values });
    this.lanes += lanes;
    if (res.failed[S] === 1) throw res.errors.get(S) ?? new SolverError('BAD_MODEL', 'cvar_frontier: the plan lane failed');
    const out = res.values.get(this.s.output) ?? values.get(this.s.output);
    const net = new Float64Array(S);
    let plan: number;
    if (out === undefined) {
      plan = this.run.model.base.get(this.s.output);
      net.fill(plan);
    } else {
      net.set(out.subarray(0, S));
      plan = out[S]!;
    }
    let firstError: unknown;
    for (let i = 0; i < S; i++) {
      if (res.failed[i] !== 1) continue;
      this.alive[i] = 0;
      firstError ??= res.errors.get(i);
    }
    if (this.scenarios === 0) throw firstError ?? new SolverError('BAD_MODEL', 'cvar_frontier: every scenario lane failed');
    return { net, plan };
  }

  /** E[output], VaR and CVaR of the shortfall over the live scenarios. */
  risk(ev: PointEval): CvarRisk {
    const losses: number[] = [];
    let sum = 0;
    for (let i = 0; i < this.size; i++) {
      if (this.alive[i] !== 1) continue;
      losses.push(this.absolute ? -ev.net[i]! : ev.plan - ev.net[i]!);
      sum += ev.net[i]!;
    }
    const t = tailRisk(losses, this.s.alpha);
    return { expectedNet: sum / losses.length, var95: t.var, cvar95: t.cvar };
  }

  async at(k: Float64Array): Promise<Iterate> {
    const ev = await this.evaluate(k);
    return { k, ev, risk: this.risk(ev) };
  }

  /** The mix's risk with the live scenarios as they are now. */
  fresh(it: Iterate): Iterate {
    return { ...it, risk: this.risk(it.ev) };
  }

  meets(risk: CvarRisk, budget: number): boolean {
    return risk.cvar95 <= budget + budgetTol(budget);
  }

  /** The linear scenario model at `cur`: per-scenario forward (backward at the upper bound) differences. */
  async linearise(cur: Iterate): Promise<LinearScenarios> {
    const n = this.levers.length;
    const S = this.size;
    const dNet: Float64Array[] = [];
    const dPlan: number[] = [];
    for (let j = 0; j < n; j++) {
      const h0 = DEFAULTS.fdStep * this.range[j]!;
      if (h0 <= 0) {
        dNet.push(new Float64Array(S));
        dPlan.push(0);
        continue;
      }
      const h = cur.k[j]! + h0 <= this.hi[j]! ? h0 : -h0;
      const kp = Float64Array.from(cur.k);
      kp[j] = kp[j]! + h;
      const ev = await this.evaluate(kp);
      dNet.push(ev.net.map((v, i) => (v - cur.ev.net[i]!) / h));
      dPlan.push(this.absolute ? 0 : (ev.plan - cur.ev.plan) / h);
    }
    const live: number[] = [];
    for (let i = 0; i < S; i++) if (this.alive[i] === 1) live.push(i);
    const size = live.length;
    const loss0 = new Float64Array(size);
    const lossGrad = new Float64Array(size * n);
    const gainGrad = new Float64Array(n);
    let gain0 = 0;
    live.forEach((i, a) => {
      loss0[a] = (this.absolute ? 0 : cur.ev.plan) - cur.ev.net[i]!;
      gain0 += cur.ev.net[i]!;
      for (let j = 0; j < n; j++) {
        lossGrad[a * n + j] = dPlan[j]! - dNet[j]![i]!;
        gainGrad[j] = gainGrad[j]! + dNet[j]![i]!;
      }
    });
    return { n, size, centre: Float64Array.from(cur.k), loss0, lossGrad, gain0: gain0 / size, gainGrad: gainGrad.map((g) => g / size) };
  }

  /** The bounds intersected with the trust region of radius `rho` (a fraction of each range) around `k`. */
  trust(k: Float64Array, rho: number): Box {
    return {
      lo: k.map((v, j) => Math.max(this.lo[j]!, v - rho * this.range[j]!)),
      hi: k.map((v, j) => Math.min(this.hi[j]!, v + rho * this.range[j]!)),
    };
  }

  /** True when `a` and `b` are the same mix up to STEP_TOL of each range. */
  same(a: Float64Array, b: Float64Array): boolean {
    for (let j = 0; j < a.length; j++) if (Math.abs(a[j]! - b[j]!) > STEP_TOL * Math.max(this.range[j]!, 1)) return false;
    return true;
  }

  subproblem(goal: Goal, restoring: boolean, lin: LinearScenarios, box: Box, start: Float64Array): Float64Array {
    const { alpha, method } = this.s;
    if (goal.kind === 'min_risk' || restoring) {
      return method === 'lp' ? minRiskLp(lin, box, alpha, start).x : minRiskPg(lin, box, alpha, start).x;
    }
    if (!Number.isFinite(goal.budget)) return maxGainBox(lin, box);
    return method === 'lp' ? maxGainLp(lin, box, alpha, goal.budget, start).x : maxGainPg(lin, box, alpha, goal.budget, start).x;
  }

  /** The farthest point of `cur → cand` (bisection) that meets the budget and raises E[output], if any. */
  async lineSearch(budget: number, cur: Iterate, cand: Float64Array): Promise<Iterate | undefined> {
    let lo = 0;
    let hi = 1;
    let best: Iterate | undefined;
    for (let i = 0; i < DEFAULTS.lineSteps; i++) {
      const t = HALF * (lo + hi);
      const it = await this.at(cur.k.map((v, j) => v + t * (cand[j]! - v)));
      if (this.meets(it.risk, budget)) {
        lo = t;
        if (it.risk.expectedNet > (best ?? cur).risk.expectedNet + GAIN_EPS * (1 + Math.abs(cur.risk.expectedNet))) best = it;
      } else hi = t;
    }
    return best;
  }

  /** Sequential linearisation toward `goal` from `start` (see the module comment). */
  async improve(goal: Goal, start: Iterate, label: string, progress: (f: number) => void): Promise<Iterate> {
    let cur = this.fresh(start);
    let rho = DEFAULTS.trustInit;
    const budget = goal.kind === 'max_gain' ? goal.budget : Infinity;
    for (let outer = 1; outer <= DEFAULTS.outerIterations; outer++) {
      const lin = await this.linearise(cur);
      cur = this.fresh(cur);
      this.outer += 1;
      const restoring = goal.kind === 'max_gain' && !this.meets(cur.risk, budget);
      const towardRisk = goal.kind === 'min_risk' || restoring;
      let next: Iterate | undefined;
      let last: Iterate | undefined;
      let cut = false;
      while (rho >= DEFAULTS.trustMin) {
        const cand = this.subproblem(goal, restoring, lin, this.trust(cur.k, rho), cur.k);
        if (this.same(cand, cur.k)) break;
        last = await this.at(cand);
        cur = this.fresh(cur);
        const better = towardRisk
          ? last.risk.cvar95 < cur.risk.cvar95 - budgetTol(cur.risk.cvar95)
          : this.meets(last.risk, budget) && last.risk.expectedNet > cur.risk.expectedNet + GAIN_EPS * (1 + Math.abs(cur.risk.expectedNet));
        if (better) {
          next = last;
          break;
        }
        if (!towardRisk && Number.isFinite(budget) && !this.meets(last.risk, budget)) {
          const found = await this.lineSearch(budget, cur, cand);
          if (found !== undefined) {
            next = found;
            last = found;
            cut = true;
            break;
          }
        }
        rho *= HALF;
      }
      const shown = last ?? cur;
      const incumbent = next ?? cur;
      this.run.trace(() => ({
        iter: this.outer,
        objective: shown.risk.expectedNet,
        bestSoFar: incumbent.risk.expectedNet,
        constraints: [
          { name: 'cvar', value: shown.risk.cvar95, limit: Number.isFinite(budget) ? budget : null },
          { name: 'var', value: shown.risk.var95, limit: null },
          { name: 'trust', value: rho, limit: null },
        ],
        samples: this.lanes,
        note: `${label}, outer ${outer}${next === undefined ? ', converged' : ''}`,
      }));
      progress(outer / DEFAULTS.outerIterations);
      if (next === undefined) break;
      const objective = (it: Iterate) => (towardRisk ? -it.risk.cvar95 : it.risk.expectedNet);
      const gain = objective(next) - objective(cur);
      const settled = !restoring && gain <= DEFAULTS.convergeTol * (1 + Math.abs(objective(cur)));
      cur = next;
      rho = cut ? rho * HALF : Math.min(DEFAULTS.trustMax, rho * GROW);
      if (settled) break;
    }
    return cur;
  }
}

// ---------------------------------------------------------------------------------------------------
// The problem
// ---------------------------------------------------------------------------------------------------

/** False for a point another beats on E[output] for no more CVaR (tolerances as the budget's). */
export function efficientFlags(points: readonly CvarRisk[]): boolean[] {
  return points.map(
    (p) =>
      !points.some(
        (q) => q.expectedNet > p.expectedNet + GAIN_EPS * (1 + Math.abs(p.expectedNet)) && q.cvar95 <= p.cvar95 + budgetTol(p.cvar95),
      ),
  );
}

/** The moves of mix `k` from the start point: each moved input at its saved value. */
export function changesOf(levers: readonly LeverIntensity[], k: ArrayLike<number>): Change[] {
  const out: Change[] = [];
  levers.forEach((l, j) => {
    for (const c of l.cells) {
      const value = savedValue(c, k[j]!);
      if (value !== c.d.value) out.push({ target: 'variable', cell: c.d.cell, value });
    }
  });
  return out;
}

interface Solved {
  readonly budget: number;
  readonly k: Float64Array;
  readonly risk: CvarRisk;
}

/** The outcome of `solved` points (risks as given) and the start point's risk. */
function outcomeOf(f: Frontier, solved: readonly Solved[], current: CvarRisk | null): SolverOutcome<'cvar_frontier'> {
  const risks = solved.map((p) => p.risk);
  const flags = efficientFlags(risks);
  const points: CvarFrontierPoint[] = solved.map((p, i) => ({
    budget: p.budget,
    mix: Object.fromEntries(f.levers.map((l, j) => [l.lever, p.k[j]!])),
    ...p.risk,
    efficient: flags[i]!,
    changes: changesOf(f.levers, p.k),
  }));
  const metrics: Record<string, number> = {
    points: points.length,
    scenarios: f.scenarios,
    evaluations: f.lanes,
    outer_iterations: f.outer,
  };
  if (points.length > 0) {
    metrics.expected_net_min = Math.min(...risks.map((r) => r.expectedNet));
    metrics.expected_net_max = Math.max(...risks.map((r) => r.expectedNet));
    metrics.cvar_min = Math.min(...risks.map((r) => r.cvar95));
    metrics.cvar_max = Math.max(...risks.map((r) => r.cvar95));
  }
  if (current !== null) {
    metrics.current_expected_net = current.expectedNet;
    metrics.current_cvar = current.cvar95;
  }
  return {
    status: 'feasible',
    changes: [],
    metrics,
    seed: f.s.seed,
    detail: { alpha: f.s.alpha, scenarios: f.scenarios, seed: f.s.seed, points, current },
  };
}

/**
 * The final outcome: every point (and the start) re-evaluated at its saved inputs (integer inputs rounded),
 * all measured over the same live scenarios.
 */
async function report(f: Frontier, solved: readonly Solved[], current: Float64Array): Promise<SolverOutcome<'cvar_frontier'>> {
  const evs: PointEval[] = [];
  for (const p of solved) evs.push(await f.evaluate(p.k, savedValue));
  const cur = await f.evaluate(current, savedValue);
  return outcomeOf(
    f,
    solved.map((p, i) => ({ ...p, risk: f.risk(evs[i]!) })),
    f.risk(cur),
  );
}

/** The `cvar_frontier` problem (registered in `PROBLEMS`). */
export const cvarFrontierProblem: ProblemSolver<'cvar_frontier'> = async (run, params) => {
  const s = settings(run, params);
  const levers = leverIntensities(run.model, params?.levers);
  const f = new Frontier(run, levers, s);
  const phases = s.points + ANCHORS;
  let done = 0;
  const phase = (label: string) => (x: number) => run.progress((done + x) / phases, label);

  const ones = new Float64Array(levers.length).fill(1);
  const current = await f.at(ones);
  const low = await f.improve({ kind: 'min_risk' }, current, 'min CVaR', phase('min CVaR'));
  done += 1;
  const high = await f.improve({ kind: 'max_gain', budget: Infinity }, current, 'max E', phase('max E'));
  done += 1;

  const first = f.fresh(low).risk.cvar95 <= f.fresh(high).risk.cvar95 ? f.fresh(low) : f.fresh(high);
  const bLo = first.risk.cvar95;
  const bHi = Math.max(bLo, f.fresh(high).risk.cvar95);
  const solved: Solved[] = [];
  const reached: Iterate[] = [];
  let prev = first;
  for (let i = 0; i < s.points; i++) {
    const budget = i === s.points - 1 ? bHi : bLo + ((bHi - bLo) * i) / (s.points - 1);
    const label = `point ${i + 1}/${s.points}`;
    const share = phase(label);
    let sol = await f.improve({ kind: 'max_gain', budget }, prev, label, (x) => share(HALF * x));
    // Second start: the farthest point toward the max-E anchor (from the min-CVaR end) within the budget. It
    // carries every lever the max-E mix uses, so a lever whose gain is flat at intensity 0 (a k² term) or
    // only pays with another can still enter, which a warm start at 0 never sees.
    if (i > 0 && i < s.points - 1) {
      const toward = await f.lineSearch(budget, first, high.k);
      if (toward !== undefined) {
        const alt = await f.improve({ kind: 'max_gain', budget }, toward, `${label} (second start)`, (x) => share(HALF + HALF * x));
        if (alt.risk.expectedNet > f.fresh(sol).risk.expectedNet) sol = alt;
      }
    }
    // An anchor within the budget that the local sweep did not reach.
    for (const anchor of [f.fresh(high), f.fresh(low)]) {
      if (f.meets(anchor.risk, budget) && anchor.risk.expectedNet > f.fresh(sol).risk.expectedNet) sol = anchor;
    }
    solved.push({ budget, k: sol.k, risk: sol.risk });
    reached.push(sol);
    prev = sol;
    done += 1;
    // A cancel returns the points so far, measured at their continuous inputs.
    run.partial(outcomeOf(f, solved.map((p, j) => ({ ...p, risk: f.fresh(reached[j]!).risk })), f.fresh(current).risk));
  }

  const outcome = await report(f, solved, ones);
  const pts = outcome.detail!.points;
  const lastPoint = pts[pts.length - 1]!;
  run.trace(
    () => ({
      iter: f.outer,
      objective: lastPoint.expectedNet,
      bestSoFar: Math.max(...pts.map((p) => p.expectedNet)),
      constraints: [{ name: 'cvar', value: lastPoint.cvar95, limit: lastPoint.budget }],
      samples: f.lanes,
      note: `frontier of ${pts.length} points`,
    }),
    true,
  );
  run.progress(1);
  return outcome;
};
