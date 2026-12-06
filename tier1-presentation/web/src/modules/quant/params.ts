import {
  ConfidenceParams,
  CvarFrontierParams,
  RobustPlanParams,
  SobolParams,
  type SolverDetail,
  type SolverSpec,
} from '@glidepath/api-contract';

/**
 * The worker problems of the Quant lab (QNT-02, QNT-03; CNF-01: the bad-year plan and the confidence test), run
 * through `POST /solver-runs`.
 */
export type QuantProblem = 'cvar_frontier' | 'sobol' | 'robust_plan' | 'confidence';
export const QUANT_PROBLEMS: readonly QuantProblem[] = ['cvar_frontier', 'sobol', 'robust_plan', 'confidence'];

export type FieldKey = 'scenarios' | 'points' | 'alpha' | 'seed' | 'top' | 'samples' | 'bar';

/** A stress family's edited range (the sliders of the confidence card); only edited families are sent. */
export type PriorEdits = Readonly<Record<string, { min: number; mode: number; max: number }>>;

export interface FieldDef {
  readonly key: FieldKey;
  /** Short visible label. */
  readonly label: string;
  /** Accessible name (the visible label spelled out). */
  readonly name: string;
  readonly integer: boolean;
}

/**
 * The run bar's fields per problem, by the contract's parameter names. They start blank: the contract holds no
 * default values (optional parameters are tier 2's to default), so a blank field is left out of the request and
 * tier 2 applies its own. The values tier 2 used last show as placeholders (`effective`).
 */
export const FIELDS: Readonly<Record<QuantProblem, readonly FieldDef[]>> = {
  cvar_frontier: [
    { key: 'scenarios', label: 'Scenarios', name: 'Monte Carlo scenarios', integer: true },
    { key: 'points', label: 'Points', name: 'Frontier points', integer: true },
    { key: 'alpha', label: 'Alpha', name: 'Tail level alpha', integer: false },
    { key: 'seed', label: 'Seed', name: 'Seed', integer: true },
  ],
  sobol: [
    { key: 'top', label: 'Inputs', name: 'Inputs, top N by swing', integer: true },
    { key: 'samples', label: 'N', name: 'Base sample size N', integer: true },
    { key: 'seed', label: 'Seed', name: 'Seed', integer: true },
  ],
  robust_plan: [
    { key: 'bar', label: 'Bar $M', name: 'Bar the worst 5% average must clear, $M', integer: false },
    { key: 'scenarios', label: 'Futures', name: 'Simulated futures', integer: true },
    { key: 'seed', label: 'Seed', name: 'Seed', integer: true },
  ],
  confidence: [
    { key: 'bar', label: 'Bar $M', name: 'Bar the probability is read at, $M', integer: false },
    { key: 'samples', label: 'N', name: 'Base sample size N', integer: true },
    { key: 'seed', label: 'Seed', name: 'Seed', integer: true },
  ],
};

/** The worst-case set as edited on screen: only what differs from tier 2's defaults is sent. */
export interface WorstSet {
  /** Reach by family id (the stepper's value). */
  readonly reach: Readonly<Record<string, number>>;
  /** Most families off centre at once; null = tier 2's default. */
  readonly atOnce: number | null;
}

/** `robust_plan` in mode `worst_case`: `{mode}` alone for an untouched set (the key the look-up files it under). */
function worstSpec(worst: WorstSet): SpecOutcome {
  const families = Object.fromEntries(Object.entries(worst.reach).map(([id, reach]) => [id, { reach }]));
  const set = {
    ...(Object.keys(families).length > 0 ? { families } : {}),
    ...(worst.atOnce === null ? {} : { atOnce: worst.atOnce }),
  };
  const parsed = RobustPlanParams.safeParse({ mode: 'worst_case', ...(Object.keys(set).length > 0 ? { set } : {}) });
  if (!parsed.success) return { ok: false, errors: {} };
  return { ok: true, spec: { problem: 'robust_plan', params: parsed.data } as SolverSpec };
}

/** What the user typed, by field; '' or absent = tier 2's default. */
export type Draft = Partial<Record<FieldKey, string>>;
export type FieldErrors = Partial<Record<FieldKey, string>>;

export type SpecOutcome =
  | { readonly ok: true; readonly spec: SolverSpec }
  | { readonly ok: false; readonly errors: FieldErrors };

/**
 * The run bar as a contract spec: only the fields the user filled, each checked by the contract's own schema
 * (`CvarFrontierParams`, `SobolParams`, `RobustPlanParams`, `ConfidenceParams`), so tier 1 holds no bounds of its own. An untouched bar sends `{}`, the
 * same key the look-up (API-13) and the demo cache use.
 */
export function toSpec(problem: QuantProblem, draft: Draft, notNumber: string, priors?: PriorEdits, worst?: WorstSet): SpecOutcome {
  if (problem === 'robust_plan' && worst !== undefined) return worstSpec(worst);
  const params: Record<string, unknown> = {};
  const errors: FieldErrors = {};
  for (const f of FIELDS[problem]) {
    const text = (draft[f.key] ?? '').trim();
    if (text === '') continue;
    const value = Number(text);
    if (!Number.isFinite(value)) errors[f.key] = notNumber;
    else params[f.key] = value;
  }
  if (problem === 'confidence' && priors !== undefined && Object.keys(priors).length > 0) {
    Object.assign(params, { priors });
  }
  const schema = { cvar_frontier: CvarFrontierParams, sobol: SobolParams, robust_plan: RobustPlanParams, confidence: ConfidenceParams }[problem];
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = issue.path[0] as FieldKey | undefined;
      if (key && errors[key] === undefined) errors[key] = issue.message;
    }
  }
  if (Object.keys(errors).length > 0 || !parsed.success) return { ok: false, errors };
  return { ok: true, spec: { problem, params: parsed.data } as SolverSpec };
}

/** The values tier 2 ran the last result with, from its `detail` (placeholders of the blank fields). */
export function effective(detail: SolverDetail | undefined): Partial<Record<FieldKey, number>> {
  if (detail?.problem === 'cvar_frontier')
    return { scenarios: detail.scenarios, points: detail.points.length, alpha: detail.alpha, seed: detail.seed };
  if (detail?.problem === 'sobol') return { top: detail.rows.length, samples: detail.samples, seed: detail.seed };
  if (detail?.problem === 'robust_plan') return { bar: detail.bar, scenarios: detail.scenarios, seed: detail.seed };
  if (detail?.problem === 'confidence') return { bar: detail.bar, samples: detail.samples, seed: detail.seed };
  return {};
}
