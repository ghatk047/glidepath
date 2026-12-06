/**
 * Scenario memory and decision journal (MUS-03), the pure half: which cells are the headline, what changed between two
 * runs, when an edit burst earns a new automatic run, what a restore must write, and the insights over runs and
 * changes. Reads and writes of `scenario_run` live in data-access; the server wires both. Pure: no IO, no clock (the
 * caller passes times).
 */
import type { Change } from './changeset';
import type { Outputs } from './recompute';

/** scenario_run.kind (manual migration 0016). */
export const JOURNAL_KINDS = ['save', 'solver', 'excel_import', 'publish', 'restore', 'auto'] as const;
export type JournalKind = (typeof JOURNAL_KINDS)[number];

/**
 * The output nodes whose cells make a run's headline, in display order: the cockpit's net savings, the bar, the gap
 * to it and the risk-adjusted figure. Node ids of the formula graph, not numbers; a node the tenant's model lacks is
 * simply absent from the headline. The server may override the list (`JOURNAL_HEADLINE_NODES`).
 */
export const DEFAULT_HEADLINE_NODES: readonly string[] = ['res.net', 'res.bar', 'res.gap', 'res.risk'];

/** One edit burst: a person's commits on a scenario with no gap longer than this between them (env-configurable). */
export const DEFAULT_BURST_GAP_MS = 5 * 60_000;

/** How many changed inputs a run summary names. */
export const SUMMARY_TOP = 5;

/** A run's inputs: the scenario's resolved cells as `<var>|<member>` -> value. */
export type RunInputs = Readonly<Record<string, number>>;
export type Headline = Readonly<Record<string, number>>;

export const inputKey = (variable: string, member: string): string => `${variable}|${member}`;
export function splitInputKey(key: string): { readonly var: string; readonly member: string } {
  const i = key.indexOf('|');
  return { var: key.slice(0, i), member: key.slice(i + 1) };
}

/** The snapshot a run keeps from a scenario's resolved input rows. */
export function inputsSnapshot(
  values: readonly { readonly var_key: string; readonly member_key: string; readonly value: number }[],
): RunInputs {
  const out: Record<string, number> = {};
  for (const v of values) out[inputKey(v.var_key, v.member_key)] = v.value;
  return out;
}

/** The headline cells of `outputs`: those of the nodes in `nodeIds` (cell keys `id[member]`), in node order. */
export function headlineOf(outputs: Outputs, nodeIds: readonly string[] = DEFAULT_HEADLINE_NODES): Headline {
  const out: Record<string, number> = {};
  for (const node of nodeIds) {
    const prefix = `${node}[`;
    for (const cell of Object.keys(outputs).sort()) if (cell.startsWith(prefix)) out[cell] = outputs[cell]!;
  }
  return out;
}

export interface InputDiffRow {
  readonly var: string;
  readonly member: string;
  readonly a: number | null;
  readonly b: number | null;
}

const byCode = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);

/** The cells whose value differs between `a` and `b` (or exists on one side only), by variable then member. */
export function diffInputs(a: RunInputs, b: RunInputs): InputDiffRow[] {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const rows: InputDiffRow[] = [];
  for (const k of [...keys].sort(byCode)) {
    const x = a[k] ?? null;
    const y = b[k] ?? null;
    if (x !== y) rows.push({ ...splitInputKey(k), a: x, b: y });
  }
  return rows.sort((p, q) => byCode(p.var, q.var) || byCode(p.member, q.member));
}

export interface HeadlineDeltaRow {
  readonly cell: string;
  readonly a: number | null;
  readonly b: number | null;
  /** b - a; null when a side has no value. */
  readonly delta: number | null;
}

/** Every headline cell of either side with its change (`b - a`), cells in `a`'s then `b`'s order. */
export function diffHeadline(a: Headline, b: Headline): HeadlineDeltaRow[] {
  const cells = [...Object.keys(a), ...Object.keys(b).filter((c) => !(c in a))];
  return cells.map((cell) => {
    const x = a[cell] ?? null;
    const y = b[cell] ?? null;
    return { cell, a: x, b: y, delta: x === null || y === null ? null : y - x };
  });
}

/** Headline cell changes of a run against its predecessor; only the cells that moved. Null for a first run. */
export function headlineMoves(prev: Headline | null, now: Headline): Record<string, number> | null {
  if (prev === null) return null;
  const out: Record<string, number> = {};
  for (const r of diffHeadline(prev, now)) if (r.delta !== null && r.delta !== 0) out[r.cell] = r.delta;
  return out;
}

export interface ChangedInputEntry {
  readonly var: string;
  readonly member: string;
  readonly label: string;
  readonly from: number | null;
  readonly to: number | null;
  readonly by: string | null;
}

export interface ChangedSummaryData {
  readonly count: number;
  readonly people: number;
  readonly top: readonly ChangedInputEntry[];
  readonly delta: Record<string, number> | null;
}

export interface SummarizeOptions {
  readonly prevInputs: RunInputs | null;
  readonly inputs: RunInputs;
  readonly prevHeadline: Headline | null;
  readonly headline: Headline;
  /** Registry label of a variable. */
  readonly labelOf: (variable: string) => string;
  /** Display name of whoever last changed the cell since the previous run; null when unknown. */
  readonly byOf: (variable: string, member: string) => string | null;
  readonly top?: number;
}

/** What a run changed since the scenario's previous run: counts, the biggest relative moves, and the headline delta. */
export function summarizeRun(o: SummarizeOptions): ChangedSummaryData {
  const diffs = o.prevInputs === null ? [] : diffInputs(o.prevInputs, o.inputs);
  const move = (r: InputDiffRow): number =>
    r.a === null || r.b === null ? Infinity : Math.abs(r.b - r.a) / (Math.abs(r.a) || 1);
  const ranked = [...diffs].sort((p, q) => move(q) - move(p) || byCode(p.var, q.var) || byCode(p.member, q.member));
  const named = diffs.map((d) => o.byOf(d.var, d.member));
  return {
    count: diffs.length,
    people: new Set(named.filter((n): n is string => n !== null)).size,
    top: ranked.slice(0, o.top ?? SUMMARY_TOP).map((r) => ({
      var: r.var,
      member: r.member,
      label: o.labelOf(r.var),
      from: r.a,
      to: r.b,
      by: o.byOf(r.var, r.member),
    })),
    delta: headlineMoves(o.prevHeadline, o.headline),
  };
}

// ---------------------------------------------------------------------------------------------- edit bursts

export interface AutoRunInput {
  /** When the same person last committed on this scenario before this commit; null if never. */
  readonly priorEditAt: string | null;
  readonly now: string;
  readonly gapMs: number;
  /** The person's latest run on this scenario, if any. */
  readonly latest: { readonly id: string; readonly kind: JournalKind } | null;
}

export type AutoRunAction = { readonly action: 'insert' } | { readonly action: 'update'; readonly id: string };

/**
 * One automatic run per person per scenario per edit burst, so nothing is lost without anyone clicking. A commit that
 * starts a burst (no earlier commit of theirs, or one more than `gapMs` ago) inserts a run; later commits of the
 * burst move that run to the latest state, unless the person saved a run meanwhile (then a fresh automatic run).
 */
export function autoRunAction(i: AutoRunInput): AutoRunAction {
  const prior = i.priorEditAt === null ? null : Date.parse(i.priorEditAt);
  const inBurst = prior !== null && Date.parse(i.now) - prior <= i.gapMs;
  if (inBurst && i.latest !== null && i.latest.kind === 'auto') return { action: 'update', id: i.latest.id };
  return { action: 'insert' };
}

// -------------------------------------------------------------------------------------------------- restore

/**
 * The variable changes that turn a scenario with inputs `current` into one with inputs `target`: a `set` per cell that
 * differs or is missing, an `unset` per cell only the scenario has (it inherits again). Sorted like `diffInputs`.
 */
export function restoreChanges(current: RunInputs, target: RunInputs): Change[] {
  return diffInputs(current, target).map((d) =>
    d.b === null
      ? { target: 'variable', key: d.var, member_key: d.member, op: 'unset', new_value: null }
      : { target: 'variable', key: d.var, member_key: d.member, op: 'set', new_value: d.b },
  );
}

/** '<scenario> · restored <date>' (UTC calendar date), the label of the draft a restore makes. */
export const restoredLabel = (scenarioLabel: string, at: string): string =>
  `${scenarioLabel} · restored ${at.slice(0, 10)}`;

// ------------------------------------------------------------------------------------------------- insights

/** One applied variable change, as the insights read them. */
export interface ChangeFact {
  readonly scenarioId: string | null;
  readonly var: string;
  readonly member: string;
  /** The value it was set to; null when it cleared the cell. */
  readonly to: number | null;
  readonly userId: string;
}

export interface ChallengedAssumption {
  readonly var: string;
  readonly member: string;
  readonly changes: number;
  readonly people: number;
}

/**
 * The most-challenged assumptions: cells changed most often to a value other than their default (`defaults`, by
 * `inputKey`), with how many people did. A change back to the default does not count. Most changes first, then most
 * people, then id.
 */
export function challengedAssumptions(
  changes: readonly ChangeFact[],
  defaults: RunInputs,
  top = 3,
): ChallengedAssumption[] {
  const by = new Map<string, { n: number; users: Set<string> }>();
  for (const c of changes) {
    const k = inputKey(c.var, c.member);
    if (c.to === null || c.to === defaults[k]) continue;
    const e = by.get(k) ?? { n: 0, users: new Set<string>() };
    e.n += 1;
    e.users.add(c.userId);
    by.set(k, e);
  }
  return [...by.entries()]
    .map(([k, e]) => ({ ...splitInputKey(k), changes: e.n, people: e.users.size }))
    .sort((p, q) => q.changes - p.changes || q.people - p.people || byCode(p.var, q.var) || byCode(p.member, q.member))
    .slice(0, top);
}

/** The variable-id prefix the registry gives lever inputs (`lev.L01.cut`): a lever is the first two segments. */
export const LEVER_VARIABLE_PREFIX = 'lev.';

export interface LeverGroup {
  readonly id: string;
  readonly label: string;
}

/** The levers the registry's variables define, by id order; `labelOf` names a lever from its code (`L01`). */
export function leverGroups(
  variableIds: readonly string[],
  labelOf: (code: string) => string | undefined = () => undefined,
): LeverGroup[] {
  const ids = new Set<string>();
  for (const v of variableIds) {
    if (!v.startsWith(LEVER_VARIABLE_PREFIX)) continue;
    const [prefix, code] = v.split('.');
    if (code !== undefined && v.split('.').length > 2) ids.add(`${prefix}.${code}`);
  }
  return [...ids].sort(byCode).map((id) => ({ id, label: labelOf(id.split('.')[1]!) ?? id }));
}

/** Levers none of whose variables was ever changed away from its default in any run: never switched on. */
export function unusedLevers(levers: readonly LeverGroup[], changedAwayVariables: Iterable<string>): LeverGroup[] {
  const touched = [...new Set(changedAwayVariables)];
  return levers.filter((l) => !touched.some((v) => v.startsWith(`${l.id}.`)));
}

export interface DriftRun {
  readonly scenarioId: string;
  readonly scenarioLabel: string;
  readonly at: string;
  readonly headline: Headline;
}

export interface DriftSeries {
  readonly scenarioId: string;
  readonly scenarioLabel: string;
  readonly cell: string;
  readonly points: readonly { readonly at: string; readonly value: number }[];
}

/**
 * Plan drift: the headline cell over time per scenario, oldest first. `cell` defaults to the first cell of the first
 * run that has one. Scenarios with the most runs first (at most `maxSeries`); a scenario needs two points to drift.
 */
export function planDrift(runs: readonly DriftRun[], cell?: string, maxSeries = 3): DriftSeries[] {
  const chosen = cell ?? runs.flatMap((r) => Object.keys(r.headline))[0];
  if (chosen === undefined) return [];
  const by = new Map<string, { label: string; points: { at: string; value: number }[] }>();
  for (const r of [...runs].sort((p, q) => byCode(p.at, q.at))) {
    const value = r.headline[chosen];
    if (value === undefined) continue;
    const e = by.get(r.scenarioId) ?? { label: r.scenarioLabel, points: [] };
    e.points.push({ at: r.at, value });
    by.set(r.scenarioId, e);
  }
  return [...by.entries()]
    .filter(([, e]) => e.points.length >= 2)
    .sort((p, q) => q[1].points.length - p[1].points.length || byCode(p[0], q[0]))
    .slice(0, maxSeries)
    .map(([scenarioId, e]) => ({ scenarioId, scenarioLabel: e.label, cell: chosen, points: e.points }));
}
