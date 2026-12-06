// SSS-01: the sourcing strategy simulator's defaults (illustrative, `strategy-defaults.json`), their validation, and the
// recipe a strategy becomes when it is saved as a scenario (the lever inputs it sets, through the lever map). Pure.
// The solver (@glidepath/solvers `compareStrategies`) takes the defaults structurally; domain does not import solvers.
import raw from './strategy-defaults.json';

export const STRATEGY_BLOCK_TYPE_IDS = ['panel', 'tail_to_panel', 'captive', 'rebid'] as const;
export type StrategyBlockTypeId = (typeof STRATEGY_BLOCK_TYPE_IDS)[number];

/** The metrics a lever input can be set from (a closed set: the solver reports each per block). */
export const LEVER_METRICS = ['movedShareOfTail', 'rate', 'share', 'shareOfPool'] as const;
export type LeverMetric = (typeof LEVER_METRICS)[number];

export interface StrategyTriangleDefault {
  label: string;
  unit: string;
  step: number;
  integer?: boolean;
  scale?: string;
  lo: number;
  mode: number;
  hi: number;
}

export interface StrategyBlockDefault {
  label: string;
  triangles: Record<string, StrategyTriangleDefault>;
  scalars: Record<string, number>;
  share?: { default: number; max: number };
}

export interface LeverMapEntry {
  /** The lever whose start month a saved strategy sets (the first entry of a block names it). */
  lever?: string;
  var: string;
  metric: LeverMetric;
}

export interface StrategyDefaultsFile {
  settings: { horizonMonths: number; draws: number; seed: number; percentiles: number[] };
  blocks: Record<StrategyBlockTypeId, StrategyBlockDefault>;
  leverMap: Record<StrategyBlockTypeId, LeverMapEntry[]>;
}

const MONTHS_PER_YEAR = 12;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Checks a defaults file; returns it typed or throws an Error naming every problem. */
export function parseStrategyDefaults(file: unknown): StrategyDefaultsFile {
  const issues: string[] = [];
  const f = file as Partial<StrategyDefaultsFile> | null;
  const s = f?.settings;
  if (!s || !isNum(s.horizonMonths) || s.horizonMonths <= 0 || s.horizonMonths % MONTHS_PER_YEAR !== 0) issues.push('settings.horizonMonths must be a positive whole number of years in months');
  if (!s || !Number.isInteger(s.draws) || s.draws < 1) issues.push('settings.draws must be a positive integer');
  if (!s || !isNum(s.seed)) issues.push('settings.seed must be a number');
  const pc = s?.percentiles;
  if (!Array.isArray(pc) || pc.length !== 3 || !pc.every((q) => isNum(q) && q > 0 && q < 1) || !(pc[0]! < pc[1]! && pc[1]! < pc[2]!)) issues.push('settings.percentiles must be three ascending fractions');
  for (const type of STRATEGY_BLOCK_TYPE_IDS) {
    const b = f?.blocks?.[type];
    if (!b) {
      issues.push(`blocks.${type} is missing`);
      continue;
    }
    for (const [key, t] of Object.entries(b.triangles ?? {})) {
      if (![t.lo, t.mode, t.hi, t.step].every(isNum) || !(t.lo <= t.mode && t.mode <= t.hi) || !(t.step > 0)) issues.push(`blocks.${type}.triangles.${key} needs lo <= mode <= hi and a step above 0`);
    }
    for (const [key, v] of Object.entries(b.scalars ?? {})) if (!isNum(v) || v < 0 || v > 1) issues.push(`blocks.${type}.scalars.${key} must be in [0, 1]`);
    if (b.share && !(isNum(b.share.default) && isNum(b.share.max) && b.share.default >= 0 && b.share.default <= b.share.max && b.share.max <= 1)) issues.push(`blocks.${type}.share needs 0 <= default <= max <= 1`);
    const map = f?.leverMap?.[type];
    if (!Array.isArray(map)) issues.push(`leverMap.${type} is missing`);
    else for (const e of map) if (typeof e.var !== 'string' || !(LEVER_METRICS as readonly string[]).includes(e.metric)) issues.push(`leverMap.${type}: ${String(e.var)} has an unknown metric ${String(e.metric)}`);
  }
  if (issues.length > 0) throw new Error(`strategy-defaults.json: ${issues.join('; ')}`);
  return f as StrategyDefaultsFile;
}

/** The shipped defaults, validated at load. */
export const STRATEGY_DEFAULTS: StrategyDefaultsFile = parseStrategyDefaults(raw);

// ---------------------------------------------------------------------------------------------- the recipe

/** A registry variable as the recipe reads it. */
export interface RecipeVariable {
  readonly min: number;
  readonly max: number;
  readonly dims: readonly string[];
  readonly integer: boolean;
}

export interface StrategyRecipeBlock {
  readonly type: StrategyBlockTypeId;
  readonly pool: string;
  readonly start: number;
  readonly metrics: Readonly<Record<LeverMetric, number>>;
}

export interface StrategyRecipeInput {
  readonly baseScenarioId: string;
  readonly name: string;
  readonly blocks: readonly StrategyRecipeBlock[];
  /** The tenant's pinned registry by variable id. */
  readonly registry: ReadonlyMap<string, RecipeVariable>;
  readonly leverMap?: StrategyDefaultsFile['leverMap'];
}

export interface StrategyRecipe {
  readonly baseScenarioId: string;
  readonly name: string;
  readonly leverIntensities: Record<string, number>;
  readonly inputOverrides: { var: string; member?: string; value: number }[];
  readonly phasingShiftMonths: number;
}

export interface UnmappedBlock {
  readonly type: StrategyBlockTypeId;
  readonly pool: string;
  readonly reason: string;
}

/** The lever start variable and the last month of the plan year a start can be set for. */
export const LEVER_START_VAR = 'lev.start';
export const LEVER_START_LAST_MONTH = 12;

/**
 * The lever inputs a strategy sets: for each block, the lever map's variables from the block's metrics, clamped to the
 * registry's [min, max] (each clamp is a warning), plus `lev.start[lever]` when the block starts in the plan year. A block
 * the map gives nothing for (a panel), one whose variable the registry lacks, or one that names a variable an earlier
 * block already set, is reported in `unmapped`: nothing of it is written.
 */
export function strategyRecipe(input: StrategyRecipeInput): { recipe: StrategyRecipe; unmapped: UnmappedBlock[]; warnings: string[] } {
  const map = input.leverMap ?? STRATEGY_DEFAULTS.leverMap;
  const overrides: StrategyRecipe['inputOverrides'] = [];
  const unmapped: UnmappedBlock[] = [];
  const warnings: string[] = [];
  const set = new Set<string>();
  const clamp = (id: string, v: RecipeVariable, value: number): number => {
    const x = v.integer ? Math.round(value) : value;
    const c = Math.min(v.max, Math.max(v.min, x));
    if (c !== value) warnings.push(`${id} set to ${c}: ${value} is outside its range [${v.min}, ${v.max}]`);
    return c;
  };
  for (const b of input.blocks) {
    const entries = map[b.type] ?? [];
    if (entries.length === 0) {
      unmapped.push({ type: b.type, pool: b.pool, reason: 'no lever input stands for this block' });
      continue;
    }
    const lever = entries.find((e) => e.lever !== undefined)?.lever;
    const known = entries.filter((e) => input.registry.has(e.var));
    const skipped = entries.filter((e) => !input.registry.has(e.var)).map((e) => e.var);
    if (known.length === 0) {
      unmapped.push({ type: b.type, pool: b.pool, reason: `the model has no ${skipped.join(', ')}` });
      continue;
    }
    const keys = known.map((e) => e.var).concat(lever !== undefined && b.start <= LEVER_START_LAST_MONTH ? [`${LEVER_START_VAR}[${lever}]`] : []);
    const taken = keys.find((k) => set.has(k));
    if (taken !== undefined) {
      unmapped.push({ type: b.type, pool: b.pool, reason: `${taken} is already set by an earlier block` });
      continue;
    }
    for (const e of known) {
      const v = input.registry.get(e.var)!;
      if (v.dims.length > 0) {
        unmapped.push({ type: b.type, pool: b.pool, reason: `${e.var} is not a single input` });
        continue;
      }
      overrides.push({ var: e.var, value: clamp(e.var, v, b.metrics[e.metric]) });
      set.add(e.var);
    }
    if (skipped.length > 0) unmapped.push({ type: b.type, pool: b.pool, reason: `the model has no ${skipped.join(', ')}` });
    const startVar = input.registry.get(LEVER_START_VAR);
    if (lever !== undefined && b.start <= LEVER_START_LAST_MONTH && startVar && startVar.dims.length === 1) {
      overrides.push({ var: LEVER_START_VAR, member: lever, value: clamp(`${LEVER_START_VAR}[${lever}]`, startVar, b.start) });
      set.add(`${LEVER_START_VAR}[${lever}]`);
    }
  }
  return { recipe: { baseScenarioId: input.baseScenarioId, name: input.name, leverIntensities: {}, inputOverrides: overrides, phasingShiftMonths: 0 }, unmapped, warnings };
}
