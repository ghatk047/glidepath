/**
 * WHY-01: `why_not`. The user asks of a chosen plan "why not this instead?": a lever on or to 80 %, a lever kept
 * off, a start month. Tier 2 re-runs the same problem (same spec, same seed) with those decisions pinned and says
 * what the alternative costs against the original: the headline figures, the limit it breaks if it breaks one, and
 * the other decisions the solver moved to make up for it. Works for every problem whose result is a plan
 * (`WHY_NOT_PROBLEMS`) and every tenant: labels come from the registry and the tenant's members, values are
 * formatted per variable unit, the words are `copy.ts`.
 */
import type { CellKey, Change as EngineChange } from '@glidepath/engine';
import type { VariableDef } from '@glidepath/spec';
import { DECISION_SET_IDS, decisionSet, isHeld } from '../decision-sets';
import { SolverCancelled, SolverError } from '../errors';
import type { SolverModel } from '../model';
import { runSolver, type ProblemSolver } from '../run';
import type {
  Change,
  ForcedDecision,
  SolverResult,
  SolverSpec,
  WhyNotOriginal,
  WhyNotParams,
  WhyNotProblemId,
  WhyNotRow,
  WhyNotShift,
} from '../types';
import { WHY_NOT_PROBLEMS } from '../types';
import { BREACH, CLAUSE_LIMIT, COPY, PERCENT, FLAT_EPS, HEADLINES, SHIFT_LIMIT, SHIFT_MIN_SHARE, SHIFT_NAMED, fill } from './copy';
import { formatDelta, formatValue, magnitude } from './format';

const LEVER_DIM = 'lever';
const LEVER_OF = /^lev\.([^.]+)\./;
const START = DECISION_SET_IDS.lever_timing[0];
/** A share (unit `%`) must move by at least this fraction to count (half a point). */
const MIN_SHARE_MOVE = 0.005;
/** Progress shares: the original run (when needed), then the alternative. */
const ORIGINAL_SHARE = 0.4;

const bad = (message: string): SolverError => new SolverError('BAD_PARAMS', `why_not: ${message}`);
const engineCell = (cell: string): string => cell.replace(/\[\]$/, '');
const idOf = (cell: string): string => {
  const i = cell.indexOf('[');
  return i < 0 ? cell : cell.slice(0, i);
};
const membersOfCell = (cell: string): string[] => {
  const i = cell.indexOf('[');
  return i < 0 ? [] : cell.slice(i + 1, -1).split(',');
};
const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);

/** Labels and registry facts of a model. */
class Names {
  private readonly vars: ReadonlyMap<string, VariableDef>;
  constructor(private readonly model: SolverModel) {
    this.vars = new Map(model.bundle.variables.map((v) => [v.id, v as VariableDef]));
  }
  variable(cell: string): VariableDef | undefined {
    return this.vars.get(idOf(cell));
  }
  memberLabel(dim: string, id: string): string {
    const label = this.model.members[dim]?.find((m) => m.id === id)?.label;
    return typeof label === 'string' && label !== '' ? label : id;
  }
  /** The lever a cell belongs to (`lev.L03.pct` or `lev.start[L03]`). */
  lever(cell: string): string | undefined {
    const byId = LEVER_OF.exec(idOf(cell))?.[1];
    if (byId !== undefined) return byId;
    const v = this.variable(cell);
    const at = v?.dims.indexOf(LEVER_DIM) ?? -1;
    return at < 0 ? undefined : membersOfCell(cell)[at];
  }
  leverLabel(lever: string): string {
    return this.memberLabel(LEVER_DIM, lever);
  }
  /** One line: the lever, else the registry label with its members. */
  label(cell: string): string {
    const lever = this.lever(cell);
    if (lever !== undefined) return this.leverLabel(lever);
    const v = this.variable(cell);
    const ms = membersOfCell(cell).map((m, i) => this.memberLabel(v?.dims[i] ?? '', m));
    return [v?.label ?? idOf(cell), ...ms].join(' · ');
  }
  unit(cell: string): string {
    return this.variable(cell)?.unit ?? '';
  }
}

interface Pin {
  readonly cell: CellKey;
  readonly value: number;
}

interface Forced {
  readonly kind: 'cell' | 'lever';
  readonly key: string;
  readonly label: string;
  readonly from: number;
  readonly to: number;
  readonly text: string;
  readonly pins: readonly Pin[];
}

const roundFor = (v: VariableDef | undefined, x: number): number => (v?.type === 'int' || v?.type === 'bool' ? Math.round(x) : x);

/** Where a lever sits in its decision range, 0..1, averaged over its inputs that have a range. */
function leverLevel(model: SolverModel, lever: string, valueOf: (cell: CellKey) => number): number | undefined {
  let sum = 0;
  let n = 0;
  for (const d of decisionSet(model, 'lever_intensity')) {
    if (LEVER_OF.exec(d.id)?.[1] !== lever) continue;
    const floor = d.min ?? d.lo;
    if (!(d.hi > floor)) continue;
    sum += Math.min(1, Math.max(0, (valueOf(d.cell) - floor) / (d.hi - floor)));
    n += 1;
  }
  return n === 0 ? undefined : sum / n;
}

function resolveForced(model: SolverModel, names: Names, forced: readonly ForcedDecision[]): Forced[] {
  if (forced.length === 0) throw bad('forced: name at least one decision');
  const out: Forced[] = [];
  const seen = new Set<string>();
  for (const f of forced) {
    if (f.kind === 'lever') {
      if (!Number.isFinite(f.level) || f.level < 0 || f.level > 1) throw bad(`level ${String(f.level)} is not in [0, 1]`);
      const cells = decisionSet(model, 'lever_intensity').filter((d) => LEVER_OF.exec(d.id)?.[1] === f.lever);
      if (cells.length === 0) throw bad(`${f.lever} is not a lever with lever-intensity inputs`);
      const pins = cells.map((d) => {
        const floor = d.min ?? d.lo;
        const v = model.bundle.variables.find((x) => x.id === d.id);
        return { cell: d.cell, value: roundFor(v as VariableDef, floor + f.level * (d.hi - floor)) };
      });
      const what = names.leverLabel(f.lever);
      const level = formatValue('%', f.level);
      out.push({
        kind: 'lever',
        key: f.lever,
        label: what,
        from: leverLevel(model, f.lever, (c) => model.base.get(c)) ?? 0,
        to: f.level,
        text: f.level === 0 ? fill(COPY.lever_off, { what }) : fill(COPY.lever_level, { what, value: level }),
        pins,
      });
    } else {
      const cell = engineCell(f.cell);
      const v = names.variable(cell);
      if (v === undefined || !model.base.has(cell)) throw bad(`${cell} is not an input of the model`);
      if (isHeld(v)) throw new SolverError('ILLEGAL_MOVE', `why_not may not force ${cell} (${v.kind}: held fixed)`);
      if (!Number.isFinite(f.value)) throw bad(`value of ${cell} is not a number`);
      const value = roundFor(v, f.value);
      if ((v.min !== null && value < v.min) || (v.max !== null && value > v.max)) {
        throw bad(`${value} is outside the range of ${cell}`);
      }
      const what = names.label(cell);
      const timing = idOf(cell) === START;
      out.push({
        kind: 'cell',
        key: cell,
        label: what,
        from: model.base.get(cell),
        to: value,
        text: fill(timing ? COPY.start_in : COPY.cell_set, { what, value: formatValue(v.unit, value) }),
        pins: [{ cell, value }],
      });
    }
    const last = out[out.length - 1]!;
    for (const p of last.pins) {
      if (seen.has(p.cell)) throw bad(`${p.cell} is forced twice`);
      seen.add(p.cell);
    }
  }
  return out;
}

/** The model with `pins` forced: its start point holds the values and no decision set can move them. */
export function pinModel(model: SolverModel, pins: readonly Pin[]): SolverModel {
  const moves = pins.filter((p) => model.base.get(p.cell) !== p.value);
  const base = moves.length === 0 ? model.base : model.compiled.rerun(model.base, moves.map((p) => ({ target: 'variable', cell: p.cell, value: p.value }) as EngineChange));
  return { ...model, base, pins: new Map([...(model.pins ?? []), ...pins.map((p): [CellKey, number] => [p.cell, p.value])]) };
}

const valueMap = (changes: readonly Change[]): Map<CellKey, number> => new Map(changes.map((c) => [c.cell, c.value]));

function headlineRows(orig: Readonly<Record<string, number>>, alt: Readonly<Record<string, number>>): WhyNotRow[] {
  const rows: WhyNotRow[] = [];
  for (const h of HEADLINES) {
    const key = h.keys.find((k) => k in orig || k in alt);
    const o = key === undefined ? undefined : orig[key];
    const a = key === undefined ? undefined : alt[key];
    if (o === undefined && a === undefined) continue;
    const delta = o !== undefined && a !== undefined ? a - o : null;
    rows.push({
      id: h.id,
      label: h.label,
      unit: h.unit,
      original: o ?? null,
      alternative: a ?? null,
      delta,
      originalText: o === undefined ? '' : formatValue(h.unit, o),
      alternativeText: a === undefined ? '' : formatValue(h.unit, a),
      deltaText: delta === null ? '' : formatDelta(h.unit, delta),
    });
  }
  return rows;
}

const material = (unit: string, d: number | null): d is number =>
  d !== null && (unit === '%' ? Math.abs(d) >= MIN_SHARE_MOVE : Math.abs(d) >= FLAT_EPS);

/** The other decisions that moved most between the two plans, one per lever (or variable), largest first. */
function shiftsOf(
  model: SolverModel,
  names: Names,
  pinned: ReadonlySet<CellKey>,
  orig: ReadonlyMap<CellKey, number>,
  alt: ReadonlyMap<CellKey, number>,
): { shift: WhyNotShift; norm: number; owner: string }[] {
  const best = new Map<string, { shift: WhyNotShift; norm: number; owner: string }>();
  for (const cell of new Set([...orig.keys(), ...alt.keys()])) {
    if (pinned.has(cell)) continue;
    const from = orig.get(cell) ?? model.base.get(cell);
    const to = alt.get(cell) ?? model.base.get(cell);
    if (from === to) continue;
    const v = names.variable(cell);
    const range = v?.min != null && v.max != null && v.max > v.min ? v.max - v.min : Math.max(Math.abs(from), Math.abs(to), 1);
    const norm = (to - from) / range;
    if (Math.abs(norm) < SHIFT_MIN_SHARE) continue;
    const owner = names.lever(cell) ?? cell;
    const unit = names.unit(cell);
    const prev = best.get(owner);
    if (prev === undefined || Math.abs(norm) > Math.abs(prev.norm)) {
      best.set(owner, {
        norm,
        owner,
        shift: { cell, label: names.label(cell), from, to, fromText: formatValue(unit, from), toText: formatValue(unit, to) },
      });
    }
  }
  return [...best.values()].sort((a, b) => Math.abs(b.norm) - Math.abs(a.norm)).slice(0, SHIFT_LIMIT);
}

/** The limit a plan breaks, as a phrase of `BREACH`. */
function breachOf(base: WhyNotParams['base'], alt: SolverResult): string {
  const m = alt.metrics;
  if (base.problem === 'robust_plan') return BREACH.bar!;
  if (base.problem === 'wave_plan') {
    const q = alt.detail !== undefined && 'quarters' in alt.detail ? alt.detail.quarters.find((x) => (x.cap !== null && x.oneTime > x.cap) || (x.launchCap !== null && x.launches > x.launchCap)) : undefined;
    if (q !== undefined) return q.cap !== null && q.oneTime > q.cap ? BREACH.quarterly_one_time! : BREACH.launches!;
    return BREACH.limits!;
  }
  const cap = base.params.constraints?.find((c) => c.id === 'one_time_cap');
  if (cap !== undefined && 'value' in cap && (m['res.tot_ot_it'] ?? m['res.tot_ot_all'] ?? 0) > cap.value) return BREACH.one_time_cap!;
  if (m['res.net'] !== undefined && m['res.bar'] !== undefined && m['res.net'] < m['res.bar']) return BREACH.total!;
  return BREACH.limits!;
}

function sentenceOf(
  forced: readonly Forced[],
  rows: readonly WhyNotRow[],
  shifts: readonly WhyNotShift[],
  shiftNorms: ReadonlyMap<string, number>,
  names: Names,
): string {
  const head = forced.map((f, i) => (i === 0 ? f.text : lower(f.text))).join(COPY.and);
  const clauses: string[] = [];
  const net = rows.find((r) => r.id === 'net');
  if (net !== undefined && material(net.unit, net.delta)) {
    const amount = formatValue(net.unit, Math.abs(net.delta)).replace(/^-/, '');
    clauses.push(`${net.delta < 0 ? COPY.costs : COPY.gains} ${amount}${fill(COPY.of, { noun: HEADLINES.find((h) => h.id === 'net')!.noun })}`);
  }
  for (const r of rows) {
    if (r.id === 'net' || !material(r.unit, r.delta)) continue;
    const h = HEADLINES.find((x) => x.id === r.id)!;
    const amount = r.unit === '%' ? `${magnitude(r.delta * PERCENT)} pts` : formatValue(r.unit, Math.abs(r.delta));
    clauses.push(fill(r.delta > 0 ? COPY.raises : COPY.cuts, { noun: h.noun, amount }));
    if (clauses.length >= CLAUSE_LIMIT) break;
  }
  const body = clauses.length === 0 ? COPY.no_change : clauses.length === 1 ? clauses[0]! : `${clauses.slice(0, -1).join(', ')}${COPY.and}${clauses[clauses.length - 1]!}`;
  const parts = shifts.slice(0, SHIFT_NAMED).map((s) => {
    const norm = shiftNorms.get(s.cell) ?? 0;
    const what = names.label(s.cell);
    if (idOf(s.cell) === START) return fill(norm > 0 ? COPY.later : COPY.earlier, { what });
    return fill(norm > 0 ? COPY.up : COPY.down, { what });
  });
  const tail = parts.length === 0 ? '' : `; ${fill(COPY.compensates, { parts: parts.join(COPY.and) })}`;
  return `${head} ${body}${tail}.`;
}

/** The `why_not` problem (registered in `PROBLEMS`). */
export const whyNotProblem: ProblemSolver<'why_not'> = async (run, params) => {
  const baseSpec = params?.base;
  if (baseSpec === undefined || !(WHY_NOT_PROBLEMS as readonly string[]).includes(baseSpec.problem)) {
    throw bad(`base must be one of ${WHY_NOT_PROBLEMS.join(', ')}`);
  }
  const model = run.model;
  const names = new Names(model);
  const forced = resolveForced(model, names, params.forced ?? []);
  const pins = forced.flatMap((f) => f.pins);
  const pinnedCells = new Set(pins.map((p) => p.cell));
  const inner = baseSpec.problem as WhyNotProblemId;
  const opts = run.innerOptions;
  const share = (from: number, to: number) => (x: number, note?: string) => run.progress(from + (to - from) * x, note);

  let original: WhyNotOriginal | SolverResult;
  if (params.original !== undefined) {
    original = params.original;
    run.progress(ORIGINAL_SHARE);
  } else {
    original = (await runSolver(model, baseSpec as SolverSpec, { ...opts, progress: share(0, ORIGINAL_SHARE) })) as SolverResult;
    if (original.status === 'cancelled') throw new SolverCancelled();
  }
  const alt = (await runSolver(pinModel(model, pins), baseSpec as SolverSpec, {
    ...opts,
    progress: share(ORIGINAL_SHARE, 1),
  })) as SolverResult;
  if (alt.status === 'cancelled') throw new SolverCancelled();

  // The alternative as moves from the start point: the forced values, then whatever the re-run moved.
  const altMoves = new Map<CellKey, number>();
  for (const p of pins) if (model.base.get(p.cell) !== p.value) altMoves.set(p.cell, p.value);
  for (const c of alt.changes) altMoves.set(c.cell, c.value);
  const changes: Change[] = [...altMoves].map(([cell, value]) => ({ target: 'variable', cell, value }) as Change);

  const rows = headlineRows(original.metrics, alt.metrics);
  const shiftRows = shiftsOf(model, names, pinnedCells, valueMap(original.changes), altMoves);
  const shifts = shiftRows.map((s) => s.shift);
  const norms = new Map(shiftRows.map((s) => [s.shift.cell, s.norm]));

  const possible = !(alt.status === 'infeasible' && original.status !== 'infeasible');
  const breach = possible ? null : breachOf(baseSpec, alt);
  const what = forced.map((f, i) => (i === 0 ? f.label : lower(f.label))).join(COPY.and);
  const sentence = possible
    ? sentenceOf(forced, rows, shifts, norms, names)
    : fill(breach === BREACH.limits ? COPY.not_possible_all : COPY.not_possible, { what, limit: breach ?? '' });

  const metrics: Record<string, number> = {};
  for (const r of rows) {
    if (r.alternative !== null) metrics[r.id] = r.alternative;
    if (r.original !== null) metrics[`${r.id}_original`] = r.original;
    if (r.delta !== null) metrics[`${r.id}_delta`] = r.delta;
  }
  run.progress(1);
  return {
    status: possible ? alt.status : 'infeasible',
    changes,
    metrics,
    ...(alt.diagnostics.seed === undefined ? {} : { seed: alt.diagnostics.seed }),
    detail: {
      inner,
      possible,
      breach,
      forced: forced.map((f) => ({ kind: f.kind, key: f.key, label: f.label, from: f.from, to: f.to, text: f.text })),
      rows,
      shifts,
      sentence,
    },
  };
};

