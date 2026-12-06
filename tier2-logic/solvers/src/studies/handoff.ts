/**
 * Study hand-off (STU-01): turns what a study measured into the lever inputs it replaces. Pure and shared by every
 * study: a later study (DEV-17, LIC-20, TEL-16, SLB-15, LOC-24) supplies its hand-off entries (the domain's study
 * registry) and its figures; this builds the changes, the rows the screen shows, and what could not be mapped.
 * It holds no business number: every target value is a figure the study measured.
 */
import type { CellKey } from '@glidepath/engine';
import type { Change } from '../types';

/** A lever input a study's figure is matched to (the domain registry's `HandoffEntry`, structurally). */
export interface HandoffTarget {
  readonly id: string;
  readonly lever: string;
  readonly var: string;
  readonly target: string;
  readonly ot?: string;
  readonly member?: string;
}

/** What a study measured for one hand-off entry, in the unit of its input. */
export interface Figure {
  readonly value: number;
  /** The one-time-cost input's value, when the study measured one. */
  readonly oneTime?: number;
}

/** What the model holds now for an input: tier 2 reads it from the scenario. */
export type Current = (variable: string, member: string) => number | undefined;

export interface HandoffRow {
  readonly lever: string;
  readonly var: string;
  readonly member: string;
  readonly from: number;
  readonly to: number;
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
  const set = (lever: string, variable: string, member: string, to: number, id: string): void => {
    const from = current(variable, member);
    if (from === undefined) {
      unmapped.push(id);
      return;
    }
    if (!Number.isFinite(to)) {
      warnings.push(`${id}: not a number`);
      return;
    }
    if (same(from, to)) return;
    changes.push({ target: 'variable', cell: `${variable}[${member}]` as CellKey, value: to });
    rows.push({ lever, var: variable, member, from, to });
  };
  for (const e of entries) {
    const f = figures[e.id];
    if (f === undefined) {
      unmapped.push(e.id);
      continue;
    }
    const member = e.member ?? e.lever;
    set(e.lever, e.var, member, f.value, e.id);
    if (e.ot !== undefined && f.oneTime !== undefined) set(e.lever, e.ot, member, f.oneTime, `${e.id}.ot`);
  }
  return { changes, rows, unmapped, warnings };
}
