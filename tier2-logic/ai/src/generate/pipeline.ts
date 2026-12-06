import type { Member, ModelBundle, TenantSeed } from '@glidepath/spec';
import type { z } from 'zod';
import { ModelOutputError } from '../errors';
import { checklistStep, type ChecklistStepId } from '../onboarding/checklist';
import type { PromptVariable } from '../prompts/render';
import type { ReviewFlag } from '../review';
import type { FactBase } from '../schemas/facts';
import type { LeverTuningDraft } from '../schemas/lever-tuning';
import {
  assembleSeedDraft,
  SeedAssemblyError,
  type SeedSectionDraft,
  TENANT_TARGET,
  TenantSeedDraft,
  type TenantSeedDraftInput,
  type ValueDraft,
} from '../schemas/seed';
import { defineStep, type ModelClient, type Step } from '../step';
import { checkLeverTuning, tunableLevers } from '../steps/lever-tuning';
import { checkFactSources, checkFilingResearch, researchTools } from '../steps/research';
import { type StepCall, stepCall } from '../steps/result';
import { checkSeedSection, presetsFromSeed, PRESET_SOURCE, seedSectionPlans, type SeedSectionPlan } from '../steps/seed-draft';
import { GENERATE_CONFIG, type GenerateConfig, generateStep, isAirlineClient, type ModelStepKey } from './catalog';
import { type GeneratePromptInput, type GenerateSectionPrompt, generateSystemBlocks, renderGeneratePrompt } from './prompts';
import {
  type ContractDraft,
  GenerateBaselineDraft,
  GenerateDriversDraft,
  type GenerateFlag,
  GenerateLeversDraft,
  GenerateOrgDraft,
  GenerateProfileDraft,
  type GenerateRequest,
  GenerateVendorsDraft,
} from './schemas';

/**
 * ONB-02 `tenant.generate`, the model part: profile (with research) → baseline lines → org & workforce → vendors &
 * contracts → corporate drivers → levers, each a typed model call checked as it returns. The result is the new tenant's
 * seed in the shape of a seed folder (`TenantSeedDraft`: the five files plus provenance) and its sourcing members.
 * Validation and the apply run in the worker. Pure apart from the ModelClient port.
 *
 * What the model drafts and what is copied:
 * - drafted: the tenant record (id, name and years are the job's), the tenant dimensions (lines, domains, VPs,
 *   vendors, labor groups) and every value of the sections it owns, the contracts, the lever tuning;
 * - copied from the reference seed: the model's own dimensions (global and system scope: pools, addressability tags,
 *   allocation keys, years), the scenario presets and the lever library (as the AI-03 seed draft does), and the
 *   generic sourcing members (`generate.json` → `sourcing.copied`);
 * - fixed up and flagged: airline-only corporate drivers of a non-airline client get neutral values, drafted values
 *   past a registry bound are clamped, unknown fact ids are dropped, unsourced values get confidence L.
 */

/** The audit slug of a generate step's model call. */
export const generateStepId = (key: ModelStepKey): string => `generate-${key}`;

const OUTPUTS = {
  profile: GenerateProfileDraft,
  baseline: GenerateBaselineDraft,
  org: GenerateOrgDraft,
  vendors: GenerateVendorsDraft,
  drivers: GenerateDriversDraft,
  levers: GenerateLeversDraft,
} as const satisfies Record<ModelStepKey, z.ZodType>;

type Outputs = { [K in ModelStepKey]: z.output<(typeof OUTPUTS)[K]> };

/** A generate model step: effort `high`, the step's output schema, web search on the research step. */
export function generateModelStep<K extends ModelStepKey>(
  key: K,
  opts: { workedExample?: string; config?: GenerateConfig } = {},
): Step<GeneratePromptInput, Outputs[K]> {
  const research = generateStep(key, opts.config).research;
  return defineStep({
    id: generateStepId(key),
    effort: 'high',
    output: OUTPUTS[key] as unknown as z.ZodType<Outputs[K]>,
    system: generateSystemBlocks(key, opts.workedExample === undefined ? {} : { workedExample: opts.workedExample }),
    prompt: (input: GeneratePromptInput) => renderGeneratePrompt(key, input),
    ...(research ? { tools: researchTools({ maxSearches: 10, maxFetches: 10 }) } : {}),
  });
}

/** The reference tenant's sourcing seed, as the worker reads it (`sourcing.json`), or null. */
export interface ReferenceSourcing {
  readonly dimensions: Readonly<Record<string, readonly Member[]>>;
}

export interface GenerateInput {
  readonly request: GenerateRequest;
  readonly bundle: ModelBundle;
  /** The reference seed: presets, lever library, the model's own dimensions, the model years, value key shapes. */
  readonly reference: TenantSeed;
  readonly referenceSourcing?: ReferenceSourcing | null;
  /** ISO date of the job. */
  readonly today: string;
  /** Stable worked example for the cached prefix (`generateWorkedExample`), built by the caller. */
  readonly workedExample?: string;
  readonly config?: GenerateConfig;
}

export interface GenerateHooks {
  /** Before each model step; throw to stop. */
  enter?(step: ModelStepKey): Promise<void>;
  /** After each model step's answer was checked. */
  done?(step: ModelStepKey): Promise<void>;
}

export interface GeneratedTenant {
  /** The seed of the new tenant, five files plus provenance, parsed with the seed reader. */
  readonly seed: TenantSeedDraft;
  /** Sourcing members by dimension (drafted contracts, copied generic members). */
  readonly sourcing: Readonly<Record<string, readonly Member[]>>;
  readonly facts: FactBase;
  /** The lever tuning as merged into the seed's tenant defaults. */
  readonly tuning: LeverTuningDraft;
  readonly flags: readonly GenerateFlag[];
  readonly openQuestions: readonly string[];
  readonly calls: readonly StepCall[];
}

/** The `source` of a neutral value and of a lever tuning value. */
export const NEUTRAL_SOURCE = 'neutral value (not an airline)';
export const TUNING_SOURCE = 'lever tuning';

const fromReview = (step: string, flags: readonly ReviewFlag[]): GenerateFlag[] =>
  flags.flatMap((f) =>
    f.kind === 'unsourced' ||
    f.kind === 'source_not_seen' ||
    f.kind === 'no_filing' ||
    f.kind === 'unknown_fact' ||
    f.kind === 'missing_value' ||
    f.kind === 'tuning_dropped'
      ? [{ kind: f.kind, step, target: f.target, message: f.message }]
      : [],
  );

/** Dimensions the model drafts: tenant scope, except those a checklist step copies from the presets (levers). */
function draftedDims(bundle: Pick<ModelBundle, 'dimensions'>): Set<string> {
  const presetDims = new Set(seedSectionPlans({ variables: [], dimensions: bundle.dimensions }, 'presets').flatMap((p) => p.dimensions.map((d) => d.id)));
  return new Set(bundle.dimensions.filter((d) => d.scope.split('+').includes('tenant') && !presetDims.has(d.id)).map((d) => d.id));
}

/** The model's own dimensions (no tenant scope): copied from the reference. */
const copiedDims = (bundle: Pick<ModelBundle, 'dimensions'>): string[] =>
  bundle.dimensions.filter((d) => !d.scope.split('+').includes('tenant')).map((d) => d.id);

/** Section plans the model drafts, without the dimensions it does not draft. */
function sectionPlans(bundle: ModelBundle): Map<ChecklistStepId, SeedSectionPlan> {
  const drafted = draftedDims(bundle);
  return new Map(
    seedSectionPlans(bundle, 'facts').map((p) => [p.step, { ...p, dimensions: p.dimensions.filter((d) => drafted.has(d.id)) }]),
  );
}

const sectionPrompt = (p: SeedSectionPlan): GenerateSectionPrompt => {
  const s = checklistStep(p.step);
  return { step: s.id, title: s.title, produce: s.produce, dimensions: p.dimensions, variables: p.variables };
};

const memberList = (members: readonly Member[] | undefined): { id: string; label: string }[] =>
  (members ?? []).map((m) => ({ id: m.id, label: typeof m.label === 'string' ? m.label : m.id }));

/** Clamp a drafted value into its registry bounds; a flag per clamped cell. */
function clampValue(v: ValueDraft, bounds: PromptVariable | undefined, step: string, flags: GenerateFlag[]): ValueDraft {
  if (!bounds) return v;
  const { min, max } = bounds;
  const clamp = (x: number, key: string): number => {
    const y = min !== null && x < min ? min : max !== null && x > max ? max : x;
    if (y !== x) {
      const cell = key === '' ? v.variable : `${v.variable}[${key}]`;
      flags.push({ kind: 'clamped', step, target: cell, message: `${cell} was ${x}, outside ${min ?? '-∞'} to ${max ?? '∞'}; set to ${y}.` });
    }
    return y;
  };
  return {
    ...v,
    scalar: v.scalar === null ? null : clamp(v.scalar, ''),
    perMember: v.perMember === null ? null : v.perMember.map((e) => ({ key: e.key, value: clamp(e.value, e.key) })),
  };
}

/**
 * Airline-only corporate drivers of a client that is not an airline: the neutral value of `generate.json` on every
 * member key the reference seed gives the variable (the keys are the model's, the values are data), flagged.
 */
function neutralise(section: SeedSectionDraft, input: GenerateInput, step: string, flags: GenerateFlag[]): SeedSectionDraft {
  const config = input.config ?? GENERATE_CONFIG;
  const owned = new Set(sectionPlans(input.bundle).get(section.step)?.variables.map((v) => v.id) ?? []);
  const values = new Map(section.values.map((v) => [v.variable, v]));
  for (const [variable, neutral] of Object.entries(config.neutral.values)) {
    if (!owned.has(variable)) continue;
    const shape = input.reference.variableValues[variable];
    const value: ValueDraft = {
      variable,
      scalar: shape === undefined || typeof shape === 'number' ? neutral : null,
      perMember: shape !== undefined && typeof shape !== 'number' ? Object.keys(shape).map((key) => ({ key, value: neutral })) : null,
      source: NEUTRAL_SOURCE,
      confidence: 'L',
      factIds: [],
    };
    values.set(variable, value);
    flags.push({
      kind: 'neutral_driver',
      step,
      target: variable,
      message: `${variable} is an airline-only driver; set to the neutral value ${neutral} for a ${input.request.clientType} client.`,
    });
  }
  return { ...section, values: [...values.values()] };
}

/** Force the job-owned tenant record fields (id, name, model years); flag what the model wrote differently. */
function forceTenant(section: SeedSectionDraft, input: GenerateInput, step: string, flags: GenerateFlag[]): SeedSectionDraft {
  const t = section.tenant;
  if (!t) return section;
  const ref = input.reference.tenant;
  const want = {
    id: input.request.tenant.slug,
    name: input.request.tenant.name,
    base_year: Number(ref.base_year),
    target_year: Number(ref.target_year),
  };
  for (const [field, value] of Object.entries(want)) {
    const got = (t as Record<string, unknown>)[field];
    if (got !== value && field !== 'id')
      flags.push({ kind: 'forced', step, target: TENANT_TARGET, message: `tenant ${field} ${String(got)} replaced with ${String(value)}.` });
  }
  const currency = /^[A-Z]{3}$/.test(t.currency) ? t.currency : String(ref.currency);
  return { ...section, tenant: { ...t, ...want, currency } };
}

const CONTRACT_ID = /^[a-z][a-z0-9_]*$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const inUnit = (x: number): boolean => Number.isFinite(x) && x >= 0 && x <= 1;

/** Contracts over known lines and vendors with values in range, as `contract` members; the rest dropped and flagged. */
function contractMembers(contracts: readonly ContractDraft[], seed: TenantSeed, step: string, flags: GenerateFlag[]): Member[] {
  const lines = new Set((seed.dimensionMembers.line ?? []).map((m) => m.id));
  const vendors = new Set((seed.dimensionMembers.vendor ?? []).map((m) => m.id));
  const seen = new Set<string>();
  const out: Member[] = [];
  for (const c of contracts) {
    const unknown = c.lines.filter((l) => !lines.has(l));
    const problem = !CONTRACT_ID.test(c.id)
      ? 'its id is not snake_case'
      : seen.has(c.id)
        ? 'listed twice'
        : c.label.trim() === '' || c.vendor_name.trim() === '' || c.category.trim() === ''
          ? 'label, vendor name and category must not be empty'
          : c.lines.length === 0
            ? 'it covers no line'
            : unknown.length > 0
              ? `unknown line(s) ${unknown.join(', ')}`
              : c.vendor !== null && !vendors.has(c.vendor)
                ? `unknown vendor ${c.vendor}`
                : !MONTH.test(c.start_month) || !MONTH.test(c.renewal_month)
                  ? 'start and renewal must be YYYY-MM'
                  : !Number.isInteger(c.term_months) || c.term_months <= 0 || !Number.isInteger(c.notice_days) || c.notice_days < 0
                    ? 'term must be whole months above 0 and notice whole days'
                    : !inUnit(c.escalator_pct) || !inUnit(c.target_cut_pct)
                      ? 'escalator and target cut must be fractions from 0 to 1'
                      : c.auto_renew !== 0 && c.auto_renew !== 1
                        ? 'auto_renew must be 0 or 1'
                        : null;
    if (problem !== null) {
      flags.push({ kind: 'dropped', step, target: `contract/${c.id}`, message: `Contract ${c.id} dropped: ${problem}.` });
      continue;
    }
    seen.add(c.id);
    out.push({ ...c, source: c.source ?? null });
  }
  return out;
}

/** The lever tuning merged into the seed's tenant defaults: tuned variables become drafted values (provenance), clamped. */
function mergeTuning(
  seed: TenantSeedDraft,
  tuning: LeverTuningDraft,
  bounds: ReadonlyMap<string, PromptVariable>,
  step: string,
  flags: GenerateFlag[],
): TenantSeedDraft {
  const values: Record<string, number | Record<string, number>> = Object.fromEntries(
    Object.entries(seed.variableValues).map(([k, v]) => [k, typeof v === 'number' ? v : { ...v }]),
  );
  const provenance = new Map(seed.provenance.map((p) => [p.target, p]));
  for (const c of tuning.changes) {
    const cur = values[c.variable];
    if (c.memberKey === null || c.memberKey === '') values[c.variable] = c.value;
    else values[c.variable] = { ...(typeof cur === 'object' ? cur : {}), [c.memberKey]: c.value };
    provenance.set(c.variable, { target: c.variable, source: `${TUNING_SOURCE}: ${c.reason}`, confidence: c.confidence, factIds: [...c.factIds] });
  }
  for (const variable of new Set(tuning.changes.map((c) => c.variable))) {
    const v = values[variable]!;
    const draft: ValueDraft = {
      variable,
      scalar: typeof v === 'number' ? v : null,
      perMember: typeof v === 'number' ? null : Object.entries(v).map(([key, value]) => ({ key, value })),
      source: null,
      confidence: 'L',
      factIds: [],
    };
    const clamped = clampValue(draft, bounds.get(variable), step, flags);
    values[variable] = clamped.scalar ?? Object.fromEntries((clamped.perMember ?? []).map((e) => [e.key, e.value]));
  }
  return TenantSeedDraft.parse({ ...seed, variableValues: values, provenance: [...provenance.values()] });
}

/**
 * Run the model steps of `tenant.generate` in order and assemble the new tenant's seed. Throws `ModelOutputError` when
 * a reply breaks its section's contract (a dimension or variable it does not own), `SeedAssemblyError` when the
 * sections do not make a seed, and whatever the ModelClient throws.
 */
export async function generateTenant(client: ModelClient, input: GenerateInput, hooks: GenerateHooks = {}): Promise<GeneratedTenant> {
  const config = input.config ?? GENERATE_CONFIG;
  const { bundle, reference, request } = input;
  const plans = sectionPlans(bundle);
  const bounds = new Map(
    bundle.variables.map((v): [string, PromptVariable] => [v.id, { id: v.id, label: v.label, unit: v.unit, dims: [...v.dims], min: v.min, max: v.max }]),
  );
  const flags: GenerateFlag[] = [];
  const calls: StepCall[] = [];
  const openQuestions: string[] = [];
  const opts = { config, ...(input.workedExample === undefined ? {} : { workedExample: input.workedExample }) };
  const neutral = isAirlineClient(request.clientType, config) ? [] : Object.keys(config.neutral.values).filter((id) => bounds.has(id));

  const copied: Record<string, { id: string; label: string }[]> = {};
  for (const dim of [...copiedDims(bundle), ...seedSectionPlans(bundle, 'presets').flatMap((p) => p.dimensions.map((d) => d.id))])
    copied[dim] = memberList(reference.dimensionMembers[dim]);
  const workspace = {
    id: request.tenant.slug,
    name: request.tenant.name,
    baseYear: Number(reference.tenant.base_year),
    targetYear: Number(reference.tenant.target_year),
    today: input.today,
  };

  let facts: FactBase | null = null;
  const drafted: Record<string, unknown> = {};
  const sections: SeedSectionDraft[] = [];

  const run = async <K extends ModelStepKey>(key: K, extra: Partial<GeneratePromptInput> = {}): Promise<Outputs[K]> => {
    await hooks.enter?.(key);
    const step = generateModelStep(key, opts);
    const ownSections = generateStep(key, config).checklist.flatMap((id) => {
      const p = plans.get(id);
      return p ? [sectionPrompt(p)] : [];
    });
    const result = await client.run(step, {
      request,
      workspace,
      sections: ownSections,
      copied,
      drafted: { ...drafted },
      facts,
      neutral,
      ...extra,
    });
    calls.push(stepCall(step.id, result));
    if (key === 'profile') {
      const checked = checkFactSources((result.output as Outputs['profile']).facts, result.sources);
      facts = checked.facts;
      flags.push(...fromReview(key, checked.review));
      // UAT-03: the research must rest on the company's own filings when it has any (a flag, never a failure)
      flags.push(...fromReview(key, checkFilingResearch(checked.facts, result.sources, config.research.filingMarkers).review));
    }
    const q = (result.output as { openQuestions?: readonly string[] }).openQuestions ?? [];
    openQuestions.push(...q);
    return result.output;
  };

  /** Check a section reply against its plan; contract breaks reject the reply. Values are clamped. */
  const accept = (key: ModelStepKey, id: ChecklistStepId, section: SeedSectionDraft): SeedSectionDraft => {
    const plan = plans.get(id);
    if (!plan) throw new SeedAssemblyError([`no section ${id} to draft`]);
    const checked = checkSeedSection(section, plan, facts ?? { facts: [], gaps: [] });
    if (checked.issues.length > 0) throw new ModelOutputError(generateStepId(key), checked.issues);
    flags.push(...fromReview(key, checked.review));
    const out = { ...checked.section, values: checked.section.values.map((v) => clampValue(v, bounds.get(v.variable), key, flags)) };
    sections.push(out);
    return out;
  };

  // 1. profile (research, tenant record, target)
  const profile = await run('profile');
  accept('profile', 'tenant_record', forceTenant(profile.tenant, input, 'profile', flags));
  accept('profile', 'target', profile.target);
  drafted.tenant = { id: workspace.id, name: workspace.name, currency: sections[0]!.tenant!.currency };
  await hooks.done?.('profile');

  // 2. baseline lines
  const baseline = await run('baseline');
  const lines = accept('baseline', 'baseline_lines', baseline.baseline);
  const lineMembers = lines.dimensions.find((d) => d.dim === 'line')?.members ?? [];
  const amounts = new Map((lines.values.find((v) => v.variable === 'line.amount')?.perMember ?? []).map((e) => [e.key, e.value]));
  const attr = (m: (typeof lineMembers)[number], name: string): unknown => m.attrs.find((a) => a.name === name)?.value ?? null;
  const poolTotals: Record<string, number> = {};
  for (const m of lineMembers) {
    const pool = String(attr(m, 'pool'));
    poolTotals[pool] = (poolTotals[pool] ?? 0) + (amounts.get(m.id) ?? 0);
  }
  drafted.domains = memberList(lines.dimensions.find((d) => d.dim === 'domain')?.members.map((m) => ({ id: m.id, label: String(m.attrs.find((a) => a.name === 'label')?.value ?? m.id) })));
  drafted.poolTotals = poolTotals;
  drafted.lines = lineMembers.map((m) => ({
    id: m.id,
    pool: attr(m, 'pool'),
    domain: attr(m, 'domain'),
    drv: attr(m, 'drv'),
    vendor: attr(m, 'vendor'),
    qty: attr(m, 'qty'),
    unit: attr(m, 'unit'),
    amount: amounts.get(m.id) ?? null,
  }));
  await hooks.done?.('baseline');

  // 3. org & workforce
  const org = await run('org');
  accept('org', 'org', org.org);
  accept('org', 'workforce', org.workforce);
  await hooks.done?.('org');

  // 4. vendors & contracts
  const vendors = await run('vendors');
  accept('vendors', 'vendors', vendors.vendors);
  await hooks.done?.('vendors');

  // 5. corporate drivers
  const driversOut = await run('drivers');
  const driversSection = neutral.length > 0 ? neutralise(driversOut.drivers, input, 'drivers', flags) : driversOut.drivers;
  accept('drivers', 'corporate_drivers', driversSection);
  await hooks.done?.('drivers');

  // Assemble: drafted sections, the model's own dimensions, the presets (lever members, library defaults, scenarios).
  const presets = presetsFromSeed(reference as unknown as TenantSeedDraftInput, bundle.variables);
  const own: SeedSectionDraft = {
    step: 'sources',
    tenant: null,
    dimensions: copiedDims(bundle).map((dim) => ({
      dim,
      members: (reference.dimensionMembers[dim] ?? []).map(({ id, ...attrs }) => ({
        id,
        attrs: Object.entries(attrs).map(([name, value]) => ({ name, value: value as never })),
      })),
    })),
    values: [],
  };
  const assembled = assembleSeedDraft([...sections, own, ...presets.sections], presets);
  if (typeof assembled.scenarios === 'object' && assembled.scenarios !== null)
    assembled.scenarios = { ...(assembled.scenarios as Record<string, unknown>), tenant: request.tenant.slug };
  const parsed = TenantSeedDraft.safeParse(assembled);
  if (!parsed.success)
    throw new SeedAssemblyError(parsed.error.issues.map((i) => `${i.path.map(String).join('.') || '$'}: ${i.message}`));
  let seed = parsed.data;

  // 6. levers (tenant defaults only)
  const leversOut = await run('levers', { sections: [], levers: tunableLevers(seed, bundle) });
  const checked = checkLeverTuning(leversOut, { seed, bundle, facts });
  flags.push(...fromReview('levers', checked.review));
  const tuning: LeverTuningDraft = {
    ...checked.draft,
    changes: checked.draft.changes.filter((c) => {
      if (c.scenario === null) return true;
      flags.push({ kind: 'dropped', step: 'levers', target: c.variable, message: `Lever change to ${c.variable} for scenario ${c.scenario} dropped: generation tunes the tenant defaults only.` });
      return false;
    }),
  };
  seed = mergeTuning(seed, tuning, bounds, 'levers', flags);
  await hooks.done?.('levers');

  // Sourcing: drafted contracts, copied generic members.
  const sourcing: Record<string, Member[]> = {};
  if (config.sourcing.drafted.includes('contract')) sourcing.contract = contractMembers(vendors.contracts, seed, 'vendors', flags);
  for (const dim of config.sourcing.copied) {
    const members = input.referenceSourcing?.dimensions[dim];
    if (members && members.length > 0) sourcing[dim] = members.map((m) => ({ ...m }));
  }

  return { seed, sourcing, facts: facts ?? { facts: [], gaps: [] }, tuning, flags, openQuestions, calls };
}

/** Variables whose tenant default the AI drafted (everything but values copied unchanged from the presets). */
export const draftedVariables = (seed: TenantSeedDraft): string[] =>
  seed.provenance.filter((p) => p.target !== TENANT_TARGET && p.source !== PRESET_SOURCE).map((p) => p.target);

/**
 * A small excerpt of the reference seed showing the shape of each part the model drafts (the first members of each
 * tenant dimension, the first cells of each value, one contract). Built from the seed files at run time by the caller;
 * stable across jobs, so it sits in the cached prefix.
 */
export function generateWorkedExample(
  reference: TenantSeed,
  bundle: ModelBundle,
  referenceSourcing: ReferenceSourcing | null = null,
  config: GenerateConfig = GENERATE_CONFIG,
): string {
  const { membersPerDim, cellsPerValue } = config.workedExample;
  const drafted = draftedDims(bundle);
  const owned = new Set([...sectionPlans(bundle).values()].flatMap((p) => p.variables.map((v) => v.id)));
  const dimensionMembers = Object.fromEntries(
    Object.entries(reference.dimensionMembers)
      .filter(([dim]) => drafted.has(dim))
      .map(([dim, ms]) => [dim, ms.slice(0, membersPerDim)]),
  );
  const variableValues = Object.fromEntries(
    Object.entries(reference.variableValues)
      .filter(([id]) => owned.has(id))
      .map(([id, v]) => [id, typeof v === 'number' ? v : Object.fromEntries(Object.entries(v).slice(0, cellsPerValue))]),
  );
  const contract = referenceSourcing?.dimensions.contract?.slice(0, 1) ?? [];
  return JSON.stringify(
    { note: 'Shape only: an excerpt of a reference tenant. Use its structure, never its numbers or names.', tenant: reference.tenant, dimensionMembers, variableValues, contracts: contract },
    null,
    1,
  );
}
