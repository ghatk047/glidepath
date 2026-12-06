import type { ModelBundle, TenantMembers, VariableDef } from '@glidepath/spec';
import { describe, expect, it } from 'vitest';
import { askCellKey, buildCatalog, composeAnswer, guardSummary, hasNumber, okChanges, previewAsk, validateCalls } from './index';
import type { AnswerPart, AskCall, ValidateContext, ValidatedCall } from './index';

/** The toy registry of the ASK-01 design: lev.L03.pct [0, 0.7], lev.start[lever] int [1, 12], base.onshore_contr = 280 FTE. */
const v = (over: Partial<VariableDef> & { id: string }): VariableDef => ({
  kind: 'decision', label: over.id, unit: 'x', type: 'number', dims: [], min: null, max: null, step: null, layer: 'levers', role: 'driver',
  ui: { control: 'slider', hero: false }, scenario_varies: true, ...over,
});
const bundle = {
  variables: [
    v({ id: 'lev.L03.pct', label: 'Share moved offshore', unit: '%', min: 0, max: 0.7 }),
    v({ id: 'lev.start', label: 'Start month in 2027', unit: 'month', type: 'int', dims: ['lever'], min: 1, max: 12 }),
    v({ id: 'g.target_net', label: 'Net target', unit: '$M', kind: 'estimate', min: 0, max: 500 }),
    v({ id: 'sim.trials', label: 'Trials', unit: '#', kind: 'simulation', min: 100, max: 10000 }),
    v({ id: 'pl.cell', label: 'Plan cell', unit: '#', dims: ['akey'], min: 0, max: 10 }),
  ],
  nodes: [
    { id: 'base.onshore_contr', dims: [], unit: 'FTE', label: 'Onshore contractors', layer: 'baseline', output: false },
    { id: 'res.net', dims: [], unit: '$M', label: 'Net savings', layer: 'results', output: true },
    { id: 'res.gap', dims: [], unit: '$M', label: 'Gap to the bar', layer: 'results', output: true },
  ],
  dimensions: [],
} as unknown as ModelBundle;
const members: TenantMembers = { lever: [{ id: 'L03', label: 'Offshore support' }, { id: 'L04' }] };

const values = new Map<string, number>([['lev.L03.pct', 0.2], ['lev.start[L03]', 3], ['lev.start[L04]', 4], ['g.target_net', 120], ['pl.cell[x]', 2]]);
const ev = new Map<string, number>([['base.onshore_contr', 280], ['res.net', 100], ['res.gap', 20]]);
const evaluation = { has: (c: string) => ev.has(c), get: (c: string) => ev.get(c)! };
const ctx: ValidateContext = {
  bundle, members, evaluation,
  current: (c) => values.get(c),
  checkSolver: (problem, params) => (problem === 'goal_seek' && typeof params['target'] !== 'number' ? { ok: false, reason: 'target is required' } : { ok: true, params }),
};
const one = (call: AskCall): ValidatedCall => validateCalls([call], ctx)[0]!;

describe('validateCalls', () => {
  it('a count converted with per: 200 of 280 is 0.714..., outside [0, 0.7]; 140 is 0.5', () => {
    const bad = one({ tool: 'set_input', var: 'lev.L03.pct', op: 'set', value: 200, per: 'base.onshore_contr', unit: 'FTE' });
    expect(bad.status).toBe('rejected');
    expect(bad.reason).toMatch(/allowed range \(0 to 0\.7\)/);
    const good = one({ tool: 'set_input', var: 'lev.L03.pct', op: 'set', value: 140, per: 'base.onshore_contr', unit: 'FTE' });
    expect(good).toMatchObject({ status: 'ok', change: { var: 'lev.L03.pct', member: '', from: 0.2, to: 0.5 } });
  });

  it('a start month for a lever is ok, with the member label; a fraction on an int input is rejected', () => {
    expect(one({ tool: 'set_input', var: 'lev.start', member: 'L03', op: 'set', value: 4 })).toMatchObject({
      status: 'ok', change: { member: 'L03', memberLabel: 'Offshore support', from: 3, to: 4 },
    });
    expect(one({ tool: 'set_input', var: 'lev.start', member: 'L03', op: 'set', value: 4.5 }).reason).toMatch(/whole numbers/);
  });

  it('add and scale start from the current value; an int result must be whole', () => {
    expect(one({ tool: 'set_input', var: 'lev.start', member: 'L04', op: 'add', value: 2 })).toMatchObject({ status: 'ok', change: { from: 4, to: 6 } });
    expect(one({ tool: 'set_input', var: 'lev.start', member: 'L04', op: 'scale', value: 1.5 })).toMatchObject({ status: 'ok', change: { to: 6 } });
    expect(one({ tool: 'set_input', var: 'lev.start', member: 'L04', op: 'scale', value: 1.1 }).status).toBe('rejected');
    expect(one({ tool: 'set_input', var: 'lev.start', member: 'L04', op: 'add', value: 20 }).reason).toMatch(/allowed range \(1 to 12\)/);
  });

  it('rejects an unknown var, an unknown member, a missing member, a member on a scalar and a simulation-kind var', () => {
    expect(one({ tool: 'set_input', var: 'nope', op: 'set', value: 1 }).reason).toMatch(/No such input/);
    expect(one({ tool: 'set_input', var: 'lev.start', member: 'L99', op: 'set', value: 4 }).reason).toMatch(/No such member/);
    expect(one({ tool: 'set_input', var: 'lev.start', op: 'set', value: 4 }).reason).toMatch(/needs a member/);
    expect(one({ tool: 'set_input', var: 'lev.L03.pct', member: 'L03', op: 'set', value: 0.1 }).reason).toMatch(/no members/);
    expect(one({ tool: 'set_input', var: 'sim.trials', op: 'set', value: 500 }).reason).toMatch(/not an input you can change/);
    expect(one({ tool: 'set_input', var: 'res.net', op: 'set', value: 500 }).status).toBe('rejected');
  });

  it('a member of a dimension the tenant does not list needs a current value; add without one is rejected', () => {
    expect(one({ tool: 'set_input', var: 'pl.cell', member: 'x', op: 'set', value: 3 }).status).toBe('ok');
    expect(one({ tool: 'set_input', var: 'pl.cell', member: 'y', op: 'set', value: 3 }).status).toBe('rejected');
    expect(one({ tool: 'set_input', var: 'lev.start', member: 'L03', op: 'add', value: 1 }).status).toBe('ok');
    const noCurrent = { ...ctx, current: () => undefined };
    expect(validateCalls([{ tool: 'set_input', var: 'g.target_net', op: 'add', value: 5 }], noCurrent)[0]!.reason).toMatch(/no current value/);
  });

  it('per: a unit mismatch, an unknown cell, a missing unit and a non-finite value are rejected', () => {
    expect(one({ tool: 'set_input', var: 'lev.L03.pct', op: 'set', value: 10, per: 'base.onshore_contr', unit: '$M' }).reason).toMatch(/unit does not match/);
    expect(one({ tool: 'set_input', var: 'lev.L03.pct', op: 'set', value: 10, per: 'base.nothing', unit: 'FTE' }).reason).toMatch(/not in this model/);
    expect(one({ tool: 'set_input', var: 'lev.L03.pct', op: 'set', value: 10, per: 'base.onshore_contr' }).reason).toMatch(/needs its unit/);
    expect(one({ tool: 'set_input', var: 'lev.L03.pct', op: 'set', value: Number.NaN }).reason).toMatch(/not a finite/);
    // the wire form of a scalar cell works too
    expect(one({ tool: 'set_input', var: 'lev.L03.pct', op: 'set', value: 28, per: 'base.onshore_contr[]', unit: 'FTE' }).status).toBe('ok');
  });

  it('a (var, member) asked twice rejects both copies; other calls are untouched', () => {
    const out = validateCalls(
      [
        { tool: 'set_input', var: 'lev.start', member: 'L03', op: 'set', value: 4 },
        { tool: 'set_input', var: 'lev.start', member: 'L03', op: 'set', value: 5 },
        { tool: 'set_input', var: 'lev.start', member: 'L04', op: 'set', value: 5 },
      ],
      ctx,
    );
    expect(out.map((x) => x.status)).toEqual(['rejected', 'rejected', 'ok']);
    expect(out[0]!.reason).toMatch(/twice/);
    expect(okChanges(out)).toHaveLength(1);
  });

  it('run_solver: only the allowlist, and params go through the contract check; explain needs an existing cell', () => {
    expect(one({ tool: 'run_solver', problem: 'monte_carlo' }).reason).toMatch(/not available/);
    expect(one({ tool: 'run_solver', problem: 'goal_seek', params: {} }).reason).toBe('target is required');
    expect(one({ tool: 'run_solver', problem: 'goal_seek', params: { target: 0, var: 'lev.L03.pct', output: 'res.gap[]' } })).toMatchObject({ status: 'ok', solver: { problem: 'goal_seek' } });
    expect(one({ tool: 'run_solver', problem: 'goal_seek', params: { target: 0, var: 'lev.typo', output: 'res.gap[]' } }).reason).toMatch(/No such cell/);
    expect(one({ tool: 'run_solver', problem: 'wave_plan' }).status).toBe('ok');
    expect(one({ tool: 'explain', cell: 'res.gap[]' })).toMatchObject({ status: 'ok', cell: 'res.gap' });
    expect(one({ tool: 'explain', cell: 'res.nothing[]' }).status).toBe('rejected');
  });
});

describe('guardSummary', () => {
  it('lets prose without a number through', () => {
    expect(guardSummary('Gap is driven by labour')).toEqual({ summary: 'Gap is driven by labour', summaryBlocked: false });
  });
  it.each(['about $24M', 'twenty percent', '3 levers', 'a 5% move', 'one tower', 'half of it', 'in Q2', 'ten', '½ of it', 'EUR €1m'])('drops %s whole', (s) => {
    expect(guardSummary(s)).toEqual({ summary: null, summaryBlocked: true });
    expect(hasNumber(s)).toBe(true);
  });
  it('drops an over-long summary and treats empty as nothing, not as blocked', () => {
    expect(guardSummary('x '.repeat(200)).summaryBlocked).toBe(true);
    expect(guardSummary('  ')).toEqual({ summary: null, summaryBlocked: false });
    expect(guardSummary(undefined)).toEqual({ summary: null, summaryBlocked: false });
  });
});

describe('composeAnswer', () => {
  const model = {
    evaluate: (vals: ReadonlyMap<string, number>) => {
      const m = new Map(ev);
      m.set('res.net', 100 + (vals.get('lev.L03.pct') ?? 0) * 100);
      m.set('res.gap', 20 - (vals.get('lev.L03.pct') ?? 0) * 100);
      return { has: (c: string) => m.has(c), get: (c: string) => m.get(c)! };
    },
    upstream: () => [],
    explain: (cell: string) => ({ label: cell === 'res.gap' ? 'Gap to the bar' : cell, unit: '$M', value: 20, drivers: [{ cell: 'lev.L03.pct', label: 'Share moved offshore', unit: '%', value: 0.2, sensitivity: 3 }, { cell: 'g.target_net', label: 'Net target', unit: '$M', value: 120, sensitivity: 1 }] }),
  };
  const run = (calls: AskCall[]) => {
    const validated = validateCalls(calls, ctx);
    const { preview, after } = previewAsk({ model: model as never, bundle, members, values, overrides: new Map(), changes: okChanges(validated) });
    return { validated, preview, after };
  };
  const texts = (parts: readonly AnswerPart[]) => parts.filter((p) => p.kind === 'text').map((p) => (p as { text: string }).text);

  it('a what-if: the label, from -> to, then net savings and its delta, every number from the evaluation', () => {
    const { validated, preview } = run([{ tool: 'set_input', var: 'lev.L03.pct', op: 'set', value: 0.5 }]);
    expect(preview.results.find((r) => r.node === 'res.net')).toMatchObject({ before: 120, after: 150, delta: 30 });
    const parts = composeAnswer({ intent: 'what_if', validated, preview });
    expect(parts[0]).toEqual({ kind: 'label', text: 'Share moved offshore' });
    expect(parts.find((p) => p.kind === 'delta')).toMatchObject({ cell: 'lev.L03.pct[]', from: 0.2, to: 0.5, unit: '%' });
    expect(parts.filter((p) => p.kind === 'value')).toEqual([{ kind: 'value', cell: 'res.net[]', value: 150, unit: '$M' }]);
  });

  it('property: text parts never hold a digit, and every number is one the evaluation or the registry produced', () => {
    const asks: AskCall[][] = [
      [{ tool: 'set_input', var: 'lev.start', member: 'L03', op: 'set', value: 4 }],
      [{ tool: 'set_input', var: 'lev.L03.pct', op: 'set', value: 140, per: 'base.onshore_contr', unit: 'FTE' }, { tool: 'run_solver', problem: 'wave_plan' }],
      [{ tool: 'set_input', var: 'lev.L03.pct', op: 'set', value: 200, per: 'base.onshore_contr', unit: 'FTE' }],
      [{ tool: 'explain', cell: 'res.gap[]' }],
      [],
      [{ tool: 'run_solver', problem: 'nope' }],
    ];
    for (const intent of ['what_if', 'explain', 'solve', 'unsupported'] as const)
      for (const calls of asks) {
        const { validated, preview, after } = run(calls);
        const facts = validated.filter((x) => x.status === 'ok' && x.cell !== undefined).map((x) => model.explain(x.cell!));
        for (const applied of [false, true]) {
          const parts = composeAnswer({ intent, validated, preview, facts: facts.map((f, i) => ({ ...f, cell: validated.filter((x) => x.cell)[i]!.cell!, value: f.value, drivers: f.drivers })), applied });
          for (const t of texts(parts)) expect(t, `${intent} ${JSON.stringify(calls)}`).not.toMatch(/[0-9]/);
          const allowed = new Set<number>([...ev.values(), ...values.values(), ...preview.results.flatMap((r) => [r.before, r.after]), ...validated.flatMap((x) => (x.change ? [x.change.to] : [])), after.get('res.net'), 0.2, 120, 20]);
          for (const p of parts) {
            if (p.kind === 'value') expect(allowed.has(p.value), `value ${p.value}`).toBe(true);
            if (p.kind === 'delta') expect(allowed.has(p.from) && allowed.has(p.to)).toBe(true);
          }
        }
      }
  });

  it('explain: the label, its value and the top drivers from the engine; unsupported and all-rejected say so', () => {
    const { validated } = run([{ tool: 'explain', cell: 'res.gap[]' }]);
    const parts = composeAnswer({ intent: 'explain', validated, facts: [{ cell: 'res.gap', label: 'Gap to the bar', unit: '$M', value: 20, drivers: [{ cell: 'lev.L03.pct', label: 'Share moved offshore', unit: '%', value: 0.2 }, { cell: 'x', label: 'Skipped', unit: '', value: null }] }] });
    expect(parts.map((p) => p.kind)).toEqual(['label', 'text', 'value', 'text', 'label', 'text', 'value', 'text']);
    expect(composeAnswer({ intent: 'unsupported', validated: [] })).toEqual([{ kind: 'text', text: 'No model input matches that question.' }]);
    const bad = run([{ tool: 'set_input', var: 'nope', op: 'set', value: 1 }]);
    expect(texts(composeAnswer({ intent: 'what_if', validated: bad.validated, preview: bad.preview })).join('')).toMatch(/Nothing to change/);
  });

  it('a solver call reads Will start before the apply and Started after', () => {
    const { validated, preview } = run([{ tool: 'run_solver', problem: 'wave_plan' }]);
    expect(texts(composeAnswer({ intent: 'solve', validated, preview })).join('')).toMatch(/Will start/);
    expect(texts(composeAnswer({ intent: 'solve', validated, preview, applied: true })).join('')).toMatch(/Started/);
  });
});

describe('buildCatalog', () => {
  it('holds ids, labels, units and bounds, no values; only decision and estimate inputs; scalar quantity nodes', () => {
    const c = buildCatalog(bundle, members);
    expect(c.variables.map((x) => x.id)).toEqual(['lev.L03.pct', 'lev.start', 'g.target_net', 'pl.cell']);
    expect(c.variables.find((x) => x.id === 'lev.start')).toMatchObject({ int: true, min: 1, max: 12, dims: ['lever'] });
    expect(c.members['lever']).toEqual([{ id: 'L03', label: 'Offshore support' }, { id: 'L04', label: 'L04' }]);
    expect(c.quantities).toEqual([{ id: 'base.onshore_contr', label: 'Onshore contractors', unit: 'FTE' }]);
    expect(c.outputs.map((x) => x.id)).toEqual(['res.net', 'res.gap']);
    expect(c.planYearNote).toBe('lev.start is month 1..12; Q1=1, Q2=4, Q3=7, Q4=10');
    expect(JSON.stringify(c)).not.toMatch(/280|"value"/);
  });
});

describe('contract cell keys of answer parts', () => {
  it('a scalar engine key gets [], a member key is kept, so every part is a valid contract CellKey', () => {
    expect(askCellKey('res.net')).toBe('res.net[]');
    expect(askCellKey('lev.start[L03]')).toBe('lev.start[L03]');
    const parts = composeAnswer({
      intent: 'what_if',
      validated: [{ tool: 'set_input', args: {}, status: 'ok', change: { var: 'lev.start', member: 'L03', label: 'Start', memberLabel: 'Cloud', unit: 'month', from: 3, to: 4 } }],
    });
    expect(parts.find((p) => p.kind === 'delta')).toMatchObject({ cell: 'lev.start[L03]' });
  });
});
