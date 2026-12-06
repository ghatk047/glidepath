/**
 * ASK-01 catalog (pure): what the model is told of the tenant's model. Ids, labels, units, bounds and dimensions only,
 * never a value: the model cannot read a number it was not given, and what it is given is the caller's own tenant's
 * registry. Built per job from the pinned bundle and the tenant's members.
 */
import type { ModelBundle, NodeDef, TenantMembers, VariableDef } from '@glidepath/spec';
import { ASK_INPUT_KINDS } from './validate';

/** Most output nodes listed. */
export const ASK_MAX_OUTPUTS = 120;
/** Units of the quantity nodes a count (`per`) may be divided by. */
export const ASK_QUANTITY_UNITS: readonly string[] = ['FTE', '#'];
/** Dimensions whose members the model needs to name (levers, VPs, cost pools). */
export const ASK_MEMBER_DIMS: readonly string[] = ['lever', 'vp', 'pool'];
/** First month of each quarter of the plan year (a calendar fact, not a business number). */
export const QUARTER_START_MONTHS: readonly number[] = [1, 4, 7, 10];
/** The start-month input the plan-year note is built from. */
export const START_MONTH_VAR = 'lev.start';

export interface AskCatalog {
  readonly variables: readonly { id: string; label: string; unit: string; kind: string; min: number | null; max: number | null; int: boolean; dims: readonly string[] }[];
  readonly members: Readonly<Record<string, readonly { id: string; label: string }[]>>;
  readonly outputs: readonly { id: string; label: string; unit: string }[];
  readonly quantities: readonly { id: string; label: string; unit: string }[];
  readonly planYearNote: string | null;
}

const labelOf = (m: { readonly id: string; readonly [k: string]: unknown }): string => (typeof m['label'] === 'string' && m['label'] !== '' ? m['label'] : m.id);

export function buildCatalog(bundle: Pick<ModelBundle, 'variables' | 'nodes'>, members: TenantMembers): AskCatalog {
  const variables = bundle.variables
    .filter((v: VariableDef) => ASK_INPUT_KINDS.has(v.kind))
    .map((v) => ({ id: v.id, label: v.label || v.id, unit: v.unit, kind: v.kind, min: v.min, max: v.max, int: v.type !== 'number', dims: [...v.dims] }));
  const nodes = bundle.nodes;
  const outputs = nodes
    .filter((n: NodeDef) => n.dims.length === 0 && (n.id.startsWith('res.') || n.output))
    .slice(0, ASK_MAX_OUTPUTS)
    .map((n) => ({ id: n.id, label: n.label || n.id, unit: n.unit }));
  const quantities = nodes
    .filter((n: NodeDef) => n.dims.length === 0 && ASK_QUANTITY_UNITS.includes(n.unit))
    .map((n) => ({ id: n.id, label: n.label || n.id, unit: n.unit }));
  const out: Record<string, { id: string; label: string }[]> = {};
  for (const dim of ASK_MEMBER_DIMS) {
    const list = members[dim];
    if (list !== undefined) out[dim] = list.map((m) => ({ id: m.id, label: labelOf(m) }));
  }
  const start = bundle.variables.find((v) => v.id === START_MONTH_VAR);
  const planYearNote =
    start === undefined || start.min === null || start.max === null
      ? null
      : `${START_MONTH_VAR} is month ${start.min}..${start.max}; ${QUARTER_START_MONTHS.map((m, i) => `Q${i + 1}=${m}`).join(', ')}`;
  return { variables, members: out, outputs, quantities, planYearNote };
}
