import { z } from 'zod';
import { FactBase } from '../schemas/facts';
import { LeverTuningDraft } from '../schemas/lever-tuning';
import { Confidence } from '../schemas/plan';
import { SeedSectionDraft } from '../schemas/seed';

/**
 * ONB-02 schemas: the onboarding request the job starts from, and the structured output of each model step of
 * `tenant.generate`. Every model-facing schema is a closed object with lists, no maps and no recursion (the
 * structured-output rules of AI-02); each mirrors the part of the seed folder it fills (`tenant.json`,
 * `dimension_members.json`, `variable_values.json`, `sourcing.json`) through `SeedSectionDraft`.
 */

const OneLine = z.string().trim().regex(/^[^\r\n]{1,200}$/);

/**
 * The wizard's answers (contract `OnboardingAnswers`, mirrored: tier 2's ai package does not import the contract).
 * All optional; the model drafts what is missing. Money in $M of the tenant currency; `cloudShare` is a fraction.
 */
export const OnboardingAnswers = z.object({
  sizeBand: OneLine.optional(),
  employees: z.number().int().nonnegative().optional(),
  annualItSpend: z.number().nonnegative().optional(),
  regions: z.array(OneLine).optional(),
  cloudShare: z.number().min(0).max(1).optional(),
  sourcingModel: OneLine.optional(),
});
export type OnboardingAnswers = z.infer<typeof OnboardingAnswers>;

/** What `tenant.generate` drafts for: the tenant as created (slug, name) and the onboarding answers. */
export const GenerateRequest = z.object({
  tenant: z.object({ slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$/), name: OneLine }),
  /** Contract `ClientType` (`airline`, `bank`, ...). */
  clientType: z.string().regex(/^[a-z][a-z_]{0,31}$/),
  /** Free-text industry label, e.g. `Integrated energy`. */
  industry: OneLine,
  answers: OnboardingAnswers.default({}),
});
export type GenerateRequest = z.infer<typeof GenerateRequest>;
export type GenerateRequestInput = z.input<typeof GenerateRequest>;

const OpenQuestions = z.array(z.string().min(1));

/** `profile`: the public facts found (or estimated) for the client, the tenant record and the target section. */
export const GenerateProfileDraft = z.strictObject({
  facts: FactBase,
  /** Section `tenant_record` (`tenant.json`; the year dimensions are the model's own and are not drafted). */
  tenant: SeedSectionDraft,
  /** Section `target` (`variable_values.json`, group Target & governance). */
  target: SeedSectionDraft,
  openQuestions: OpenQuestions,
});
export type GenerateProfileDraft = z.infer<typeof GenerateProfileDraft>;

/** `baseline`: section `baseline_lines`: domains, lines (with amount, capex share) and the pool and addressability values. */
export const GenerateBaselineDraft = z.strictObject({
  baseline: SeedSectionDraft,
  openQuestions: OpenQuestions,
});
export type GenerateBaselineDraft = z.infer<typeof GenerateBaselineDraft>;

/** `org`: sections `org` (VPs, domain ownership, chargeback) and `workforce` (headcounts and rates). */
export const GenerateOrgDraft = z.strictObject({
  org: SeedSectionDraft,
  workforce: SeedSectionDraft,
  openQuestions: OpenQuestions,
});
export type GenerateOrgDraft = z.infer<typeof GenerateOrgDraft>;

/**
 * One `contract` member of `sourcing.json` (SRC-01): a contract over the client's lines. Plain types on the wire (a
 * strict JSON schema with ranges or constants is not accepted by every provider); the pipeline checks the ranges and
 * drops a contract that misses them, with a flag (`contractMembers`), instead of failing the whole step.
 */
export const ContractDraft = z.strictObject({
  /** snake_case id, e.g. `c_vendor_ams`. */
  id: z.string(),
  label: z.string(),
  vendor_name: z.string(),
  /** A `vendor` member id when the vendor is on the preferred panel, else null. */
  vendor: z.string().nullable(),
  category: z.string(),
  /** Line ids of the baseline the contract covers (at least one); its annual value is the sum of their line.amount. */
  lines: z.array(z.string()),
  /** YYYY-MM. */
  start_month: z.string(),
  /** Whole months, above 0. */
  term_months: z.number(),
  /** YYYY-MM. */
  renewal_month: z.string(),
  /** Whole days, 0 or more. */
  notice_days: z.number(),
  /** A fraction 0..1 (0.03 = 3%). */
  escalator_pct: z.number(),
  /** 1 = renews automatically, 0 = not. */
  auto_renew: z.number(),
  /** A fraction 0..1. */
  target_cut_pct: z.number(),
  source: z.string().nullable(),
  confidence: Confidence,
});
export type ContractDraft = z.infer<typeof ContractDraft>;

/** `vendors`: section `vendors` (preferred panel, vendor.book) and the contracts of `sourcing.json`. */
export const GenerateVendorsDraft = z.strictObject({
  vendors: SeedSectionDraft,
  contracts: z.array(ContractDraft),
  openQuestions: OpenQuestions,
});
export type GenerateVendorsDraft = z.infer<typeof GenerateVendorsDraft>;

/** `drivers`: section `corporate_drivers` (labor groups, the corporate P&L inputs and calibration figures). */
export const GenerateDriversDraft = z.strictObject({
  drivers: SeedSectionDraft,
  openQuestions: OpenQuestions,
});
export type GenerateDriversDraft = z.infer<typeof GenerateDriversDraft>;

/** `levers`: the lever tuning of AI-05, for the tenant defaults only (`scenario` null). */
export const GenerateLeversDraft = LeverTuningDraft;
export type GenerateLeversDraft = LeverTuningDraft;

/** A page the author of a recorded draft opened; the replay reports it as a source of the research step. */
export const GenerateFixtureSource = z.strictObject({ url: z.url(), title: z.string().nullable() });
export type GenerateFixtureSource = z.infer<typeof GenerateFixtureSource>;

/**
 * A recorded draft: one answer per model step, as the model would give it. `tier2-logic/ai/fixtures/generate/` holds
 * a fictional one (the fallback) and sample tenant drafts authored from public sources (GENERATE_FIXTURE=1 replays the
 * one whose `match` names the onboarding company, else the fallback, so the flow runs with no key).
 */
export const GenerateFixture = z.strictObject({
  format: z.literal('glidepath.generate-fixture/1'),
  /** Says what the draft is: fictional, or a sample authored from public sources (not company-provided data). */
  note: z.string().min(1),
  /** Company names and slugs this draft answers for, compared after `fixtureKey`; empty = only as the fallback. */
  match: z.array(z.string().min(1)).default([]),
  /** Pages the author opened (cited by the facts); the replay returns them as the profile step's sources. */
  sources: z.array(GenerateFixtureSource).default([]),
  request: GenerateRequest,
  steps: z.strictObject({
    profile: GenerateProfileDraft,
    baseline: GenerateBaselineDraft,
    org: GenerateOrgDraft,
    vendors: GenerateVendorsDraft,
    drivers: GenerateDriversDraft,
    levers: GenerateLeversDraft,
  }),
});
export type GenerateFixture = z.infer<typeof GenerateFixture>;
export type GenerateFixtureInput = z.input<typeof GenerateFixture>;

/**
 * Why a generated value needs a reviewer's attention. The AI-03 review kinds, plus:
 * - `neutral_driver`: an airline-only corporate driver of a client that is not an airline, set to its neutral value;
 * - `clamped`: a drafted value outside its registry bounds, moved to the nearest bound (the `ai_reconfig` write
 *   path rejects values past a bound);
 * - `forced`: a field the job owns (tenant id and name, model years) replaced the model's value;
 * - `dropped`: a drafted item left out (a contract over unknown lines, a scenario-scoped lever change).
 */
export const GenerateFlagKind = z.enum([
  'unsourced',
  'source_not_seen',
  'unknown_fact',
  'missing_value',
  'tuning_dropped',
  'neutral_driver',
  'clamped',
  'forced',
  'dropped',
]);
export type GenerateFlagKind = z.infer<typeof GenerateFlagKind>;

export const GenerateFlag = z.strictObject({
  kind: GenerateFlagKind,
  step: z.string().min(1),
  target: z.string().min(1),
  message: z.string().min(1),
});
export type GenerateFlag = z.infer<typeof GenerateFlag>;
