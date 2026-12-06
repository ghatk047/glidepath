/**
 * The default stress families of the target confidence test (CNF-01), read from `stress-priors.json`: data, not
 * code. Each is a triangular prior (min ≤ mode ≤ max) on a common shock; `resolvePriors` applies a run's edits.
 */
import { SolverError } from '../errors';
import type { StressPrior, StressPriorEdit } from '../types';
import data from './stress-priors.json';

export const STRESS_PRIORS: readonly StressPrior[] = data.families as readonly StressPrior[];

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** The families with a run's edits applied; checks ids and that min ≤ mode ≤ max holds for every family. */
export function resolvePriors(edits: Readonly<Record<string, StressPriorEdit>> | undefined, defaults: readonly StressPrior[] = STRESS_PRIORS): StressPrior[] {
  for (const id of Object.keys(edits ?? {})) {
    if (!defaults.some((p) => p.id === id)) throw new SolverError('BAD_PARAMS', `confidence: unknown stress family ${id}`);
  }
  return defaults.map((p) => {
    const e = edits?.[p.id];
    const next = { ...p, min: e?.min ?? p.min, mode: e?.mode ?? p.mode, max: e?.max ?? p.max };
    if (![next.min, next.mode, next.max].every(finite) || !(next.min <= next.mode && next.mode <= next.max)) {
      throw new SolverError('BAD_PARAMS', `confidence: ${p.id} needs min ≤ mode ≤ max`);
    }
    return next;
  });
}
