import { z } from 'zod';
import { CellKey, ClientRequestId, MemberKey, OneLine, ScenarioId, TenantSlug } from './ids';

/**
 * Savings quality waterfall (SQW-01): each lever's CY27 in-year saving classified along four axes, as a tier-2 view
 * over the engine's lever outputs and the tenant's own shares (data-only dimension `lever_quality`).
 *
 * - `GET  /api/t/:tenant/quality?scenario=`         → `SavingsQuality`
 * - `POST /api/t/:tenant/quality/levers/:lever`     `QualityOverrideRequest` → `SavingsQuality`
 *
 * Units: money is `$M`; every share and `headline.share` a fraction (0.5 = 50%). The classification holds for the
 * tenant (every scenario); a lever's saving is the scenario's.
 */

/** `?scenario=` of the read. */
export const QualityQuery = z.object({ scenario: ScenarioId });
export type QualityQuery = z.infer<typeof QualityQuery>;

export const QualityParams = z.object({ tenant: TenantSlug, lever: MemberKey });

/** The axes: hard (cash, not soft), recurring (not one-time), capex (not opex), avoid (cost avoidance). */
export const QualityAxis = z.enum(['hard', 'recurring', 'capex', 'avoid']);
export type QualityAxis = z.infer<typeof QualityAxis>;

const Share = z.number().min(0).max(1);
const Shares = z.object({ hard: Share, recurring: Share, capex: Share, avoid: Share });
const Marks = z.object({ hard: z.boolean(), recurring: z.boolean(), capex: z.boolean(), avoid: z.boolean() });

/** The waterfall bars in order: level, −soft, −avoidance, −one-time, level. */
export const QualityStepKey = z.enum(['gross', 'soft', 'avoidance', 'oneTime', 'hardRecurring']);
export type QualityStepKey = z.infer<typeof QualityStepKey>;

const qualityStep = <K extends QualityStepKey>(key: K) =>
  z.object({
    key: z.literal(key),
    /** Node the bar comes from, for the trace drawer; null for a derived bar. */
    cell: CellKey.nullable(),
    /** Level for `gross` and `hardRecurring`; the (negative) change between. */
    value: z.number(),
    /** Bar extent, so tier 1 draws the waterfall without summing. */
    from: z.number(),
    to: z.number(),
  });

/** One lever: its classified saving, the default shares, those in use and which axes are the tenant's own. */
export const QualityLever = z.object({
  lever: MemberKey,
  label: OneLine,
  /** `lev.iy`. */
  gross: z.number(),
  soft: z.number(),
  avoidance: z.number(),
  oneTime: z.number(),
  hardRecurring: z.number(),
  /** The part of `hardRecurring` that is capex. */
  hardRecurringCapex: z.number(),
  defaults: Shares,
  effective: Shares,
  overridden: Marks,
});
export type QualityLever = z.infer<typeof QualityLever>;

/** `GET /api/t/:tenant/quality?scenario=`. CY27 in-year, the basis of `res.net`. */
export const SavingsQuality = z.object({
  scenarioId: ScenarioId,
  steps: z.tuple([
    qualityStep('gross'),
    qualityStep('soft'),
    qualityStep('avoidance'),
    qualityStep('oneTime'),
    qualityStep('hardRecurring'),
  ]),
  /** Opex / capex split of the hard, recurring, budget-reducing saving. */
  split: z.object({ opex: z.number(), capex: z.number() }),
  /** "Of `identified`, `hardRecurring` is hard recurring budget reduction." */
  headline: z.object({ identified: z.number(), hardRecurring: z.number(), share: z.number() }),
  /**
   * What counts toward the target (cash basis, as `res.net`): `reported` = `res.net`; `countable` = gross − soft −
   * avoidance − `costToAchieve` (`res.tot_ot_it`); `gap` = countable − `bar`; `reportedGap` = `res.gap`.
   */
  target: z.object({
    target: z.number(),
    bar: z.number(),
    costToAchieve: z.number(),
    reported: z.number(),
    countable: z.number(),
    gap: z.number(),
    reportedGap: z.number(),
  }),
  /** Levers in display order. */
  levers: z.array(QualityLever),
});
export type SavingsQuality = z.infer<typeof SavingsQuality>;

/**
 * Set axes of one lever (a share 0..1) or reset them to the default (`null`); axes left out stay as they are.
 * Answers the waterfall of `scenarioId`.
 */
export const QualityOverrideRequest = z
  .object({
    scenarioId: ScenarioId,
    hard: Share.nullable().optional(),
    recurring: Share.nullable().optional(),
    capex: Share.nullable().optional(),
    avoid: Share.nullable().optional(),
    clientRequestId: ClientRequestId.optional(),
  })
  .refine((r) => ['hard', 'recurring', 'capex', 'avoid'].some((k) => r[k as QualityAxis] !== undefined), {
    message: 'name at least one axis',
  });
export type QualityOverrideRequest = z.infer<typeof QualityOverrideRequest>;
