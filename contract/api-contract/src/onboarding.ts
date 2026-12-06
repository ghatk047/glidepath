import { z } from 'zod';
import { InviteId, JobId, OneLine, TenantSlug, Timestamp, UserId } from './ids';
import {
  ClientType,
  Industry,
  Membership,
  MembershipRole,
  Tenant,
  TenantLifecycle,
} from './core';

/**
 * Onboarding (NXT-02 for the ONB epic): a signed-in user creates a tenant from a few answers, tier 2 brews its
 * model data in the worker (`tenant.generate`), and invited colleagues join with the magic link.
 *
 * - `POST /api/onboarding`                   `OnboardingRequest` → `OnboardingResult` (201)
 * - `POST /api/onboarding/detect`            `IndustryDetectRequest` → `IndustryDetectResponse`
 * - `GET  /api/onboarding/estimate`          `GenerateEstimate`: time, tokens and dollars of a brew, before Create
 * - `GET  /api/t/:tenant/status`             `TenantStatusResponse` (the one tenant route open while brewing)
 * - `POST /api/t/:tenant/status/retry`       restart a `failed` brew → `TenantStatusResponse`
 * - `GET  /api/t/:tenant/invites`            `InvitesResponse`
 * - `POST /api/t/:tenant/invites`            `InviteRequest` → `InvitesResponse` (201)
 * - `POST /api/invites/accept`               `InviteAcceptRequest` → `InviteAcceptResult`
 *
 * Every other tenant route answers 409 `problemTypes.tenantBrewing` while the tenant is brewing.
 */

// ---------------------------------------------------------------------------
// The wizard's answers
// ---------------------------------------------------------------------------

/**
 * Prefilled sizing and footprint questions (from detect, editable). All optional: tier 2 drafts what is missing.
 * Money in `$M` of the tenant currency; `cloudShare` is a fraction (0.4 = 40%).
 */
/** A list of short labels (chips), as typed. */
const AnswerChips = z.array(OneLine.max(120)).max(30);
/** Free text of a few sentences. */
const AnswerText = z.string().trim().min(1).max(2000);
/** Longest savings horizon the wizard accepts, years (a form limit, not a business value). */
export const HORIZON_YEARS_MAX = 10;

export const OnboardingAnswers = z.object({
  /** Size band label as the wizard offers it, e.g. `large`, `10k-50k employees`. */
  sizeBand: OneLine.optional(),
  employees: z.number().int().nonnegative().optional(),
  /** Annual IT spend, $M. */
  annualItSpend: z.number().nonnegative().optional(),
  /** Regions of operation, e.g. `North America`, `EMEA`. */
  regions: z.array(OneLine).optional(),
  /** Share of IT spend in public cloud, a fraction 0..1. */
  cloudShare: z.number().min(0).max(1).optional(),
  /** Sourcing model label, e.g. `mostly outsourced`, `hybrid`, `in-house`. */
  sourcingModel: OneLine.optional(),

  // UAT-03: the optional deeper questions ("Answer a few more questions"). All optional; each improves the draft.
  /** Revenue band label as the wizard offers it, e.g. `$10B–$50B`. */
  revenueBand: OneLine.optional(),
  /** Headquarters country, as typed. */
  hqCountry: OneLine.optional(),
  /** Countries the company operates in. */
  countries: z.number().int().positive().optional(),
  /** Sites: offices, plants, stores, data centres. */
  sites: z.number().int().positive().optional(),
  /** Business units or verticals, e.g. `Upstream`, `Downstream`, `Trading` for an energy company. */
  businessUnits: AnswerChips.optional(),
  /** Key ERP and core platforms, e.g. `SAP S/4HANA`, a core banking system. */
  platforms: AnswerChips.optional(),
  /** Cloud providers in use. */
  cloudProviders: AnswerChips.optional(),
  /** IT outsourcing and managed-service partners. */
  outsourcingPartners: AnswerChips.optional(),
  /** IT headcount: employees. */
  itEmployees: z.number().int().nonnegative().optional(),
  /** IT headcount: contractors. */
  itContractors: z.number().int().nonnegative().optional(),
  /** Recent IT initiatives and cost pressures, free text. */
  initiatives: AnswerText.optional(),
  /** Target savings ambition as a fraction of IT spend (0.1 = 10%). */
  savingsAmbition: z.number().min(0).max(1).optional(),
  /** Time horizon of the savings programme, years. */
  horizonYears: z.number().int().min(1).max(HORIZON_YEARS_MAX).optional(),
});
export type OnboardingAnswers = z.infer<typeof OnboardingAnswers>;

// ---------------------------------------------------------------------------
// The wizard's file uploads (UAT-03)
// ---------------------------------------------------------------------------

/** What an uploaded file holds, as the user labels it in the wizard. */
export const ONBOARDING_UPLOAD_KINDS = ['application_inventory', 'end_user_computing', 'hardware', 'data_centre', 'other'] as const;
export const OnboardingUploadKind = z.enum(ONBOARDING_UPLOAD_KINDS);
export type OnboardingUploadKind = z.infer<typeof OnboardingUploadKind>;

export const ONBOARDING_UPLOAD_KIND_LABEL: Readonly<Record<OnboardingUploadKind, string>> = {
  application_inventory: 'Application inventory',
  end_user_computing: 'End-user computing',
  hardware: 'Hardware',
  data_centre: 'Data centre',
  other: 'Other cost items',
};

/** At most this many files per brew; tier 2 checks each file's size (IMPORT_MAX_BYTES) and type (.xlsx or .csv). */
export const ONBOARDING_UPLOAD_MAX_FILES = 5;

/**
 * One spreadsheet sent with `POST /api/onboarding`: the file name, its kind and its bytes in base64. Tier 2 validates
 * size and type, keeps the file with the new tenant and passes a summary of it (sheets, headers, row counts, a sample)
 * to the brew. The asset importer (TCO-04) will read the same files into the model.
 */
export const OnboardingUpload = z.object({
  name: OneLine.max(200),
  kind: OnboardingUploadKind,
  contentBase64: z.string().min(1).regex(/^[A-Za-z0-9+/]+={0,2}$/, 'must be base64'),
});
export type OnboardingUpload = z.infer<typeof OnboardingUpload>;

/** `POST /api/onboarding`: create a tenant, start brewing, send the invites (any number, possibly none). */
export const OnboardingRequest = z.object({
  clientType: ClientType,
  companyName: OneLine,
  industry: Industry,
  answers: OnboardingAnswers,
  invites: z.array(z.email()),
  /** Wanted path slug; absent = tier 2 derives a monogram from the company name. */
  slug: TenantSlug.optional(),
  /** UAT-03: spreadsheets that help the draft (application inventory, end-user computing, hardware, data centre, other). */
  uploads: z.array(OnboardingUpload).max(ONBOARDING_UPLOAD_MAX_FILES).optional(),
});
export type OnboardingRequest = z.infer<typeof OnboardingRequest>;

// ---------------------------------------------------------------------------
// Industry detect
// ---------------------------------------------------------------------------

/** `POST /api/onboarding/detect`: guess the industry and sizing from a company name. */
export const IndustryDetectRequest = z.object({
  companyName: OneLine,
  clientType: ClientType.optional(),
});
export type IndustryDetectRequest = z.infer<typeof IndustryDetectRequest>;

/** How a detect answer was reached: the configured LLM, the seed keyword table, or nothing matched. */
export const DetectSource = z.enum(['llm', 'keywords', 'none']);
export type DetectSource = z.infer<typeof DetectSource>;

export const IndustryDetectResponse = z.object({
  companyName: OneLine,
  clientType: ClientType,
  industry: Industry,
  /** Tier 2's confidence in `industry`, 0..1. */
  confidence: z.number().min(0).max(1),
  source: DetectSource,
  /** Suggested answers to prefill the sizing questions; any may be absent. */
  suggested: OnboardingAnswers,
});
export type IndustryDetectResponse = z.infer<typeof IndustryDetectResponse>;

// ---------------------------------------------------------------------------
// Brew estimate (before Create)
// ---------------------------------------------------------------------------

/** A low-high range; `low <= high`. */
export const EstimateRange = z
  .object({ low: z.number().nonnegative(), high: z.number().nonnegative() })
  .refine((r) => r.low <= r.high, { message: 'low must not exceed high' });
export type EstimateRange = z.infer<typeof EstimateRange>;

/** The AI provider of the worker's brews: the Claude Code CLI on a Claude plan, OpenRouter, or the Anthropic API. */
export const AiProviderName = z.enum(['claude-cli', 'openrouter', 'anthropic']);
export type AiProviderName = z.infer<typeof AiProviderName>;

/**
 * `GET /api/onboarding/estimate` (NXT-06): what one brew is expected to take, computed in tier 2, shown on the wizard's
 * review step. Informational: it never blocks Create. `usd` is at Claude API list prices (`prices`); `coveredByPlan`
 * says the brew runs on the owner's Claude plan instead (provider `claude-cli`). `basis`: `fixture` (a recorded draft:
 * no tokens), `recent` (the last real brews, `runs` of them) or `defaults` (planning figures).
 */
export const GenerateEstimate = z.object({
  minutes: EstimateRange,
  tokens: EstimateRange,
  usd: EstimateRange,
  provider: AiProviderName,
  coveredByPlan: z.boolean(),
  basis: z.enum(['fixture', 'recent', 'defaults']),
  runs: z.number().int().nonnegative(),
  model: z.string().min(1).nullable(),
  prices: z.object({ source: z.url(), asOf: z.iso.date() }),
});
export type GenerateEstimate = z.infer<typeof GenerateEstimate>;

// ---------------------------------------------------------------------------
// Tenant status (brewing progress)
// ---------------------------------------------------------------------------

export const TenantStepState = z.enum(['pending', 'running', 'done', 'failed']);
export type TenantStepState = z.infer<typeof TenantStepState>;

/** One step of `tenant.generate` (`profile`, `baseline`, `org`, `vendors`, `drivers`, `levers`, `validate`, `apply`). */
export const TenantStep = z.object({
  key: z.string().min(1),
  label: OneLine,
  state: TenantStepState,
  startedAt: Timestamp.nullable(),
  finishedAt: Timestamp.nullable(),
});
export type TenantStep = z.infer<typeof TenantStep>;

/** Why a brew failed: the step (when known) and tier 2's one-line reason. */
export const TenantStatusError = z.object({
  step: z.string().min(1).nullable(),
  message: OneLine,
});
export type TenantStatusError = z.infer<typeof TenantStatusError>;

/** `GET /api/t/:tenant/status` and `POST .../status/retry`: lifecycle and step progress (`tenant.status_detail`). */
export const TenantStatusResponse = z.object({
  tenant: TenantSlug,
  status: TenantLifecycle,
  steps: z.array(TenantStep),
  /** Set when `status` is `failed`, else null. */
  error: TenantStatusError.nullable(),
  /** The `tenant.generate` job, while one exists. */
  jobId: JobId.nullable(),
  startedAt: Timestamp.nullable(),
  updatedAt: Timestamp,
  /**
   * When tier 2 expects the brew to be ready: null unless `brewing` with a start time. From the pace of the steps done
   * so far (start + elapsed to the latest finished step / steps done × all steps), or, before any step is done,
   * start + GENERATE_ETA_MIN when set, else + the midpoint of the brew estimate (`GenerateEstimate`). An estimate for
   * the brewing screen, never a promise.
   */
  estimatedReadyAt: Timestamp.nullable(),
});
export type TenantStatusResponse = z.infer<typeof TenantStatusResponse>;

// ---------------------------------------------------------------------------
// Invites
// ---------------------------------------------------------------------------

export const InviteState = z.enum(['pending', 'accepted', 'expired']);
export type InviteState = z.infer<typeof InviteState>;

/** A `tenant_invite` row as tier 1 lists it (the token hash never leaves tier 2). */
export const Invite = z.object({
  id: InviteId,
  email: z.email(),
  role: MembershipRole,
  state: InviteState,
  invitedBy: UserId.nullable(),
  createdAt: Timestamp,
  expiresAt: Timestamp,
  acceptedAt: Timestamp.nullable(),
});
export type Invite = z.infer<typeof Invite>;

export const InvitesResponse = z.object({ invites: z.array(Invite) });
export type InvitesResponse = z.infer<typeof InvitesResponse>;

/** `POST /api/t/:tenant/invites`: one mail per address; `role` absent = tier 2's default (editor). */
export const InviteRequest = z.object({
  emails: z.array(z.email()).min(1),
  role: MembershipRole.optional(),
});
export type InviteRequest = z.infer<typeof InviteRequest>;

/** `POST /api/invites/accept`: the token from the mail link; single use, expiring. */
export const InviteAcceptRequest = z.object({ token: z.string().min(16) });
export type InviteAcceptRequest = z.infer<typeof InviteAcceptRequest>;

export const InviteAcceptResult = z.object({
  membership: Membership,
  /** true when the user already belonged to the tenant (the invite is still consumed). */
  alreadyMember: z.boolean(),
});
export type InviteAcceptResult = z.infer<typeof InviteAcceptResult>;

// ---------------------------------------------------------------------------
// Create result
// ---------------------------------------------------------------------------

/** `POST /api/onboarding` answer: the new tenant (lifecycle `brewing`), its status and the invites sent. */
export const OnboardingResult = z.object({
  tenant: Tenant,
  status: TenantStatusResponse,
  invites: z.array(Invite),
});
export type OnboardingResult = z.infer<typeof OnboardingResult>;
