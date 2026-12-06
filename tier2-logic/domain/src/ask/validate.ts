/**
 * ASK-01 validation (pure): each call the model proposes becomes `ok` or `rejected(reason)` against the tenant's pinned
 * registry and its evaluation. Nothing is clamped or repaired: a value outside the registry's bounds, an unknown id or a
 * non-integer for an integer input is rejected with tier-2 copy. The model's numbers (`value`) only ever become an input
 * value here, after these checks; they are never shown as prose.
 */
import type { DimId, ModelBundle, NodeDef, TenantMembers, VariableDef } from '@glidepath/spec';
import type { JsonValue } from '../changeset';
import { COPY, outsideRange } from './copy';
import {
  ASK_SOLVER_PROBLEMS,
  type AskCall,
  type AskSolverProblem,
  type ExplainCall,
  type RunSolverCall,
  type SetInputCall,
  type ValidatedCall,
} from './types';

/** What validation reads of an evaluation (an engine `Evaluation` fits). */
export interface AskEvaluation {
  get(cell: string): number;
  has(cell: string): boolean;
}

/** The contract's `SolverSpec` check, injected (the contract is not a dependency of the domain). */
export type SolverCheck = (
  problem: AskSolverProblem,
  params: { readonly [key: string]: JsonValue },
) => { readonly ok: true; readonly params: { readonly [key: string]: JsonValue } } | { readonly ok: false; readonly reason: string };

export interface ValidateContext {
  readonly bundle: Pick<ModelBundle, 'variables' | 'nodes'>;
  readonly members: TenantMembers;
  /** The scenario's resolved input value of an engine cell (`var` or `var[member]`), undefined when it has none. */
  readonly current: (cell: string) => number | undefined;
  /** The scenario as it is. */
  readonly evaluation: AskEvaluation;
  readonly checkSolver: SolverCheck;
}

/** Variable kinds a person may change by asking: decisions and estimates. */
export const ASK_INPUT_KINDS: ReadonlySet<string> = new Set(['decision', 'estimate']);

/** Tolerance of the whole-number check (a division such as 140 / 280 * 12 is not exact). */
const WHOLE_EPSILON = 1e-9;

/** The engine key of a cell given as the wire writes it (`res.net[]` is `res.net`). */
export const engineKeyOf = (cell: string): string => (cell.endsWith('[]') ? cell.slice(0, -2) : cell);

const cellOf = (id: string, member: string): string => (member === '' ? id : `${id}[${member}]`);

const argsOf = (call: AskCall): { [key: string]: JsonValue } =>
  JSON.parse(JSON.stringify(call, (_k, v: unknown) => (v === undefined ? null : v))) as { [key: string]: JsonValue };

const reject = (call: AskCall, reason: string): ValidatedCall => ({ tool: call.tool, args: argsOf(call), status: 'rejected', reason });

/** Unit of a spec symbol (node wins over a variable of the same id, as in the engine). */
function unitOf(bundle: Pick<ModelBundle, 'variables' | 'nodes'>, id: string): string | undefined {
  return bundle.nodes.find((n: NodeDef) => n.id === id)?.unit ?? bundle.variables.find((v: VariableDef) => v.id === id)?.unit;
}

const symbolOf = (cell: string): string => {
  const at = cell.indexOf('[');
  return at < 0 ? cell : cell.slice(0, at);
};

/** Is `member` a valid member key of `def`? Dims the tenant lists are checked against the list; others (system dims) need a current value. */
function memberProblem(def: VariableDef, member: string, ctx: ValidateContext): string | null {
  if (def.dims.length === 0) return member === '' ? null : COPY.scalarHasNoMember;
  if (member === '') return COPY.needsMember;
  const parts = member.split(',');
  if (parts.length !== def.dims.length) return COPY.noSuchMember;
  const unlisted: DimId[] = [];
  for (const [i, dim] of def.dims.entries()) {
    const list = ctx.members[dim];
    if (list === undefined) unlisted.push(dim);
    else if (!list.some((m) => m.id === parts[i])) return COPY.noSuchMember;
  }
  if (unlisted.length > 0 && ctx.current(cellOf(def.id, member)) === undefined) return COPY.noSuchMember;
  return null;
}

/** The labels of a member key's parts (`label` attribute, else the id), joined by ` \u00b7 `. */
function memberLabelOf(def: VariableDef, member: string, members: TenantMembers): string {
  if (member === '') return '';
  const parts = member.split(',');
  return parts
    .map((id, i) => {
      const found = members[def.dims[i]!]?.find((m) => m.id === id);
      const label = found?.['label'];
      return typeof label === 'string' && label !== '' ? label : id;
    })
    .join(' \u00b7 ');
}

function validateSetInput(call: SetInputCall, ctx: ValidateContext): ValidatedCall {
  const def = ctx.bundle.variables.find((v) => v.id === call.var);
  if (def === undefined) return reject(call, COPY.noSuchVar);
  if (!ASK_INPUT_KINDS.has(def.kind)) return reject(call, COPY.notAnInput);
  const member = call.member ?? '';
  const bad = memberProblem(def, member, ctx);
  if (bad !== null) return reject(call, bad);
  if (!Number.isFinite(call.value)) return reject(call, COPY.badNumber);

  let v = call.value;
  if (call.per !== undefined) {
    if (call.unit === undefined || call.unit === '') return reject(call, COPY.perNeedsUnit);
    const per = engineKeyOf(call.per);
    if (!ctx.evaluation.has(per)) return reject(call, COPY.perMissing);
    if (unitOf(ctx.bundle, symbolOf(per)) !== call.unit) return reject(call, COPY.perUnit);
    const divisor = ctx.evaluation.get(per);
    if (!Number.isFinite(divisor) || divisor <= 0) return reject(call, COPY.perZero);
    v = call.value / divisor;
  }

  const cell = cellOf(def.id, member);
  const current = ctx.current(cell);
  let to: number;
  if (call.op === 'set') to = v;
  else {
    if (current === undefined) return reject(call, COPY.noCurrent);
    to = call.op === 'add' ? current + v : current * v;
  }
  if (!Number.isFinite(to)) return reject(call, COPY.badNumber);
  const whole = def.type !== 'number'; // int, bool and enum inputs take whole numbers
  if (whole && Math.abs(to - Math.round(to)) > WHOLE_EPSILON) return reject(call, COPY.notWhole);
  if (whole) to = Math.round(to);
  if ((def.min !== null && to < def.min) || (def.max !== null && to > def.max)) return reject(call, outsideRange(def.min, def.max));

  return {
    tool: 'set_input',
    args: argsOf(call),
    status: 'ok',
    change: { var: def.id, member, label: def.label || def.id, memberLabel: memberLabelOf(def, member, ctx.members), unit: def.unit, from: current ?? null, to },
  };
}

const CELL_PARAMS = ['var', 'output'] as const;

function validateSolver(call: RunSolverCall, ctx: ValidateContext): ValidatedCall {
  if (!(ASK_SOLVER_PROBLEMS as readonly string[]).includes(call.problem)) return reject(call, COPY.noSuchSolver);
  const problem = call.problem as AskSolverProblem;
  const params = call.params ?? {};
  const parsed = ctx.checkSolver(problem, params);
  if (!parsed.ok) return reject(call, parsed.reason);
  // Cells the problem names must exist in the model (a typo should not become a failed run later).
  const named: string[] = [];
  for (const k of CELL_PARAMS) if (typeof parsed.params[k] === 'string') named.push(parsed.params[k] as string);
  const inputs = parsed.params['inputs'];
  if (Array.isArray(inputs)) for (const c of inputs) if (typeof c === 'string') named.push(c);
  for (const c of named) {
    const key = engineKeyOf(c);
    if (!ctx.evaluation.has(key) && !ctx.bundle.variables.some((v) => v.id === symbolOf(key))) return reject(call, COPY.noSuchCell);
  }
  return { tool: 'run_solver', args: argsOf(call), status: 'ok', solver: { problem, params: parsed.params } };
}

function validateExplain(call: ExplainCall, ctx: ValidateContext): ValidatedCall {
  const key = engineKeyOf(call.cell);
  if (!ctx.evaluation.has(key)) return reject(call, COPY.noSuchCell);
  return { tool: 'explain', args: argsOf(call), status: 'ok', cell: key };
}

/**
 * Every call, in order. A `(var, member)` asked twice rejects both copies. A reply with more calls than `maxCalls` is the
 * caller's failed job, not something this function trims.
 */
export function validateCalls(calls: readonly AskCall[], ctx: ValidateContext): ValidatedCall[] {
  const out = calls.map((call): ValidatedCall => {
    switch (call.tool) {
      case 'set_input':
        return validateSetInput(call, ctx);
      case 'run_solver':
        return validateSolver(call, ctx);
      case 'explain':
        return validateExplain(call, ctx);
      default:
        return reject(call as AskCall, COPY.tooMany);
    }
  });
  const seen = new Map<string, number[]>();
  out.forEach((v, i) => {
    if (v.change === undefined) return;
    const k = cellOf(v.change.var, v.change.member);
    seen.set(k, [...(seen.get(k) ?? []), i]);
  });
  for (const idx of seen.values()) {
    if (idx.length < 2) continue;
    for (const i of idx) out[i] = { tool: 'set_input', args: out[i]!.args, status: 'rejected', reason: COPY.duplicate };
  }
  return out;
}

/** The input changes of the calls that passed. */
export const okChanges = (validated: readonly ValidatedCall[]) =>
  validated.flatMap((v) => (v.status === 'ok' && v.change !== undefined ? [v.change] : []));
