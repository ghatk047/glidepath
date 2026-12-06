/**
 * Study hand-off (STU-01): turns what a study measured into the lever inputs it replaces. Pure and shared by every
 * study: a later study (DEV-17, LIC-20, TEL-16, SLB-15, LOC-24) supplies its hand-off entries (the domain's study
 * registry) and its figures; this builds the changes, the rows the screen shows, and what could not be mapped.
 * It holds no business number: every target value is a figure the study measured.
 */
import type { BatchInput, BatchResult, CellKey } from '@glidepath/engine';
import type { SolverModel } from '../model';
import type { Change } from '../types';

/** A lever input a study's figure is matched to (the domain registry's `HandoffEntry`, structurally). */
export interface HandoffTarget {
  readonly id: string;
  readonly lever: string;
  readonly var: string;
  readonly target: string;
  readonly ot?: string;
  readonly member?: string;
  /** `rate`: the figure is the study's saving over what it covered (`rateFigure`), clamped to the input's range. */
  readonly mode?: 'rate';
}

/** What a study measured for one hand-off entry, in the unit of its input. */
export interface Figure {
  readonly value: number;
  /** The one-time-cost input's value, when the study measured one. */
  readonly oneTime?: number;
  /** Set when the figure was clamped to the input's range (`rateFigure`). */
  readonly capped?: 'max' | 'min' | null;
  /** The study has nothing to say about this input: the row is shown as kept and nothing is written. */
  readonly kept?: boolean;
}

/** What the model holds now for an input: tier 2 reads it from the scenario. */
export type Current = (variable: string, member: string) => number | undefined;

export interface HandoffRow {
  readonly lever: string;
  readonly var: string;
  readonly member: string;
  readonly from: number;
  readonly to: number;
  readonly capped: 'max' | 'min' | null;
  readonly kept: boolean;
}

export interface Handoff {
  readonly changes: readonly Change[];
  readonly rows: readonly HandoffRow[];
  /** Entries the study measured nothing for (their ids), or whose input the model does not have. */
  readonly unmapped: readonly string[];
  readonly warnings: readonly string[];
}

/** Relative closeness at which two figures are the same input value (a numeric tolerance, not a business number). */
const SAME_REL = 1e-9;
const same = (a: number, b: number): boolean => Math.abs(a - b) <= SAME_REL * Math.max(1, Math.abs(a), Math.abs(b));

/**
 * One change per input whose figure differs from the model's now; inputs already at the figure are left out (a repeated
 * apply is then a no-op). A non-finite figure is a warning, never a change.
 */
export function buildHandoff(entries: readonly HandoffTarget[], figures: Readonly<Record<string, Figure>>, current: Current): Handoff {
  const changes: Change[] = [];
  const rows: HandoffRow[] = [];
  const unmapped: string[] = [];
  const warnings: string[] = [];
  const set = (lever: string, variable: string, member: string, to: number, id: string, capped: 'max' | 'min' | null = null, kept = false): void => {
    const from = current(variable, member);
    if (from === undefined) {
      unmapped.push(id);
      return;
    }
    if (!kept && !Number.isFinite(to)) {
      warnings.push(`${id}: not a number`);
      return;
    }
    if (kept) {
      rows.push({ lever, var: variable, member, from, to: from, capped: null, kept: true });
      return;
    }
    if (same(from, to)) return;
    changes.push({ target: 'variable', cell: `${variable}[${member}]` as CellKey, value: to });
    rows.push({ lever, var: variable, member, from, to, capped, kept: false });
  };
  for (const e of entries) {
    const f = figures[e.id];
    if (f === undefined) {
      unmapped.push(e.id);
      continue;
    }
    const member = e.member ?? e.lever;
    set(e.lever, e.var, member, f.value, e.id, f.capped ?? null, f.kept === true);
    if (e.ot !== undefined && f.oneTime !== undefined && f.kept !== true) set(e.lever, e.ot, member, f.oneTime, `${e.id}.ot`);
  }
  return { changes, rows, unmapped, warnings };
}

/**
 * A study's evidence for a lever's rate: its saving over the current cost of what it covered, clamped to the input's
 * registry range. `covered <= 0` is a warning, never a figure.
 */
export function rateFigure(saving: number, covered: number, range: readonly [number, number]): { value: number; capped: 'max' | 'min' | null } | { warning: string } {
  if (!(covered > 0) || !Number.isFinite(saving)) return { warning: 'the study covers no spend: no rate to set' };
  const raw = saving / covered;
  if (raw > range[1]) return { value: range[1], capped: 'max' };
  if (raw < range[0]) return { value: range[0], capped: 'min' };
  return { value: raw, capped: null };
}

/** What a run needs to price a hand-off: the engine from the start point and the model's variables. */
export interface PriceRun {
  readonly model: Pick<SolverModel, 'base' | 'bundle'>;
  evaluateBatch(input: BatchInput): Promise<BatchResult>;
}

export interface PricedRow extends HandoffRow {
  readonly rate: boolean;
  readonly rr: { from: number; to: number } | null;
}
export interface Priced {
  readonly rows: readonly PricedRow[];
  readonly net: { from: number; to: number } | null;
  /** Sum of the levers' run-rates before the write ($M), once per lever. */
  readonly assumed: number | null;
}

/** Every row of a hand-off with its input's kind and its lever's run-rate before and after, and `res.net` before and after (one lane). */
export async function priceHandoff(run: PriceRun, changes: readonly Change[], rows: readonly HandoffRow[]): Promise<Priced> {
  const rrCell = (l: string): CellKey => `lev.rr[${l}]` as CellKey;
  const lanes = new Map<CellKey, Float64Array>();
  for (const c of changes) if (c.target === 'variable') lanes.set(c.cell as CellKey, Float64Array.of(c.value as number));
  // Nothing to change: every cell is the start point's (no engine pass needed).
  const batch = lanes.size === 0 ? { values: new Map<CellKey, Float64Array>(), errors: new Map<number, Error>() } : await run.evaluateBatch({ size: 1, values: lanes });
  for (const err of batch.errors.values()) throw err;
  const base = (cell: CellKey): number | undefined => (run.model.base.has(cell) ? run.model.base.get(cell) : undefined);
  // A cell no change reaches is not in the batch: it equals the start point.
  const read = (cell: CellKey): number | undefined => batch.values.get(cell)?.[0] ?? base(cell);
  const net = base('res.net' as CellKey) !== undefined && read('res.net' as CellKey) !== undefined ? { from: base('res.net' as CellKey)!, to: read('res.net' as CellKey)! } : null;
  const rrOf = (l: string): { from: number; to: number } | null => {
    const f = base(rrCell(l));
    const t = read(rrCell(l));
    return f === undefined || t === undefined ? null : { from: f, to: t };
  };
  const priced = rows.map((r) => ({
    ...r,
    rate: (run.model.bundle.variables.find((v) => v.id === r.var)?.unit ?? '').startsWith('%'),
    rr: rrOf(r.lever),
  }));
  const seen = new Set<string>();
  let assumed = 0;
  for (const r of priced) {
    if (seen.has(r.lever) || r.rr === null) continue;
    seen.add(r.lever);
    assumed += r.rr.from;
  }
  return { rows: priced, net, assumed: priced.length === 0 ? null : assumed };
}
