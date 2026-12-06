import { z } from 'zod';
import { ChecklistStepId } from '../onboarding/checklist';
import generateJson from './generate.json';

/**
 * ONB-02 `tenant.generate` as data: the step keys and labels the brewing screen shows (contract `TenantStep`), the
 * checklist sections each model step drafts, which client types count as airlines, the neutral values of the
 * airline-only corporate drivers (NXT Assumptions 1), which sourcing dimensions are drafted or copied, and the size of
 * the worked example. Code only reads `generate.json`.
 */

/** The step keys of contract `TenantStep`, in order. */
export const GENERATE_STEP_KEYS = ['profile', 'baseline', 'org', 'vendors', 'drivers', 'levers', 'validate', 'apply'] as const;
export const GenerateStepKey = z.enum(GENERATE_STEP_KEYS);
export type GenerateStepKey = z.infer<typeof GenerateStepKey>;

/** The steps that call the model (the rest, validate and apply, run in the worker). */
export const MODEL_STEP_KEYS = ['profile', 'baseline', 'org', 'vendors', 'drivers', 'levers'] as const satisfies readonly GenerateStepKey[];
export type ModelStepKey = (typeof MODEL_STEP_KEYS)[number];

const StepDef = z.strictObject({
  key: GenerateStepKey,
  label: z.string().regex(/^[^\r\n]{1,80}$/),
  /** The checklist sections (spec 07 §2) whose seed part this step drafts. */
  checklist: z.array(ChecklistStepId),
  /** The step may search the web (when the provider offers it). */
  research: z.boolean(),
});

const GenerateConfigSchema = z
  .strictObject({
    source: z.string(),
    steps: z.array(StepDef),
    airlineClientTypes: z.array(z.string().min(1)).min(1),
    neutral: z.strictObject({ note: z.string(), values: z.record(z.string().min(1), z.number()) }),
    sourcing: z.strictObject({
      drafted: z.array(z.string().min(1)),
      copied: z.array(z.string().min(1)),
      note: z.string(),
    }),
    workedExample: z.strictObject({ membersPerDim: z.number().int().positive(), cellsPerValue: z.number().int().positive() }),
    /** UAT-03: what marks a source as an annual report, 10-K, 20-F or investor presentation (lowercase substrings). */
    research: z.strictObject({ note: z.string(), filingMarkers: z.array(z.string().min(1)).min(1) }),
  })
  .superRefine((c, ctx) => {
    const keys = c.steps.map((s) => s.key);
    if (JSON.stringify(keys) !== JSON.stringify(GENERATE_STEP_KEYS))
      ctx.addIssue({ code: 'custom', path: ['steps'], message: `steps must be ${GENERATE_STEP_KEYS.join(', ')} in order` });
    const owned = c.steps.flatMap((s) => s.checklist);
    if (new Set(owned).size !== owned.length) ctx.addIssue({ code: 'custom', path: ['steps'], message: 'a checklist section is drafted by two steps' });
  });
export type GenerateConfig = z.infer<typeof GenerateConfigSchema>;
export type GenerateStepDef = z.infer<typeof StepDef>;

export const parseGenerateConfig = (raw: unknown): GenerateConfig => GenerateConfigSchema.parse(raw);

/** `generate.json`, parsed once. */
export const GENERATE_CONFIG: GenerateConfig = parseGenerateConfig(generateJson);

export function generateStep(key: GenerateStepKey, config: GenerateConfig = GENERATE_CONFIG): GenerateStepDef {
  const step = config.steps.find((s) => s.key === key);
  if (!step) throw new Error(`unknown generate step '${key}'`);
  return step;
}

/** The step plan `setTenantLifecycle({ steps })` declares: every step's key and label, in order. */
export const generateStepPlan = (config: GenerateConfig = GENERATE_CONFIG): { key: GenerateStepKey; label: string }[] =>
  config.steps.map((s) => ({ key: s.key, label: s.label }));

/** True when the client type takes the airline corporate drivers as drafted (no neutral values). */
export const isAirlineClient = (clientType: string, config: GenerateConfig = GENERATE_CONFIG): boolean =>
  config.airlineClientTypes.includes(clientType);
