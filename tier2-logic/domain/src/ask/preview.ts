/**
 * ASK-01 preview (pure): the scenario as it is and with the `ok` input changes, evaluated in memory on the compiled model,
 * nothing written. The key results are the builder's (`BUILDER_KEY_NODES`, those the model has); the output rules (VR05,
 * VR08) of the new evaluation are the violations. `explainFacts` reads the engine's own `explain` for an explain call.
 */
import type { CompiledModel } from '@glidepath/engine';
import type { ModelBundle, TenantMembers } from '@glidepath/spec';
import { BUILDER_KEY_NODES, deltaOf, keyResults } from '../builder';
import { validateOutputs } from '../validation';
import { contractCell } from '../views/read';
import type { AskChange, AskPreview, AskResultRow, ExplainFacts } from './types';

/** Drivers an explain answer lists. */
export const ASK_TOP_DRIVERS = 5;

type AskModel = Pick<CompiledModel, 'evaluate' | 'upstream' | 'explain'>;

const cellOf = (id: string, member: string): string => (member === '' ? id : `${id}[${member}]`);

export interface PreviewInput {
  readonly model: AskModel;
  readonly bundle: Pick<ModelBundle, 'nodes' | 'variables'>;
  readonly members: TenantMembers;
  /** The scenario's resolved inputs and node pins as engine cell maps. */
  readonly values: ReadonlyMap<string, number>;
  readonly overrides: ReadonlyMap<string, number>;
  readonly changes: readonly AskChange[];
}

/** Evaluate before and after; the preview rows are the key results present in the model. */
export function previewAsk(input: PreviewInput): { preview: AskPreview; before: ReturnType<AskModel['evaluate']>; after: ReturnType<AskModel['evaluate']> } {
  const { model, bundle, members, values, overrides, changes } = input;
  const before = model.evaluate(new Map(values), new Map(overrides));
  const next = new Map(values);
  for (const c of changes) next.set(cellOf(c.var, c.member), c.to);
  const after = model.evaluate(next, new Map(overrides));

  const b = keyResults(bundle, before);
  const a = keyResults(bundle, after);
  const d = deltaOf(a, b);
  const nodes = new Map(bundle.nodes.map((n) => [n.id, n]));
  const results: AskResultRow[] = BUILDER_KEY_NODES.filter((id) => a[id] !== undefined && b[id] !== undefined).map((id) => ({
    node: id,
    label: nodes.get(id)?.label ?? id,
    unit: nodes.get(id)?.unit ?? '',
    before: b[id]!,
    after: a[id]!,
    delta: d[id]!,
  }));
  const violations = validateOutputs({ bundle: bundle as ModelBundle, members, evaluation: after, upstream: (cell) => model.upstream(cell) }).map((e) => ({
    rule: String(e.rule ?? ''),
    severity: e.severity,
    message: e.message.replace(/\s+/g, ' ').trim(),
  }));
  return { preview: { changes, results, violations }, before, after };
}

/** The engine's explanation of `cell` on `at`, as far as the answer reads it (value, top drivers by sensitivity). */
export function explainFacts(model: Pick<CompiledModel, 'explain'>, at: Parameters<CompiledModel['explain']>[1], cell: string): ExplainFacts {
  const ex = model.explain(cell, at);
  const fin = (n: number | undefined): number | null => (n !== undefined && Number.isFinite(n) ? n : null);
  return {
    cell,
    label: ex.label,
    unit: ex.unit,
    value: fin(ex.value),
    drivers: ex.drivers.slice(0, ASK_TOP_DRIVERS).map((x) => ({ cell: x.cell, label: x.label, unit: x.unit, value: fin(x.value) })),
  };
}

/** The contract cell key of an engine cell (`res.net` is `res.net[]`). */
/** The contract CellKey of an engine cell key (`res.net` is `res.net[]`; `lev.start[L03]` is as it is). */
export const askCellKey = (engineKey: string): string => (engineKey.includes('[') ? engineKey : contractCell(engineKey));
