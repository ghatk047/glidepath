/**
 * Scenario builder (SCN-01): a recipe on top of a base scenario becomes one changeset for a new `user`
 * scenario, a child of the base, with field-level issues that point back into the recipe.
 *
 * A recipe has four parts, applied in this order (a later part wins on a cell an earlier one set):
 *
 * 1. **Lever intensities** (`lever` member → intensity, unit x). An intensity scales each of the lever's
 *    intensity inputs (`leverIntensityInputs`: the scalar, scenario-varying `decision` inputs `lev.<lever>.*`,
 *    the solvers' `lever_intensity` set) between its registry floor and the base's value:
 *    `floor + k · (base − floor)` (`leverIntensityValue`). So 1 keeps the base's values (a lever not named
 *    stays as the base has it), 0 takes the lever's inputs to their floor (it saves nothing), 0.8 is 80% of
 *    the way from the floor to the base and 1.2 goes 20% past the base. Estimates (transition costs, one-time
 *    shares) are held, so one-time costs move with the inputs they are computed from. Integer inputs round.
 * 2. **Phasing shift** (months, negative = earlier). The registry's only timing input that moves every
 *    lever is `g.head_start`, an estimate of 0–3 months of work already done before the target year, which
 *    cannot express a later start; so the shift moves each lever's start month `lev.start[lever]` by the
 *    same number of months instead, saturating at the registry bounds (as `lev.eff_start` floors at
 *    January): a lever that already starts in month 1 stays there when the plan moves earlier. A saturated
 *    lever is reported as a VR04 warning on `phasingShiftMonths`.
 * 3. **Input overrides** (variable id + member key + value): set as given, last, so they win over 1 and 2.
 *
 * Validation (`buildScenarioChangeset(...).issues`, each with the recipe path it comes from):
 * - a lever, variable or member the tenant does not have, a member key of the wrong arity, an input set
 *   twice: `rule: null` errors (the recipe names something that is not there);
 * - registry bounds: a value the recipe sets outside its variable's min/max is a VR04 **error**, unlike
 *   the write path's VR04 warning (the `ui` origin would clamp it silently). A base that already holds a
 *   value past a bound (some seed presets do) keeps it: the recipe may not move a cell further out than the
 *   base has it. VR04 on cells the recipe does not set stays the base's warning;
 * - the input rules (VR01–VR10) on the new scenario's resolved state, mapped to the first recipe part that
 *   set one of the rule's cells (`path` null when the recipe set none of them).
 *
 * Recipe paths are `leverIntensities.<lever>`, `inputOverrides.<index>`, `phasingShiftMonths` and `name`.
 * The wire `Violation` has cells, not paths, so `recipeCellKey` writes a path as a pseudo cell
 * (`recipe.leverIntensities[L01]`) the server puts first in a violation's cells.
 */
import type { MemberId, TenantMembers, VarId, VariableDef, VariableKind } from '@glidepath/spec';
import type { ApplyBundle } from '../apply';
import type { Change, ChangesetOrigin, ScenarioId } from '../changeset';
import { SCALAR_MEMBER_KEY, memberKey, splitMemberKey, type MemberKey } from '../member-key';
import type { InputState, ScenarioKind, ScenarioRow } from '../ports';
import {
  resolveInputs,
  type InputValueRow,
  type NodeOverrideRow,
  type ResolvedInput,
} from '../resolve';
import { validateInputs, type ValidationState } from '../validation';
import type { RuleId, Severity } from '../validation/catalog';
import {
  RULE_TOLERANCE,
  contextOf,
  formatList,
  formatNumber,
  memberKeyLabel,
  memberLabel,
  toCellKey,
  variableLabel,
  type RuleContext,
} from '../validation/state';
import { LEVER_DIM } from '../views/levers';

// ------------------------------------------------------------------------------------------ recipe

/** One input cell the recipe sets (contract `RecipeInputOverride`); `member` absent = a scalar. */
export interface RecipeInputOverride {
  readonly var: VarId;
  readonly member?: MemberKey;
  readonly value: number;
}

/** A scenario recipe (contract `ScenarioRecipe`); `name` may be blank while the user edits a preview. */
export interface ScenarioRecipe {
  readonly baseScenarioId: ScenarioId;
  readonly name?: string;
  /** `lever` member key → intensity (x; 1 = as the base). Levers not named keep the base's values. */
  readonly leverIntensities: Readonly<Record<MemberId, number>>;
  readonly inputOverrides: readonly RecipeInputOverride[];
  /** Months every lever start moves by (negative = earlier); 0 = as the base. */
  readonly phasingShiftMonths: number;
}

/** What a recipe is built against: the pinned model, the tenant's members and the base as stored. */
export interface RecipeContext {
  readonly bundle: ApplyBundle;
  /** The members the rules and the engine see (no sourcing dimensions). */
  readonly members: TenantMembers;
  readonly base: ScenarioRow;
  /** The base's stored inputs (`ChangesetTx.loadInputs(base.id)`). */
  readonly inputs: InputState;
}

/** Where an issue points in the recipe, or null when the recipe did not cause it. */
export type RecipePath = string;

export const RECIPE_PATHS = {
  lever: (lever: MemberId): RecipePath => `leverIntensities.${lever}`,
  input: (index: number): RecipePath => `inputOverrides.${index}`,
  phasing: 'phasingShiftMonths',
  name: 'name',
} as const;

/** A recipe path as a contract CellKey: `recipe.leverIntensities[L01]`, `recipe.phasingShiftMonths[]`. */
export function recipeCellKey(path: RecipePath): string {
  const dot = path.indexOf('.');
  return dot < 0
    ? toCellKey(`recipe.${path}`)
    : toCellKey(`recipe.${path.slice(0, dot)}`, path.slice(dot + 1));
}

/** One problem of a recipe. Structurally a ValidationEntry plus where it comes from. */
export interface RecipeIssue {
  /** The recipe part that caused it; null when the recipe set none of the cells (the base's own state). */
  readonly path: RecipePath | null;
  /** The rule broken; null when the recipe names something the model or the tenant does not have. */
  readonly rule: RuleId | null;
  readonly severity: Severity;
  /** Contract CellKeys of the input cells concerned (`lev.L01.cut[]`). */
  readonly cells: readonly string[];
  readonly message: string;
}

/** A recipe as one changeset for a new scenario, the state it gives and its issues. */
export interface ScenarioRecipeChangeset {
  /** The new scenario: a `user` child of the base; `label` is the trimmed name (null while blank). */
  readonly scenario: {
    readonly kind: ScenarioKind;
    readonly parent_id: ScenarioId;
    readonly model_version_id: string;
    readonly label: string | null;
  };
  readonly origin: ChangesetOrigin;
  /**
   * The new scenario's first changeset: a `set` of every cell the recipe gives a value other than the
   * base's (by var_key, then member_key), then the base's own pins (they are not inherited), so an empty
   * recipe reproduces the base exactly.
   */
  readonly changes: readonly Change[];
  /** Errors first, then warnings, each in recipe order. */
  readonly issues: readonly RecipeIssue[];
  /** True when no issue is an error: the recipe can be saved. */
  readonly ok: boolean;
  /** The base as it resolves now: values and its own pins. */
  readonly base: {
    readonly values: readonly ResolvedInput[];
    readonly overrides: readonly NodeOverrideRow[];
  };
  /** The new scenario's resolved state, as the input rules see it (and the engine evaluates it). */
  readonly state: ValidationState;
  /** The new scenario's pins (the base's). */
  readonly overrides: readonly NodeOverrideRow[];
}

/** Origin of the builder's changeset (contract: "save applies through applyChangeset, origin `ui`"). */
export const BUILDER_ORIGIN: ChangesetOrigin = 'ui';
/** `scenario.kind` of a saved recipe (the scenario bar's Custom group). */
export const BUILDER_KIND: ScenarioKind = 'user';

// ------------------------------------------------------------------------------------------ mapping

/** Lever-intensity inputs: `lev.<lever>.*`, scalar, scenario-varying, kind `decision` (solvers.json). */
const LEVER_INPUT_PREFIX = 'lev.';
const DECISION: VariableKind = 'decision';
/** Start month of each lever in the target year (registry `lev.start[lever]`). */
export const LEVER_START: VarId = 'lev.start';
const INT_TYPE: VariableDef['type'] = 'int';

/** The intensity inputs of `lever`, in registry order. */
export function leverIntensityInputs(
  variables: readonly VariableDef[],
  lever: MemberId,
): VariableDef[] {
  const prefix = `${LEVER_INPUT_PREFIX}${lever}.`;
  return variables.filter(
    (v) =>
      v.id.startsWith(prefix) && v.dims.length === 0 && v.scenario_varies && v.kind === DECISION,
  );
}

/**
 * One intensity input at intensity `k`: `floor + k · (base − floor)`, floor = the registry min (0 when
 * open); exactly `base` at 1; rounded for an integer input.
 */
export function leverIntensityValue(
  def: Pick<VariableDef, 'min' | 'type'>,
  base: number,
  k: number,
): number {
  if (k === 1) return base;
  const floor = def.min ?? 0;
  const value = floor + k * (base - floor);
  return def.type === INT_TYPE ? Math.round(value) : value;
}

/** A lever start month moved by `shift` months, kept within the registry bounds. */
export function shiftedStart(
  def: Pick<VariableDef, 'min' | 'max'>,
  base: number,
  shift: number,
): number {
  return clamp(base + shift, def.min, def.max);
}

const clamp = (v: number, min: number | null, max: number | null): number =>
  Math.min(Math.max(v, min ?? -Infinity), max ?? Infinity);

// ------------------------------------------------------------------------------------------ build

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** How far past a bound float noise may go (as VR04): the rule tolerance, relative for large bounds. */
const slack = (bound: number): number =>
  Number.isFinite(bound) ? RULE_TOLERANCE * Math.max(1, Math.abs(bound)) : 0;

interface Planned {
  readonly kind: 'lever' | 'phasing' | 'input';
  readonly def: VariableDef;
  readonly cell: string;
  readonly member_key: MemberKey;
  readonly value: number;
  /** What the part asked for before saturation (phasing). */
  readonly requested: number;
  readonly path: RecipePath;
}

const referenceIssue = (path: RecipePath, message: string, cells: string[] = []): RecipeIssue => ({
  path,
  rule: null,
  severity: 'error',
  cells,
  message,
});

/**
 * Build the recipe against its base (pure): the new scenario's changeset, its resolved state and the
 * recipe's issues. Nothing is rejected here: the caller previews `issues` or refuses to save when `ok`
 * is false. Throws only when the context does not belong to the recipe (another base, or inputs whose
 * chain does not end at the base).
 */
export function buildScenarioChangeset(
  recipe: ScenarioRecipe,
  ctx: RecipeContext,
): ScenarioRecipeChangeset {
  const { bundle, members, base, inputs } = ctx;
  if (recipe.baseScenarioId !== base.id) {
    throw new Error(`buildScenarioChangeset: the context is of ${base.id}, not ${recipe.baseScenarioId}`);
  }
  if (inputs.chain.at(-1)?.scenario_id !== base.id) {
    throw new Error(`buildScenarioChangeset: the inputs' chain does not end at ${base.id}`);
  }
  const variableIds = bundle.variables.map((v) => v.id);
  const variables = new Map(bundle.variables.map((v) => [v.id, v]));
  const nodes = new Set(bundle.nodes.map((n) => n.id));
  const resolvedBase = resolveInputs(inputs.defaults, inputs.chain, inputs.overrides, {
    variables: variableIds,
  });
  const baseValues = new Map(
    resolvedBase.values.map((r) => [toCellKey(r.var_key, r.member_key), r.value]),
  );
  const pins = resolvedBase.overrides.filter((o) => nodes.has(o.node_key));
  const labels = contextOf({ bundle, members, values: resolvedBase.values });

  const references: RecipeIssue[] = [];
  const planned = new Map<string, Planned>();
  const plan = (
    kind: Planned['kind'],
    def: VariableDef,
    member_key: MemberKey,
    value: number,
    path: RecipePath,
    requested = value,
  ): void => {
    const cell = toCellKey(def.id, member_key);
    planned.delete(cell); // re-set: the later part's position and path
    planned.set(cell, { kind, def, cell, member_key, value, requested, path });
  };

  // 1. Lever intensities.
  const levers = members[LEVER_DIM] ?? [];
  const leverIds = new Set(levers.map((m) => m.id));
  const intensityErrors: RecipeIssue[] = [];
  const leverOf = new Map<RecipePath, { label: string; k: number }>();
  for (const lever of Object.keys(recipe.leverIntensities).sort(compare)) {
    const k = recipe.leverIntensities[lever]!;
    const path = RECIPE_PATHS.lever(lever);
    if (!leverIds.has(lever)) {
      references.push(referenceIssue(path, `There is no lever ${lever} in this tenant.`));
      continue;
    }
    const label = memberLabel(labels, LEVER_DIM, lever);
    const defs = leverIntensityInputs(bundle.variables, lever);
    if (defs.length === 0) {
      references.push(
        referenceIssue(path, `${label} has no intensity inputs in the model; set its inputs instead.`),
      );
      continue;
    }
    if (!Number.isFinite(k) || k < 0) {
      intensityErrors.push({
        path,
        rule: 'VR04',
        severity: 'error',
        cells: defs.map((d) => toCellKey(d.id)),
        message: `${label} intensity is ${formatNumber(k)}; give 0 or more (1 keeps ${base.label}'s values).`,
      });
      continue;
    }
    leverOf.set(path, { label, k });
    for (const def of defs) {
      const was = baseValues.get(toCellKey(def.id));
      if (was !== undefined) {
        plan('lever', def, SCALAR_MEMBER_KEY, leverIntensityValue(def, was, k), path);
      }
    }
  }

  // 2. Phasing shift: every lever's start month.
  const shift = recipe.phasingShiftMonths;
  if (!Number.isInteger(shift)) {
    references.push(
      referenceIssue(
        RECIPE_PATHS.phasing,
        `The phasing shift is ${formatNumber(shift)}; give a whole number of months.`,
      ),
    );
  } else if (shift !== 0) {
    const def = variables.get(LEVER_START);
    if (def === undefined) {
      references.push(
        referenceIssue(RECIPE_PATHS.phasing, `The model has no lever start months to shift.`),
      );
    } else {
      for (const lever of levers) {
        const key = memberKey(def, { [LEVER_DIM]: lever.id });
        const was = baseValues.get(toCellKey(def.id, key));
        if (was === undefined) continue;
        plan('phasing', def, key, shiftedStart(def, was, shift), RECIPE_PATHS.phasing, was + shift);
      }
    }
  }

  // 3. Input overrides, last.
  const setBy = new Map<string, number>();
  recipe.inputOverrides.forEach((o, i) => {
    const path = RECIPE_PATHS.input(i);
    const def = variables.get(o.var);
    if (def === undefined) {
      references.push(referenceIssue(path, `The model has no input ${o.var}.`));
      return;
    }
    const key = o.member ?? SCALAR_MEMBER_KEY;
    const problem = memberProblem(def, key, members);
    const cell = toCellKey(def.id, key);
    if (problem !== null) {
      references.push(referenceIssue(path, `${variableLabel(labels, def.id)}: ${problem}.`, [cell]));
      return;
    }
    if (!Number.isFinite(o.value)) {
      references.push(referenceIssue(path, `${cell} needs a number.`, [cell]));
      return;
    }
    const first = setBy.get(cell);
    if (first !== undefined) {
      references.push(
        referenceIssue(
          path,
          `${cell} is already set by ${RECIPE_PATHS.input(first)}; set each input once.`,
          [cell],
        ),
      );
      return;
    }
    setBy.set(cell, i);
    plan('input', def, key, o.value, path);
  });

  // 4. Registry bounds of what the recipe sets (a base already past a bound keeps its own value).
  const breaches = new Map<RecipePath, { cells: string[]; texts: string[]; kMax: number }>();
  for (const p of planned.values()) {
    const was = baseValues.get(p.cell);
    const lo = p.def.min === null ? -Infinity : Math.min(p.def.min, was ?? p.def.min);
    const hi = p.def.max === null ? Infinity : Math.max(p.def.max, was ?? p.def.max);
    if (p.value >= lo - slack(lo) && p.value <= hi + slack(hi)) continue;
    const b = breaches.get(p.path) ?? { cells: [], texts: [], kMax: Infinity };
    breaches.set(p.path, b);
    b.cells.push(p.cell);
    b.texts.push(boundsText(labels, p, lo, hi));
    // The largest intensity that keeps this input within its bound: floor + k · (was − floor) <= hi.
    const floor = p.def.min ?? 0;
    if (p.kind === 'lever' && was !== undefined && was > floor && p.value > hi) {
      b.kMax = Math.min(b.kMax, (hi - floor) / (was - floor));
    }
  }
  const boundIssues: RecipeIssue[] = [...breaches].map(([path, b]) => {
    const more = b.texts.length > 1 ? ` (and ${b.texts.length - 1} more)` : '';
    const lever = leverOf.get(path);
    const message =
      lever === undefined
        ? `${b.texts[0]!}${more}; keep it within its range.`
        : `${lever.label} at intensity ${formatNumber(lever.k)}: ${b.texts[0]!}${more}; ${
            Number.isFinite(b.kMax)
              ? `keep its intensity at ${formatNumber(b.kMax)} or less`
              : 'lower its intensity'
          }.`;
    return { path, rule: 'VR04', severity: 'error', cells: b.cells, message };
  });
  const breached = new Set(boundIssues.flatMap((i) => i.cells));

  // 5. The new scenario: base + the cells the recipe changes, with the base's pins.
  const written = [...planned.values()].filter((p) => p.value !== baseValues.get(p.cell));
  const ownRows: InputValueRow[] = written.map((p) => ({
    var_key: p.def.id,
    member_key: p.member_key,
    value: p.value,
  }));
  const post = resolveInputs(
    inputs.defaults,
    [...inputs.chain, { scenario_id: `${base.id}+recipe`, values: ownRows }],
    pins,
    { variables: variableIds },
  );
  const state: ValidationState = { bundle, members, values: post.values };

  // 6. The input rules on the new scenario, mapped to the recipe part that set one of their cells.
  const pathOf = (cells: readonly string[]): RecipePath | null => {
    for (const c of cells) {
      const p = planned.get(c);
      if (p !== undefined) return p.path;
    }
    return null;
  };
  const ruleIssues: RecipeIssue[] = validateInputs(state)
    .filter((e) => !(e.rule === 'VR04' && e.cells.every((c) => breached.has(c))))
    .map((e) => ({ ...e, path: pathOf(e.cells) }));

  // Saturated lever starts that no override replaced.
  const saturated = [...planned.values()].filter(
    (p) => p.kind === 'phasing' && p.value !== p.requested,
  );
  const phasingIssues: RecipeIssue[] =
    saturated.length === 0
      ? []
      : [
          {
            path: RECIPE_PATHS.phasing,
            rule: 'VR04',
            severity: 'warning',
            cells: saturated.map((p) => p.cell),
            message: `${formatList(saturated.map((p) => memberLabel(labels, LEVER_DIM, p.member_key)))} cannot start ${
              shift < 0 ? 'earlier' : 'later'
            } than month ${formatNumber(saturated[0]!.value)}; ${saturated.length === 1 ? 'it stays' : 'they stay'} there.`,
          },
        ];

  const issues = [...references, ...intensityErrors, ...boundIssues, ...ruleIssues, ...phasingIssues];
  const ordered = [
    ...issues.filter((i) => i.severity === 'error'),
    ...issues.filter((i) => i.severity !== 'error'),
  ];

  const changes: Change[] = [
    ...[...written]
      .sort((a, b) => compare(a.def.id, b.def.id) || compare(a.member_key, b.member_key))
      .map(
        (p): Change => ({
          target: 'variable',
          key: p.def.id,
          member_key: p.member_key,
          op: 'set',
          new_value: p.value,
        }),
      ),
    ...[...pins]
      .sort((a, b) => compare(a.node_key, b.node_key) || compare(a.member_key, b.member_key))
      .map(
        (o): Change => ({
          target: 'override',
          key: o.node_key,
          member_key: o.member_key,
          op: 'set',
          new_value: o.value,
          ...(o.reason === '' ? {} : { note: o.reason }),
        }),
      ),
  ];

  const name = recipe.name?.trim() ?? '';
  return {
    scenario: {
      kind: BUILDER_KIND,
      parent_id: base.id,
      model_version_id: base.model_version_id,
      label: name === '' ? null : name,
    },
    origin: BUILDER_ORIGIN,
    changes,
    issues: ordered,
    ok: !ordered.some((i) => i.severity === 'error'),
    base: { values: resolvedBase.values, overrides: pins },
    state,
    overrides: post.overrides,
  };
}

/** Why a member key does not fit the variable, or null. */
function memberProblem(def: VariableDef, key: MemberKey, members: TenantMembers): string | null {
  let binding: Record<string, MemberId>;
  try {
    binding = splitMemberKey(def, key);
  } catch (e) {
    return (e as Error).message.replace(/^splitMemberKey: /, '');
  }
  const missing = Object.entries(binding).filter(
    ([dim, id]) => !(members[dim] ?? []).some((m) => m.id === id),
  );
  return missing.length === 0
    ? null
    : `no ${missing.map(([dim, id]) => `${dim} member '${id}'`).join(', ')}`;
}

/** `Cut to change portfolio would be 0.36, above the maximum 0.3` (a bound the recipe passes). */
function boundsText(ctx: RuleContext, p: Planned, lo: number, hi: number): string {
  const where = p.member_key === '' ? '' : ` (${memberKeyLabel(ctx, p.def.dims, p.member_key)})`;
  const breach =
    p.value > hi ? `above the maximum ${formatNumber(hi)}` : `below the minimum ${formatNumber(lo)}`;
  return `${variableLabel(ctx, p.def.id)}${where} would be ${formatNumber(p.value)}, ${breach}`;
}
