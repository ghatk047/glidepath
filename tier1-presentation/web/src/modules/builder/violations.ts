import type { Violation } from '@glidepath/api-contract';

/**
 * Where a violation belongs on screen. Tier 2 puts the recipe path first in a violation's `cells` as a
 * pseudo cell: `recipe.leverIntensities[L01]`, `recipe.inputOverrides[2]`, `recipe.phasingShiftMonths[]`,
 * `recipe.name[]`. Anything else (a rule on cells no recipe part set) goes to the general strip.
 */
export interface PlacedViolations {
  levers: Record<string, Violation[]>;
  /** By override row id (the index is read against the recipe that was sent). */
  overrides: Record<number, Violation[]>;
  phasing: Violation[];
  name: Violation[];
  general: Violation[];
}

const PSEUDO = /^recipe\.([A-Za-z]+)\[([^\]]*)\]$/;

export function placeViolations(
  violations: readonly Violation[],
  sentRowIds: readonly number[],
): PlacedViolations {
  const out: PlacedViolations = { levers: {}, overrides: {}, phasing: [], name: [], general: [] };
  for (const v of violations) {
    const m = PSEUDO.exec(String(v.cells[0] ?? ''));
    const part = m?.[1];
    const key = m?.[2] ?? '';
    if (part === 'leverIntensities' && key) (out.levers[key] ??= []).push(v);
    else if (part === 'inputOverrides' && /^\d+$/.test(key) && sentRowIds[Number(key)] !== undefined)
      (out.overrides[sentRowIds[Number(key)]!] ??= []).push(v);
    else if (part === 'phasingShiftMonths') out.phasing.push(v);
    else if (part === 'name') out.name.push(v);
    else out.general.push(v);
  }
  return out;
}

/** The worst severity of a list, for the control's tone. */
export const toneOf = (list: readonly Violation[] | undefined): 'error' | 'warning' | undefined =>
  !list || list.length === 0 ? undefined : list.some((v) => v.severity === 'error') ? 'error' : 'warning';
