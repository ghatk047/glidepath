/**
 * The formula with its numbers (UAT batch 1, item 7): a cell's chosen expression broken into its top-level operands,
 * each with its words (spec labels) and its value in the evaluation, e.g. `lev.iy[L05] = lev.rr * lev.ramp_factor *
 * lev.realize` → "Run-rate annual saving $29.4M × Share of run-rate realised in CY27 0.8 × Realisation multiplier 1".
 * The values are those of the evaluation: a cell's own value, else the operand re-evaluated from the cell's resolved
 * expression with Python float semantics (display only; the evaluation itself never uses this). Parts carry raw
 * numbers and units: formatting is the presentation tier's.
 */
import type { DimId } from '@glidepath/spec';
import type { Cell, Resolved } from '../expand';
import { pyMax, pyMin, pySum, pyTruthy } from '../eval/pyops';
import { BINDING_POWER, type Ast, type BinOp } from '../parse';
import type { CalcPart, CellKey, Evaluation } from '../types';
import { catalogOf, type Catalog, type CatalogSource } from './catalog';
import { formulaInWords } from './words';

/** Operators shown between operands. */
const OP_TEXT: Readonly<Partial<Record<BinOp, string>>> = { '+': '+', '-': '−', '*': '×', '/': '÷' };
/** Argument positions of `IF(cond, then, else)` and `SAFEDIV(num, den, alt)`. */
const IF_THEN = 1;
const IF_ELSE = 2;
const IF_ARITY = 3;
const SAFEDIV_ALT = 2;
const PAIR = 2;
/** Aggregates with at most this many terms list them; longer ones read "the sum of N <dim>". */
export const CALC_LIST_TERMS = 6;

/** The value of a resolved expression in `at`, Python float semantics; NaN when it cannot be computed. */
export function valueOfResolved(e: Resolved, at: Evaluation): number {
  try {
    return evalResolved(e, at);
  } catch {
    return Number.NaN;
  }
}

function num(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return Number.NaN;
}

function evalResolved(e: Resolved, at: Evaluation): number {
  switch (e.kind) {
    case 'const':
      return num(e.value);
    case 'cell':
      return at.has(e.key) ? at.get(e.key) : Number.NaN;
    case 'missing':
      return Number.NaN;
    case 'neg':
      return -evalResolved(e.arg, at);
    case 'bin': {
      const a = evalResolved(e.left, at);
      const b = evalResolved(e.right, at);
      switch (e.op) {
        case '+':
          return a + b;
        case '-':
          return a - b;
        case '*':
          return a * b;
        case '/':
          return b === 0 ? Number.NaN : a / b;
        case '^':
          return a ** b;
        case '==':
          return a === b ? 1 : 0;
        case '!=':
          return a !== b ? 1 : 0;
        case '<':
          return a < b ? 1 : 0;
        case '<=':
          return a <= b ? 1 : 0;
        case '>':
          return a > b ? 1 : 0;
        case '>=':
          return a >= b ? 1 : 0;
      }
      return Number.NaN;
    }
    case 'call': {
      const arg = (i: number) => evalResolved(e.args[i]!, at);
      switch (e.fn) {
        case 'IF':
          return pyTruthy(arg(0)) ? arg(IF_THEN) : arg(IF_ELSE);
        case 'SAFEDIV': {
          const b = arg(1);
          return b === 0 ? (e.args.length > SAFEDIV_ALT ? arg(SAFEDIV_ALT) : 0) : arg(0) / b;
        }
        case 'MIN':
          return pyMin(e.args.map((_, i) => arg(i)));
        case 'MAX':
          return pyMax(e.args.map((_, i) => arg(i)));
        case 'ABS':
          return Math.abs(arg(0));
        case 'AND':
          return e.args.every((_, i) => pyTruthy(arg(i))) ? 1 : 0;
        case 'OR':
          return e.args.some((_, i) => pyTruthy(arg(i))) ? 1 : 0;
        case 'NOT':
          return pyTruthy(arg(0)) ? 0 : 1;
      }
      return Number.NaN;
    }
    case 'agg': {
      const xs = e.terms.map((t) => evalResolved(t, at));
      if (e.fn === 'SUM') return pySum(xs);
      if (xs.length === 0) return 0;
      return e.fn === 'MAXOVER' ? pyMax(xs) : pyMin(xs);
    }
  }
}

const finite = (n: number): number | null => (Number.isFinite(n) ? n : null);

/** A top-level chain of one precedence level (`a * b / c`), left-associative as parsed, flattened. */
function chain(ast: Ast, res: Resolved): { asts: Ast[]; res: Resolved[]; ops: BinOp[] } | null {
  if (ast.kind !== 'bin' || res.kind !== 'bin' || OP_TEXT[ast.op] === undefined) return null;
  const bp = BINDING_POWER[ast.op];
  const asts: Ast[] = [];
  const rs: Resolved[] = [];
  const ops: BinOp[] = [];
  let a: Ast = ast;
  let r: Resolved = res;
  while (a.kind === 'bin' && r.kind === 'bin' && OP_TEXT[a.op] !== undefined && BINDING_POWER[a.op] === bp && a.op === r.op) {
    asts.unshift(a.right);
    rs.unshift(r.right);
    ops.unshift(a.op);
    a = a.left;
    r = r.left;
  }
  asts.unshift(a);
  rs.unshift(r);
  return { asts, res: rs, ops };
}

interface Ctx {
  readonly catalog: Catalog;
  readonly dims: readonly DimId[];
  readonly at: Evaluation;
  /** The explained cell's unit: an operand of a sum or a difference has it too. */
  readonly unit: string;
}

/** One operand as a value part: its words and its value (a cell's own unit; a sum's operand, the sum's unit). */
function operand(ast: Ast, res: Resolved, c: Ctx, additive: boolean): CalcPart {
  const words = ast.kind === 'num' ? '' : formulaInWords(ast, c.catalog, c.dims);
  if (res.kind === 'cell') {
    const s = c.catalog.symbol(res.key);
    return { kind: 'value', label: words || s.label, value: finite(valueOfResolved(res, c.at)), unit: s.unit, cell: res.key };
  }
  const unit = res.kind === 'const' ? '' : additive ? c.unit : '';
  return { kind: 'value', label: words, value: finite(valueOfResolved(res, c.at)), unit, cell: null };
}

function parts(ast: Ast, res: Resolved, c: Ctx): CalcPart[] {
  const ch = chain(ast, res);
  if (ch) {
    const additive = ch.ops.every((o) => o === '+' || o === '-');
    const out: CalcPart[] = [];
    ch.asts.forEach((a, i) => {
      if (i > 0) out.push({ kind: 'text', text: ` ${OP_TEXT[ch.ops[i - 1]!]!} ` });
      out.push(operand(a, ch.res[i]!, c, additive));
    });
    return out;
  }
  if (ast.kind === 'call' && res.kind === 'call' && ast.fn === res.fn) {
    if (res.fn === 'IF' && ast.args.length === IF_ARITY) {
      const taken = pyTruthy(valueOfResolved(res.args[0]!, c.at)) ? IF_THEN : IF_ELSE;
      const cond = formulaInWords(ast.args[0]!, c.catalog, c.dims);
      return [
        { kind: 'text', text: taken === IF_THEN ? `since ${cond}: ` : `since not (${cond}): ` },
        ...parts(ast.args[taken]!, res.args[taken]!, c),
      ];
    }
    if (res.fn === 'SAFEDIV' && ast.args.length >= PAIR) {
      return [operand(ast.args[0]!, res.args[0]!, c, false), { kind: 'text', text: ` ${OP_TEXT['/']} ` }, operand(ast.args[1]!, res.args[1]!, c, false)];
    }
    if ((res.fn === 'MIN' || res.fn === 'MAX') && ast.args.length === res.args.length && ast.args.length > 1) {
      const out: CalcPart[] = [{ kind: 'text', text: res.fn === 'MIN' ? 'the smaller of ' : 'the larger of ' }];
      ast.args.forEach((a, i) => {
        if (i > 0) out.push({ kind: 'text', text: i === ast.args.length - 1 ? ' and ' : ', ' });
        out.push(operand(a, res.args[i]!, c, true));
      });
      return out;
    }
  }
  if (ast.kind === 'agg' && res.kind === 'agg') {
    const over = c.catalog.dim(ast.dim);
    if (res.terms.length > 0 && res.terms.length <= CALC_LIST_TERMS && res.terms.every((t) => t.kind === 'cell')) {
      const out: CalcPart[] = [];
      res.terms.forEach((t, i) => {
        if (i > 0) out.push({ kind: 'text', text: res.fn === 'SUM' ? ' + ' : ', ' });
        const key = (t as Extract<Resolved, { kind: 'cell' }>).key;
        out.push({ kind: 'value', label: cellLabel(c.catalog, key), value: finite(valueOfResolved(t, c.at)), unit: c.catalog.symbol(key).unit, cell: key });
      });
      return res.fn === 'SUM' ? out : [{ kind: 'text', text: res.fn === 'MAXOVER' ? 'the largest of ' : 'the smallest of ' }, ...out];
    }
    const word = res.fn === 'SUM' ? 'the sum' : res.fn === 'MAXOVER' ? 'the largest' : 'the smallest';
    return [{ kind: 'text', text: `${word} over ${res.terms.length} of ${over} (listed under Upstream)` }];
  }
  return [operand(ast, res, c, true)];
}

/** "Member · Symbol label" for a cell key (`base.cy26[L012]` → "Base salaries - … · CY26 outlay of the line"). */
export function cellLabel(catalog: Catalog, key: CellKey): string {
  const s = catalog.symbol(key);
  const dims = catalog.symbols.get(s.id)?.dims ?? [];
  const open = key.indexOf('[');
  if (open < 0 || dims.length === 0) return s.label;
  const members = key.slice(open + 1, -1).split(',');
  const names = members.map((m, i) => catalog.memberName(dims[i], m) ?? m);
  return `${names.join(', ')} · ${s.label}`;
}

/**
 * The cell's formula with its numbers: text and value parts, in reading order. Null for a pinned cell (its
 * expression was not evaluated) and when the evaluation lacks the cell.
 */
export function calcOf(cell: Cell, catalog: Catalog, at: Evaluation, unit: string): CalcPart[] | null {
  if (at.overrides.has(cell.key) || !at.has(cell.key)) return null;
  return parts(cell.ast, cell.resolved, { catalog, dims: cell.node.dims ?? [], at, unit });
}

/**
 * `cellLabel` for a compiled model (its catalog of spec labels and tenant member labels); the key itself for a model
 * that carries no bundle and members.
 */
export function cellLabelOf(model: object, key: CellKey): string {
  const src = model as Partial<CatalogSource>;
  if (!src.bundle || !src.members) return key;
  return cellLabel(catalogOf(src as CatalogSource), key);
}
