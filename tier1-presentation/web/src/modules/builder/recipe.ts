import type { BundleResponse, ScenarioRecipe } from '@glidepath/api-contract';
import { INTENSITY } from './params';

/**
 * What the recipe controls hold, before it is a contract `ScenarioRecipe`. Values are as the user set
 * them (intensity in x, months, override values in the variable's model units); nothing is computed.
 */
export interface OverrideRow {
  /** Stable row id (the recipe's `inputOverrides` index changes when a row is removed). */
  readonly id: number;
  readonly var: string;
  /** `''` for a scalar variable. */
  readonly member: string;
  readonly value: number;
}

export interface RecipeDraft {
  readonly base: string | null;
  readonly name: string;
  /** Levers moved off the base (1); a lever back at 1 is dropped, so tier 2 keeps the base's values. */
  readonly levers: Readonly<Record<string, number>>;
  readonly shift: number;
  readonly overrides: readonly OverrideRow[];
  readonly nextRow: number;
}

export const emptyDraft = (base: string | null): RecipeDraft => ({
  base,
  name: '',
  levers: {},
  shift: 0,
  overrides: [],
  nextRow: 1,
});

export type RecipeAction =
  | { type: 'base'; base: string }
  | { type: 'name'; name: string }
  | { type: 'lever'; lever: string; k: number }
  | { type: 'shift'; months: number }
  | { type: 'add'; var: string; member: string; value: number }
  | { type: 'override'; id: number; member?: string; value?: number }
  | { type: 'remove'; id: number }
  | { type: 'restart'; base: string }
  | { type: 'reset' };

export function recipeReducer(d: RecipeDraft, a: RecipeAction): RecipeDraft {
  switch (a.type) {
    case 'base':
      return { ...d, base: a.base };
    case 'name':
      return { ...d, name: a.name };
    case 'lever': {
      const rest = Object.fromEntries(Object.entries(d.levers).filter(([k]) => k !== a.lever));
      return { ...d, levers: a.k === INTENSITY.base ? rest : { ...rest, [a.lever]: a.k } };
    }
    case 'shift':
      return { ...d, shift: a.months };
    case 'add':
      return {
        ...d,
        overrides: [...d.overrides, { id: d.nextRow, var: a.var, member: a.member, value: a.value }],
        nextRow: d.nextRow + 1,
      };
    case 'override':
      return {
        ...d,
        overrides: d.overrides.map((o) =>
          o.id === a.id
            ? { ...o, ...(a.member === undefined ? {} : { member: a.member }), ...(a.value === undefined ? {} : { value: a.value }) }
            : o,
        ),
      };
    case 'remove':
      return { ...d, overrides: d.overrides.filter((o) => o.id !== a.id) };
    case 'restart':
      return emptyDraft(a.base);
    case 'reset':
      return { ...emptyDraft(d.base), name: d.name };
  }
}

/** The recipe tier 2 receives (`name` only when typed); `null` until a base is picked. */
export function toRecipe(d: RecipeDraft): Omit<ScenarioRecipe, 'name'> & { name?: string } | null {
  if (d.base === null) return null;
  const name = d.name.trim();
  return {
    baseScenarioId: d.base as ScenarioRecipe['baseScenarioId'],
    ...(name ? { name } : {}),
    leverIntensities: d.levers as ScenarioRecipe['leverIntensities'],
    inputOverrides: d.overrides.map((o) => ({
      var: o.var as ScenarioRecipe['inputOverrides'][number]['var'],
      ...(o.member === '' ? {} : { member: o.member as NonNullable<ScenarioRecipe['inputOverrides'][number]['member']> }),
      value: o.value,
    })),
    phasingShiftMonths: d.shift,
  };
}

/**
 * Levers that get an intensity slider: those with intensity inputs in the bundle, the scalar,
 * scenario-varying `decision` variables `lev.<lever>.*` (the solvers' `lever_intensity` set, which tier 2
 * scales). A lever without one would make tier 2 refuse the whole preview, so it gets no slider. This is a
 * structural filter on the bundle's definitions, not a computation.
 */
export function leversWithIntensity(
  levers: readonly { key: string; label: string }[],
  variables: BundleResponse['variables'] | undefined,
): { key: string; label: string }[] {
  if (!variables) return [];
  const has = new Set<string>();
  for (const v of variables) {
    if (v.kind !== 'decision' || v.dims.length > 0 || !v.scenarioVaries) continue;
    const m = /^lev\.([^.]+)\./.exec(v.id);
    if (m) has.add(m[1]!);
  }
  return levers.filter((l) => has.has(l.key));
}
