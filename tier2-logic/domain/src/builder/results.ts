/**
 * Scenario builder results (SCN-01): the key results of a recipe against its base (preview), and 2–4
 * scenarios side by side with deltas against the first (compare). Node ids are the spec's, verbatim;
 * a node the pinned model does not have is left out.
 */
import type { CompiledModel } from '@glidepath/engine';
import type { DimId, ModelBundle, NodeDef, NodeId, TenantMembers } from '@glidepath/spec';
import type { ScenarioId } from '../changeset';
import { engineOverrides, engineValues } from '../recompute';
import { validateOutputs } from '../validation';
import { engineCell, labelOf } from '../views/read';
import type { RecipeIssue, ScenarioRecipeChangeset } from './recipe';

/**
 * The headline results the builder shows and compares: net (the CIO test), gross in-year savings,
 * one-time costs charged to IT, risk-adjusted net, the gap to the bar and the exit run-rate.
 */
export const BUILDER_KEY_NODES: readonly NodeId[] = [
  'res.net',
  'res.tot_iy',
  'res.tot_ot_it',
  'res.risk',
  'res.gap',
  'res.tot_rr',
];

/** The per-VP results: net, savings, one-time charged to IT and the gap to the VP's bar. */
export const BUILDER_VP_NODES: readonly NodeId[] = ['vp.net', 'vp.savings', 'vp.one_time', 'vp.gap'];

/** The dimension of the per-VP results. */
export const BUILDER_VP_DIM: DimId = 'vp';

/** Every node a compare shows by default: the headline results, then the per-VP ones. */
export const BUILDER_COMPARE_NODES: readonly NodeId[] = [...BUILDER_KEY_NODES, ...BUILDER_VP_NODES];

/** What the results read of an evaluation (an engine `Evaluation`, keyed by engine CellKey). */
export interface ResultSource {
  get(cell: string): number;
  has(cell: string): boolean;
}

/** Node id → value. */
export type NodeValues = Readonly<Record<NodeId, number>>;

const nodeMap = (bundle: Pick<ModelBundle, 'nodes'>): Map<NodeId, NodeDef> =>
  new Map(bundle.nodes.map((n) => [n.id, n]));

const isVpNode = (n: NodeDef): boolean => n.dims.length === 1 && n.dims[0] === BUILDER_VP_DIM;

/** The scalar `nodes` the model has, as node id → value. */
export function keyResults(
  bundle: Pick<ModelBundle, 'nodes'>,
  ev: ResultSource,
  nodes: readonly NodeId[] = BUILDER_KEY_NODES,
): Record<NodeId, number> {
  const defs = nodeMap(bundle);
  const out: Record<NodeId, number> = {};
  for (const id of nodes) {
    const def = defs.get(id);
    if (def !== undefined && def.dims.length === 0 && ev.has(id)) out[id] = ev.get(id);
  }
  return out;
}

/** One VP's results: `vp` member key, its label, node id → value. */
export interface VpResults {
  readonly vp: string;
  readonly label: string;
  readonly values: Record<NodeId, number>;
}

/** The per-VP `nodes` the model has, one entry per `vp` member in tenant order. */
export function vpResults(
  bundle: Pick<ModelBundle, 'nodes'>,
  members: TenantMembers,
  ev: ResultSource,
  nodes: readonly NodeId[] = BUILDER_VP_NODES,
): VpResults[] {
  const defs = nodeMap(bundle);
  const perVp = nodes.filter((id) => {
    const def = defs.get(id);
    return def !== undefined && isVpNode(def);
  });
  return (members[BUILDER_VP_DIM] ?? []).map((m) => {
    const values: Record<NodeId, number> = {};
    for (const id of perVp) {
      const cell = engineCell(id, m.id);
      if (ev.has(cell)) values[id] = ev.get(cell);
    }
    return { vp: m.id, label: labelOf(m), values };
  });
}

/** `a − b` for every node both hold. */
export function deltaOf(a: NodeValues, b: NodeValues): Record<NodeId, number> {
  const out: Record<NodeId, number> = {};
  for (const [id, x] of Object.entries(a)) {
    const y = b[id];
    if (y !== undefined) out[id] = x - y;
  }
  return out;
}

/** What a recipe would give (contract `BuilderPreview` without the ids and timing). */
export interface RecipePreview {
  readonly results: Record<NodeId, number>;
  readonly base: Record<NodeId, number>;
  readonly delta: Record<NodeId, number>;
  readonly perVp: readonly (VpResults & { readonly delta: Record<NodeId, number> })[];
  /** The recipe's issues, then the output rules (VR05, VR08) on the new scenario's evaluation. */
  readonly issues: readonly RecipeIssue[];
}

/**
 * Evaluate a built recipe and its base on one compiled model, writing nothing: the key results of both
 * and their difference, per VP too, and the recipe's issues with the output rules of the evaluation
 * (the rules the write path's Recompute hook would reject the save with). The new scenario is evaluated
 * exactly as it will resolve once saved: the base's values, the recipe's cells and the base's pins.
 */
export function previewScenarioRecipe(
  built: ScenarioRecipeChangeset,
  model: Pick<CompiledModel, 'evaluate' | 'upstream'>,
  bundle: Pick<ModelBundle, 'nodes'>,
  members: TenantMembers,
): RecipePreview {
  const baseEv = model.evaluate(
    engineValues(built.base.values),
    engineOverrides(built.base.overrides),
  );
  const ev = model.evaluate(engineValues(built.state.values), engineOverrides(built.overrides));
  const outputIssues: RecipeIssue[] = validateOutputs({
    bundle,
    members,
    evaluation: ev,
    upstream: (cell) => model.upstream(cell),
  }).map((e) => ({ ...e, path: null }));

  const results = keyResults(bundle, ev);
  const base = keyResults(bundle, baseEv);
  const baseVps = new Map(vpResults(bundle, members, baseEv).map((v) => [v.vp, v.values]));
  const issues = [...built.issues, ...outputIssues];
  return {
    results,
    base,
    delta: deltaOf(results, base),
    perVp: vpResults(bundle, members, ev).map((v) => ({
      ...v,
      delta: deltaOf(v.values, baseVps.get(v.vp) ?? {}),
    })),
    issues: [
      ...issues.filter((i) => i.severity === 'error'),
      ...issues.filter((i) => i.severity !== 'error'),
    ],
  };
}

// ------------------------------------------------------------------------------------------ compare

/** One scenario of a compare: its evaluation. */
export interface CompareColumn {
  readonly scenarioId: ScenarioId;
  readonly values: ResultSource;
}

/** One compare row (contract `CompareRow`): values and deltas in column order, deltas against the first. */
export interface CompareRowView {
  readonly node: NodeId;
  /** `''` for a scalar node, the `vp` member key on per-VP rows. */
  readonly member: string;
  readonly label: string;
  readonly unit: string;
  readonly group: 'headline' | 'vp';
  readonly values: readonly (number | null)[];
  readonly deltas: readonly (number | null)[];
}

/**
 * Scenarios side by side: one row per scalar node (`headline`) and one per VP of each per-VP node
 * (`vp`), in `nodeIds` order (VPs in tenant order). A value is null when that scenario's evaluation does
 * not hold the cell; a delta is the value less the first scenario's (0 for the first), null when either
 * is null. Nodes the model does not have are left out; a node with other dimensions is an error.
 */
export function compareScenarios(
  results: readonly CompareColumn[],
  nodeIds: readonly NodeId[],
  model: { readonly bundle: Pick<ModelBundle, 'nodes'>; readonly members: TenantMembers },
): CompareRowView[] {
  if (results.length === 0) throw new Error('compareScenarios: no scenario to compare');
  const defs = nodeMap(model.bundle);
  const vps = model.members[BUILDER_VP_DIM] ?? [];
  const row = (def: NodeDef, member: string, label: string, group: CompareRowView['group']) => {
    const cell = engineCell(def.id, member);
    const values = results.map((r) => (r.values.has(cell) ? r.values.get(cell) : null));
    const first = values[0] ?? null;
    return {
      node: def.id,
      member,
      label,
      unit: def.unit,
      group,
      values,
      deltas: values.map((v) => (v === null || first === null ? null : v - first)),
    };
  };
  return nodeIds.flatMap((id): CompareRowView[] => {
    const def = defs.get(id);
    if (def === undefined) return [];
    const name = def.label.trim() === '' ? def.id : def.label.trim();
    if (def.dims.length === 0) return [row(def, '', name, 'headline')];
    if (isVpNode(def)) return vps.map((m) => row(def, m.id, `${name} · ${labelOf(m)}`, 'vp'));
    throw new Error(`compareScenarios: ${id} has dims [${def.dims.join(', ')}]; compare scalar or per-VP nodes`);
  });
}
