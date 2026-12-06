import { ExplainResponse } from '@glidepath/api-contract';
import type { ResolvedInputsRecord } from '@glidepath/data-access';
import { cellLabelOf } from '@glidepath/engine';
import type { CompiledModel, Evaluation, ModelBundle } from '@glidepath/engine';
import { memberOfKey, symbolOfKey, toContractKey } from './keys';

/** Drivers shown in the trace drawer ("top drivers"). */
export const TOP_DRIVERS = 5;
/** Upstream cells listed (the drawer groups and scrolls them); every one still counts in its group's total. */
export const UPSTREAM_LIMIT = 150;
/** Upstream cells read for the groups' counts and totals: a guard on a pathological graph, far above any real chain. */
export const UPSTREAM_SCAN = 5000;
/**
 * Units whose values add up across cells, so a group of them has a total (money, heads, counts). Shares, rates,
 * multipliers and flags do not. Spec unit strings, verbatim (formula_graph.json / variables.json `unit`).
 */
export const ADDITIVE_UNITS: ReadonlySet<string> = new Set(['$M', '$', '$k', '$k/mo', '$k/month', 'FTE', '#', 'k', 'm', 'm gal']);

/** Engine inputs of a scenario: resolved variable values and the scenario's node pins, as engine cell keys. */
export function engineInputs(resolved: ResolvedInputsRecord): {
  values: Map<string, number>;
  overrides: Map<string, number>;
} {
  const cell = (id: string, member: string): string => (member === '' ? id : `${id}[${member}]`);
  const values = new Map<string, number>();
  for (const v of resolved.values) values.set(cell(v.var_key, v.member_key), v.value);
  const overrides = new Map<string, number>();
  for (const o of resolved.overrides) overrides.set(cell(o.node_key, o.member_key), o.value);
  return { values, overrides };
}

const finite = (n: number | undefined): number | null => (n !== undefined && Number.isFinite(n) ? n : null);

interface Labels {
  label: string;
  unit: string;
  kind: 'input' | 'node';
}

/** Label, unit and kind of every spec symbol (nodes win over a variable of the same id, as in the engine). */
function labelsOf(bundle: ModelBundle): Map<string, Labels> {
  const m = new Map<string, Labels>();
  for (const v of bundle.variables) m.set(v.id, { label: v.label || v.id, unit: v.unit, kind: 'input' });
  for (const n of bundle.nodes) m.set(n.id, { label: n.label || n.id, unit: n.unit, kind: 'node' });
  return m;
}

/**
 * Upstream chain of `cell` with its distance (1 = read directly), nearest first, at most `limit` cells. The engine
 * answers "everything within `depth` levels", so a cell's depth is the first level at which it shows up.
 */
function upstreamChain(model: CompiledModel, cell: string, limit: number): { key: string; depth: number }[] {
  const out: { key: string; depth: number }[] = [];
  const seen = new Set<string>();
  for (let depth = 1; out.length < limit; depth++) {
    let grew = false;
    for (const key of model.upstream(cell, depth)) {
      if (seen.has(key)) continue;
      seen.add(key);
      grew = true;
      if (out.length < limit) out.push({ key, depth });
    }
    if (!grew) break;
  }
  return out;
}

/**
 * The trace drawer's answer for one cell (04 §3 `nodes/:cell/explain`): value, node id, expression and
 * formula in words (spec labels), upstream chain, top drivers by local sensitivity, and the scenario's
 * pin (the "pinned" flag of the IA is `override !== null`). Everything comes from the engine's
 * `explain` and `upstream`; tier 1 only displays it.
 */
export function buildExplain(args: {
  model: CompiledModel;
  bundle: ModelBundle;
  at: Evaluation;
  resolved: ResolvedInputsRecord;
  engineKey: string;
}): ExplainResponse {
  const { model, bundle, at, resolved, engineKey } = args;
  const labels = labelsOf(bundle);
  const ex = model.explain(engineKey, at);
  const nodeId = symbolOfKey(engineKey);
  const member = memberOfKey(engineKey);

  const pin = resolved.overrides.find((o) => o.node_key === nodeId && o.member_key === member);
  const override = ex.pinned && pin ? { value: pin.value, reason: pin.reason } : null;

  // Every upstream cell counts in its group (one group per node or variable); the nearest UPSTREAM_LIMIT are listed.
  const chain = upstreamChain(model, engineKey, UPSTREAM_SCAN);
  const value = (key: string) => (at.has(key) ? finite(at.get(key)) : null);
  const groups = new Map<string, { id: string; label: string; unit: string; count: number; listed: number; sum: number | null; depth: number }>();
  for (const [i, { key, depth }] of chain.entries()) {
    const id = symbolOfKey(key);
    const l = labels.get(id) ?? { label: id, unit: '', kind: 'node' as const };
    const g = groups.get(id) ?? { id, label: l.label, unit: l.unit, count: 0, listed: 0, sum: ADDITIVE_UNITS.has(l.unit) ? 0 : null, depth };
    g.count++;
    if (i < UPSTREAM_LIMIT) g.listed++;
    const v = value(key);
    if (g.sum !== null) g.sum = v === null ? null : g.sum + v;
    g.depth = Math.min(g.depth, depth);
    groups.set(id, g);
  }
  const upstream = chain.slice(0, UPSTREAM_LIMIT).map(({ key, depth }) => {
    const id = symbolOfKey(key);
    const l = labels.get(id) ?? { label: id, unit: '', kind: 'node' as const };
    const member = memberOfKey(key);
    const full = cellLabelOf(model, key);
    const sep = full.lastIndexOf(' · ');
    return {
      cell: toContractKey(key),
      kind: l.kind,
      label: member === '' || full === key ? l.label : full,
      unit: l.unit,
      value: value(key),
      depth,
      id,
      member,
      ...(member !== '' && sep > 0 ? { memberLabel: full.slice(0, sep) } : {}),
      group: id,
    };
  });
  const upstreamGroups = [...groups.values()]
    .map((g, order) => ({ g, order }))
    .sort((a, b) => b.g.depth - a.g.depth || a.order - b.order)
    .map(({ g }) => ({ key: g.id, id: g.id, label: g.label, unit: g.unit, count: g.count, listed: g.listed, total: g.sum }));

  const calc = override === null && ex.calc
    ? ex.calc.map((p) => (p.kind === 'value' ? { ...p, cell: p.cell === null ? null : toContractKey(p.cell) } : p))
    : undefined;

  const drivers = ex.drivers.slice(0, TOP_DRIVERS).map((d) => ({
    cell: toContractKey(d.cell),
    label: d.label,
    unit: d.unit,
    value: finite(d.value),
    impact: d.sensitivity,
  }));

  return ExplainResponse.parse({
    cell: toContractKey(engineKey),
    node: nodeId,
    member,
    label: ex.label,
    unit: ex.unit,
    value: finite(ex.value),
    expression: ex.expression,
    words: ex.words,
    override,
    upstream,
    drivers,
    ...(calc ? { calc } : {}),
    upstreamGroups,
  });
}
