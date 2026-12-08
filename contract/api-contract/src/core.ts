import { z } from 'zod';
import {
  CellKey,
  DimKey,
  InputHash,
  MemberKey,
  ModelVersionId,
  NodeKey,
  OneLine,
  ScenarioId,
  TenantId,
  TenantSlug,
  Timestamp,
  UserId,
  VarKey,
  Version,
} from './ids';
import { Outputs } from './changeset';

// ---------------------------------------------------------------------------
// Path params
// ---------------------------------------------------------------------------

export const TenantParams = z.object({ tenant: TenantSlug });
export const ScenarioParams = z.object({ tenant: TenantSlug, id: ScenarioId });

// ---------------------------------------------------------------------------
// GET /api/me, GET /api/tenants
// ---------------------------------------------------------------------------

/** Verbatim from `tables.tenant_membership.role`. */
export const MembershipRole = z.enum(['owner', 'editor', 'viewer', 'advisor']);
export type MembershipRole = z.infer<typeof MembershipRole>;

/** Verbatim from `tables.tenant.status`. */
export const TenantStatus = z.enum(['setup', 'active', 'archived']);
export type TenantStatus = z.infer<typeof TenantStatus>;

/**
 * Lifecycle of a tenant's model data (NXT-02, ONB/TEN epics): `brewing` while the `tenant.generate` job drafts
 * and applies it, `ready` once the engine can evaluate it, `failed` with the step and reason (see
 * `TenantStatusResponse`). Distinct from `TenantStatus`, which is the spec's `tables.tenant.status` verbatim.
 * Tenants that predate onboarding read `ready`.
 */
export const TenantLifecycle = z.enum(['brewing', 'ready', 'failed']);
export type TenantLifecycle = z.infer<typeof TenantLifecycle>;

/**
 * Kinds of client a tenant can model (onboarding wizard's first question), with the short label the wizard shows, in
 * display order (by label, `other` last). Steers the drafted model's prompts and the industry detect only; the model
 * is the same for every kind. New ids are snake_case (`tenant.client_type` CHECK `^[a-z][a-z_]{0,31}$`).
 */
export const CLIENT_TYPES = [
  { id: 'aerospace_defence', label: 'Aerospace & defence' },
  { id: 'agriculture', label: 'Agriculture' },
  { id: 'airline', label: 'Airline' },
  { id: 'airports', label: 'Airports' },
  { id: 'asset_management', label: 'Asset management' },
  { id: 'automotive', label: 'Automotive' },
  { id: 'bank', label: 'Bank' },
  { id: 'capital_markets', label: 'Capital markets' },
  { id: 'car_rental', label: 'Car rental' },
  { id: 'casinos_gaming', label: 'Casinos & gaming' },
  { id: 'chemicals', label: 'Chemicals' },
  { id: 'construction_materials', label: 'Construction materials' },
  { id: 'consumer_goods', label: 'Consumer goods' },
  { id: 'cruise_lines', label: 'Cruise lines' },
  { id: 'education', label: 'Education' },
  { id: 'electronics', label: 'Electronics' },
  { id: 'oil_gas', label: 'Energy (oil & gas)' },
  { id: 'entertainment', label: 'Entertainment' },
  { id: 'engineering_construction', label: 'EPC / engineering & construction' },
  { id: 'fintech', label: 'Fintech' },
  { id: 'food_beverage', label: 'Food & beverage' },
  { id: 'government', label: 'Government' },
  { id: 'healthcare', label: 'Healthcare' },
  { id: 'hospitals', label: 'Hospitals' },
  { id: 'hotels', label: 'Hotels' },
  { id: 'information_services', label: 'Information services' },
  { id: 'insurer', label: 'Insurer' },
  { id: 'life_sciences', label: 'Life sciences' },
  { id: 'logistics', label: 'Logistics' },
  { id: 'manufacturing', label: 'Manufacturing' },
  { id: 'media', label: 'Media' },
  { id: 'mining', label: 'Mining' },
  { id: 'non_profit', label: 'Non-profit' },
  { id: 'payers', label: 'Payers (health plans)' },
  { id: 'pharma', label: 'Pharma' },
  { id: 'professional_services', label: 'Professional services' },
  { id: 'public_sector', label: 'Public sector' },
  { id: 'pulp_paper', label: 'Pulp & paper' },
  { id: 'rail', label: 'Rail' },
  { id: 'real_estate', label: 'Real estate' },
  { id: 'renewables', label: 'Renewables' },
  { id: 'restaurants', label: 'Restaurants' },
  { id: 'retail', label: 'Retail' },
  { id: 'semiconductors', label: 'Semiconductors' },
  { id: 'shipping', label: 'Shipping' },
  { id: 'software', label: 'Software' },
  { id: 'steel_metals', label: 'Steel & metals' },
  { id: 'telecom', label: 'Telecom' },
  { id: 'travel', label: 'Travel' },
  { id: 'utilities', label: 'Utilities' },
  { id: 'waste', label: 'Waste management' },
  { id: 'water', label: 'Water' },
  { id: 'other', label: 'Other' },
] as const satisfies readonly { id: string; label: string }[];

type ClientTypeId = (typeof CLIENT_TYPES)[number]['id'];
export const ClientType = z.enum(CLIENT_TYPES.map((t) => t.id) as [ClientTypeId, ...ClientTypeId[]]);
/** The wizard label of each client type (`Airline`, `EPC / engineering & construction`). */
export const CLIENT_TYPE_LABEL: Readonly<Record<ClientTypeId, string>> = Object.fromEntries(
  CLIENT_TYPES.map((t) => [t.id, t.label]),
) as Record<ClientTypeId, string>;
export type ClientType = z.infer<typeof ClientType>;

/** Free-text industry label (auto-detected, editable), e.g. `Passenger airline`, `Retail banking`. */
export const Industry = OneLine;

export const User = z.object({
  id: UserId,
  email: z.email(),
  name: z.string(),
});
export type User = z.infer<typeof User>;

export const Membership = z.object({
  tenantId: TenantId,
  tenantSlug: TenantSlug,
  tenantName: z.string(),
  role: MembershipRole,
});
export type Membership = z.infer<typeof Membership>;

export const MeResponse = z.object({
  user: User,
  memberships: z.array(Membership),
  /** The user is a platform administrator (PLATFORM_ADMIN_EMAILS): sent only when true; absent means not. */
  admin: z.boolean().optional(),
  /**
   * NXT-05: `false` only when the user has not registered yet (signed in with a one-time PIN or link, no name given):
   * the SPA asks for their name first (`PUT /api/me/profile`). Absent means registered.
   */
  registered: z.boolean().optional(),
  /** NXT-05: the feedback form (FEEDBACK_FORM_URL); absent when none is set up. */
  feedbackUrl: z.url({ protocol: /^https?$/ }).optional(),
  /**
   * NXT-05: what the feedback form's `tenant` field says for a tenant (FEEDBACK_TENANT_LABELS): by slug, `*` for any
   * other tenant, `-` for a page outside any tenant. Absent: the tenant's name (empty outside a tenant).
   */
  feedbackTenantLabels: z.record(z.string().max(64), z.string().max(200)).optional(),
});
export type MeResponse = z.infer<typeof MeResponse>;

export const Tenant = z.object({
  id: TenantId,
  slug: TenantSlug,
  name: z.string(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  baseYear: z.number().int(),
  targetYear: z.number().int(),
  fiscalCalendar: z.string(),
  ticker: z.string().nullable(),
  status: TenantStatus,
  modelVersionId: ModelVersionId,
  role: MembershipRole,
  /**
   * NXT-02: model-data lifecycle, client type and industry. Optional so servers and fixtures that predate
   * onboarding still parse; absent `lifecycle` means `ready`, absent `clientType` / `industry` means unknown.
   */
  lifecycle: TenantLifecycle.optional(),
  clientType: ClientType.nullable().optional(),
  industry: Industry.nullable().optional(),
  /**
   * The tenant's monogram as tier 2 picks it (rule 9: an IATA-style code, never a logo): a 2–3 character slug as it is
   * (`AA`, `BP`), else the initials of the name (`UA` for United Airlines). Absent: the slug in capitals is the monogram.
   */
  monogram: z.string().regex(/^[A-Z0-9]{1,3}$/).optional(),
  /** TEN-05: this company can be deleted from the company list. Absent: it cannot. */
  deletable: z.boolean().optional(),
});
export type Tenant = z.infer<typeof Tenant>;

export const TenantsResponse = z.object({
  tenants: z.array(Tenant),
});
export type TenantsResponse = z.infer<typeof TenantsResponse>;

// ---------------------------------------------------------------------------
// GET /api/t/:tenant/bundle  (definitions and labels for rendering; no formulas)
// ---------------------------------------------------------------------------

/** Registry `kind`: decision vs estimate thumbs (07 §3). */
export const VariableKind = z.enum(['decision', 'estimate', 'fact_or_estimate', 'simulation']);
export type VariableKind = z.infer<typeof VariableKind>;

/** `variable_def.type`. */
export const VariableType = z.enum(['number', 'int', 'bool', 'enum']);
export type VariableType = z.infer<typeof VariableType>;

/** `variable_def.role`. */
export const VariableRole = z.enum(['driver', 'calibration', 'simulation']);
export type VariableRole = z.infer<typeof VariableRole>;

export const UiControl = z.enum([
  'slider',
  'number',
  'toggle',
  'segmented',
  'hidden',
  'table',
  'matrix',
]);
export type UiControl = z.infer<typeof UiControl>;

export const Confidence = z.enum(['H', 'M', 'L']);
export type Confidence = z.infer<typeof Confidence>;

/** `dimension_def.scope`. */
export const DimensionScope = z.enum(['global', 'tenant', 'system', 'global+tenant']);
export type DimensionScope = z.infer<typeof DimensionScope>;

/**
 * How a percent-unit value is stored (set by tier 2 from the registry, WEB-10): `fraction` 0.1 is
 * 10% (levers, targets, baseline, VPs); `points` 2.0 is 2.0% (corporate drivers such as `corp.gdp`).
 * `null` when the unit is not a percent. Tier 1 shows and parses by this and never by id.
 */
export const PercentScale = z.enum(['fraction', 'points']);
export type PercentScale = z.infer<typeof PercentScale>;

export const VariableDef = z.object({
  id: VarKey,
  label: z.string(),
  unit: z.string(),
  type: VariableType,
  kind: VariableKind,
  dims: z.array(DimKey),
  min: z.number().nullable(),
  max: z.number().nullable(),
  step: z.number().nullable(),
  group: z.string(),
  layer: z.string(),
  role: VariableRole,
  ui: z.object({ control: UiControl, hero: z.boolean() }),
  source: z.string(),
  confidence: Confidence,
  note: z.string(),
  scenarioVaries: z.boolean(),
  /** Scale of a percent-unit variable (`%`, `%/yr`, ...); `null` for any other unit. */
  percentScale: PercentScale.nullable(),
});
export type VariableDef = z.infer<typeof VariableDef>;

/**
 * A formula node as tier 1 needs it: label, unit, dims. Strict: the expression (`expr`,
 * `cases`) and any other key stay in tier 2, and a bundle that carries one fails to parse.
 */
export const NodeDef = z.strictObject({
  id: NodeKey,
  label: z.string(),
  unit: z.string(),
  dims: z.array(DimKey),
  layer: z.string(),
  output: z.boolean(),
  overridable: z.boolean(),
  /** Scale of a percent-unit node; `null` for any other unit. */
  percentScale: PercentScale.nullable(),
});
export type NodeDef = z.infer<typeof NodeDef>;

export const DimensionDef = z.object({
  id: DimKey,
  label: z.string(),
  scope: DimensionScope,
  attributes: z.array(z.string()),
});
export type DimensionDef = z.infer<typeof DimensionDef>;

/**
 * Defaults of the solvers' optional constraints that the spec states in prose (MOD-11), so tier 1 prefills a
 * constraint's value without a number of its own. `gcc_hiring`: the GCC hiring capacity (the contract's
 * `gcc_hiring.value` stays required); absent when the pinned model version has no generated default.
 */
export const SolverDefaults = z.object({ gcc_hiring: z.number().optional() });
export type SolverDefaults = z.infer<typeof SolverDefaults>;

export const BundleResponse = z.object({
  modelVersion: z.object({ id: ModelVersionId, semver: z.string().min(1) }),
  variables: z.array(VariableDef),
  nodes: z.array(NodeDef),
  dimensions: z.array(DimensionDef),
  solverDefaults: SolverDefaults,
});
export type BundleResponse = z.infer<typeof BundleResponse>;

// ---------------------------------------------------------------------------
// GET /api/t/:tenant/members
// ---------------------------------------------------------------------------

export const Member = z.object({
  key: MemberKey,
  label: z.string(),
  attrs: z.record(z.string(), z.json()),
  sort: z.number().int().nullable(),
  active: z.boolean(),
});
export type Member = z.infer<typeof Member>;

export const MembersResponse = z.object({
  membersHash: z.string().min(1),
  dimensions: z.record(DimKey, z.array(Member)),
});
export type MembersResponse = z.infer<typeof MembersResponse>;

// ---------------------------------------------------------------------------
// Scenarios: GET list, POST create, PATCH
// ---------------------------------------------------------------------------

/** Verbatim from `tables.scenario.kind`. */
export const ScenarioKind = z.enum(['preset', 'user', 'solver', 'blend']);
export type ScenarioKind = z.infer<typeof ScenarioKind>;

/**
 * A scenario. `parentId`: the scenario inherits the input values it does not set itself
 * (`v_inputs_resolved`: registry → tenant default → parent → this scenario, last one wins).
 * Node overrides (pins) are not inherited; each scenario has only its own.
 * `editsCount` is the scenario's edits counter, as `ChangesetResult.editsCount` reports it
 * after a commit (0 for a preset), so the scenario bar shows it without a commit.
 */
export const ScenarioVisibility = z.enum(['draft', 'shared']);
export type ScenarioVisibility = z.infer<typeof ScenarioVisibility>;

export const Scenario = z.object({
  id: ScenarioId,
  key: z.string().min(1),
  label: z.string(),
  /** Short name for the scenario bar chips (`Rates only`, `Balanced`); tier 2 builds it, tier 1 never derives it. */
  shortLabel: z.string().min(1),
  kind: ScenarioKind,
  parentId: ScenarioId.nullable(),
  modelVersionId: ModelVersionId,
  version: Version,
  editsCount: z.number().int().nonnegative(),
  locked: z.boolean(),
  archived: z.boolean(),
  createdBy: UserId.nullable(),
  createdAt: Timestamp,
  /** MUS-02: whose draft this is (null for presets and system scenarios) and the owner's display name. */
  ownerId: UserId.nullable().default(null),
  ownerName: z.string().nullable().default(null),
  /**
   * `draft`: only the owner writes it in place, anyone else's edit forks it into their own draft. `shared`: the whole
   * tenant sees it; an edit forks it into the editor's draft. Presets are `shared` and locked.
   */
  visibility: ScenarioVisibility.default('shared'),
});
export type Scenario = z.infer<typeof Scenario>;

export const ScenariosResponse = z.object({
  scenarios: z.array(Scenario),
  /**
   * The preset the tenant seed names as its default (`default_scenario`); where `/` opens.
   * Null when there is none (or the server predates WEB-12).
   */
  defaultScenarioId: ScenarioId.nullable().default(null),
});
export type ScenariosResponse = z.infer<typeof ScenariosResponse>;

/**
 * Create by copy, blend, or empty child. A child starts with no values of its own and
 * resolves its inputs through its parent (see `Scenario`); it has no node overrides.
 */
export const CreateScenarioRequest = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('copy'),
    from: ScenarioId,
    label: z.string().min(1).optional(),
  }),
  z.object({
    mode: z.literal('blend'),
    parts: z.array(z.object({ scenarioId: ScenarioId, weight: z.number().nonnegative() })).min(2),
    label: z.string().min(1).optional(),
  }),
  z.object({
    mode: z.literal('child'),
    parentId: ScenarioId,
    label: z.string().min(1).optional(),
  }),
]);
export type CreateScenarioRequest = z.infer<typeof CreateScenarioRequest>;

/** Rename, lock, archive. At least one field. */
export const PatchScenarioRequest = z
  .object({
    label: z.string().min(1).optional(),
    locked: z.boolean().optional(),
    archived: z.boolean().optional(),
  })
  .refine((p) => Object.values(p).some((v) => v !== undefined), {
    message: 'nothing to change',
  });
export type PatchScenarioRequest = z.infer<typeof PatchScenarioRequest>;

/** POST /scenarios/:id/publish: a draft becomes shared, optionally under a new label. */
export const PublishScenarioRequest = z.object({ label: z.string().min(1).optional() });
export type PublishScenarioRequest = z.infer<typeof PublishScenarioRequest>;

/** POST /scenarios/:id/draft: my draft from this scenario (`created: false` when I already had one). */
export const MakeDraftResponse = z.object({ scenario: Scenario, created: z.boolean() });
export type MakeDraftResponse = z.infer<typeof MakeDraftResponse>;

// ---------------------------------------------------------------------------
// GET /api/t/:tenant/scenarios/:id/inputs  (v_inputs_resolved)
// ---------------------------------------------------------------------------

/** Where a resolved value came from: the scenario itself, an ancestor, or the tenant default. */
export const ResolvedFrom = z.enum(['scenario', 'parent', 'tenant']);
export type ResolvedFrom = z.infer<typeof ResolvedFrom>;

export const ResolvedInput = z.object({
  var: VarKey,
  member: MemberKey,
  /** `null` when no layer sets the cell (surfaces as a VR10 violation on calc). */
  value: z.number().nullable(),
  from: ResolvedFrom.nullable(),
  /** Scenario that set the value when `from` is `scenario` or `parent`. */
  fromScenarioId: ScenarioId.nullable(),
  confidence: Confidence.nullable(),
  note: z.string().nullable(),
});
export type ResolvedInput = z.infer<typeof ResolvedInput>;

export const NodeOverride = z.object({
  node: NodeKey,
  member: MemberKey,
  value: z.number(),
  reason: z.string(),
});
export type NodeOverride = z.infer<typeof NodeOverride>;

export const InputsResponse = z.object({
  scenarioId: ScenarioId,
  version: Version,
  inputs: z.array(ResolvedInput),
  overrides: z.array(NodeOverride),
});
export type InputsResponse = z.infer<typeof InputsResponse>;

// ---------------------------------------------------------------------------
// GET /api/t/:tenant/scenarios/:id/calc
// ---------------------------------------------------------------------------

/**
 * Latest stored `calc_run`. `stale` is true when it predates the scenario's current version
 * or the tenant's pinned model version (IA §6 "Stale": show the recalculate chip).
 */
export const CalcResponse = z.object({
  scenarioId: ScenarioId,
  scenarioVersion: Version,
  modelVersionId: ModelVersionId,
  inputHash: InputHash,
  ms: z.number().int().nonnegative(),
  createdAt: Timestamp,
  stale: z.boolean(),
  outputs: Outputs,
});
export type CalcResponse = z.infer<typeof CalcResponse>;

// ---------------------------------------------------------------------------
// GET /api/t/:tenant/nodes/:cell/explain  (trace drawer)
// ---------------------------------------------------------------------------

export const ExplainParams = z.object({ tenant: TenantSlug, cell: CellKey });
export const ExplainQuery = z.object({ scenario: ScenarioId });

export const TraceRef = z.object({
  cell: CellKey,
  kind: z.enum(['input', 'node']),
  label: z.string(),
  unit: z.string(),
  value: z.number().nullable(),
  /** Distance from the explained cell along the upstream chain (1 = direct input). */
  depth: z.number().int().positive(),
  /** UAT-7: the cell's node or variable id (`base.line_outlay`); absent from servers that predate it. */
  id: z.string().min(1).optional(),
  /** UAT-7: the cell's member key (`''` for a scalar). */
  member: MemberKey.optional(),
  /** UAT-7: the member's name alone (`Base salaries - …`), for a row shown under its group; absent for a scalar. */
  memberLabel: z.string().optional(),
  /** UAT-7: key of the `ExplainResponse.upstreamGroups` entry this cell is listed under. */
  group: z.string().min(1).optional(),
});
export type TraceRef = z.infer<typeof TraceRef>;

/**
 * UAT-7: the upstream cells of one node or variable, as one group of the trace drawer: its label and id, how many of
 * its cells feed the explained cell, how many are listed, and their total when the unit adds up (money, heads,
 * counts; null for shares and rates). Tier 2 computes the total over every such cell, listed or not.
 */
export const TraceGroup = z.object({
  key: z.string().min(1),
  /** Node or variable id, verbatim (`base.line_outlay`). */
  id: z.string().min(1),
  label: z.string(),
  unit: z.string(),
  count: z.number().int().nonnegative(),
  listed: z.number().int().nonnegative(),
  total: z.number().nullable(),
});
export type TraceGroup = z.infer<typeof TraceGroup>;

/**
 * UAT-7: one piece of the formula with its numbers: text (an operator such as ` × `, or `since …: `), or an operand
 * with its words, raw value and unit (`cell` when the operand is one cell). Tier 1 formats the value.
 */
export const CalcPart = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: z.string() }),
  z.object({
    kind: z.literal('value'),
    label: z.string(),
    value: z.number().nullable(),
    unit: z.string(),
    cell: CellKey.nullable(),
  }),
]);
export type CalcPart = z.infer<typeof CalcPart>;

export const Driver = z.object({
  cell: CellKey,
  label: z.string(),
  unit: z.string(),
  value: z.number().nullable(),
  /** Local sensitivity of the explained cell to this driver, as computed by tier 2. */
  impact: z.number(),
});
export type Driver = z.infer<typeof Driver>;

export const ExplainResponse = z.object({
  cell: CellKey,
  node: NodeKey,
  member: MemberKey,
  label: z.string(),
  unit: z.string(),
  value: z.number().nullable(),
  /** The spec expression as display text; tier 1 never evaluates it. */
  expression: z.string().nullable(),
  /** Formula in words, labels from the spec. */
  words: z.string(),
  override: z.object({ value: z.number(), reason: z.string() }).nullable(),
  upstream: z.array(TraceRef),
  drivers: z.array(Driver),
  /**
   * UAT-7: the formula with the evaluation's numbers, top-level operands in reading order (`value = a × b × c`).
   * Absent for an input, a pinned cell, and from servers that predate it.
   */
  calc: z.array(CalcPart).optional(),
  /** UAT-7: the groups `upstream` rows name in `group`, farthest first; absent from servers that predate it. */
  upstreamGroups: z.array(TraceGroup).optional(),
});
export type ExplainResponse = z.infer<typeof ExplainResponse>;

// ---------------------------------------------------------------------------
// GET /api/t/:tenant/search?q=  (⌘K)
// ---------------------------------------------------------------------------

/**
 * The app modules a result can jump to (07 §1, SRC-03 adds `sourcing` and `plan` after `path`), in rail order.
 * UAT-02: Baseline comes right after Cockpit, then Build (`wizard`), so the rail reads Cockpit, Baseline, Build, ...;
 * the in-tenant Airlines module is gone (the landing at `/` is the company switcher). NXT-02 appends the M6 modules:
 * `builder` (scenario builder, SCN-03), `quant` (Quant lab, QNT-05), `benchmarks` (BMK-04) and `data` (tenant data
 * export/import, TEN-05), and `journal` (scenario memory and decision journal, MUS-03). STU-01 appends `studies`
 * (append-only: the rail's order is a presentation list in tier 1, `RAIL_ORDER`).
 */
export const AppModule = z.enum([
  'cockpit',
  'baseline',
  'wizard',
  'levers',
  'vps',
  'path',
  'sourcing',
  'plan',
  'market',
  'excel',
  'builder',
  'quant',
  'benchmarks',
  'data',
  'journal',
  'studies',
]);
export type AppModule = z.infer<typeof AppModule>;

export const SearchKind = z.enum(['input', 'lever', 'node', 'line', 'screen']);
export type SearchKind = z.infer<typeof SearchKind>;

export const SearchQuery = z.object({
  q: z.string().trim().min(1),
  limit: z.coerce.number().int().positive().optional(),
  scenario: ScenarioId.optional(),
});
export type SearchQuery = z.infer<typeof SearchQuery>;

export const SearchResult = z.object({
  kind: SearchKind,
  /** Var key, node key, lever or line member key, or module id for screens. */
  id: z.string().min(1),
  label: z.string(),
  unit: z.string().nullable(),
  group: z.string().nullable(),
  /** Where Enter jumps; tier 1 focuses `id` there. */
  module: AppModule.nullable(),
  hint: OneLine.nullable(),
});
export type SearchResult = z.infer<typeof SearchResult>;

export const SearchResponse = z.object({
  q: z.string(),
  results: z.array(SearchResult),
});
export type SearchResponse = z.infer<typeof SearchResponse>;
