import type { BundleResponse, JournalRun } from '@glidepath/api-contract';
import { formatFor } from '../../bind';

/** `2026-12-04T10:04:00.000Z` as `2026-12-04 10:04` (UTC; the clock part only when asked). */
export const stamp = (iso: string): string => `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;

/** The node id of a cell key: `res.net[]` is `res.net`. */
export const nodeOfCell = (cell: string): string => (cell.indexOf('[') < 0 ? cell : cell.slice(0, cell.indexOf('[')));

/** Display of a headline cell by the unit of its node in the bundle (tier 2's registry); a plain number when unknown. */
export function cellFormatter(bundle: BundleResponse | undefined, cell: string, signed = false): (v: number) => string {
  const node = bundle?.nodes.find((n) => n.id === nodeOfCell(cell));
  const show = formatFor(undefined, node?.unit);
  return signed ? (v) => (v > 0 ? `+${show(v)}` : show(v)) : show;
}

/** Display of an input value by the variable's unit, step and percent scale. */
export function inputFormatter(bundle: BundleResponse | undefined, variable: string): (v: number | null) => string {
  const def = bundle?.variables.find((v) => v.id === variable);
  const show = formatFor(undefined, def?.unit, def?.step, def?.percentScale ?? null);
  return (v) => (v === null ? '—' : show(v));
}

/** The headline cell a run chip leads with: the first cell tier 2 sent (node order). */
export const leadCell = (run: JournalRun): string | null => Object.keys(run.headline)[0] ?? null;
