import { z } from 'zod';
import { ClientRequestId, MemberKey, OneLine, ScenarioId, TenantSlug } from './ids';

/**
 * Lever interaction effects (LIX-01): levers that save on the same cost pool overlap, so their savings do not simply
 * add. A tier-2 view over the engine's pool savings, the engine's own interaction per pair and the tenant's overlap
 * dials (data-only dimension `lever_overlap`).
 *
 * - `GET  /api/t/:tenant/interactions?scenario=`           → `LeverInteractions`
 * - `POST /api/t/:tenant/interactions/:a/:b`               `InteractionOverrideRequest` → `LeverInteractions`
 *
 * Units: money is `$M`, CY27 in-year (the basis of `res.net`); `factor` and `defaultFactor` are fractions 0..1.
 * `adjustment` = factor × base at most (after the caps): what the dial takes off net for the pair.
 */

/** `?scenario=` of the read. */
export const InteractionsQuery = z.object({ scenario: ScenarioId });
export type InteractionsQuery = z.infer<typeof InteractionsQuery>;

export const InteractionParams = z.object({ tenant: TenantSlug, a: MemberKey, b: MemberKey });

const Share = z.number().min(0).max(1);

/** One pair of levers: shared pools, the overlappable amount, what the engine already removes, the dial and its effect. */
export const InteractionPair = z.object({
  /** Lever ids, `a` before `b` in display order. */
  a: MemberKey,
  b: MemberKey,
  /** Pools where both levers save money. */
  pools: z.array(MemberKey),
  /** What a 100% overlap would remove: Σ over shared pools of the smaller lever's saving. */
  base: z.number(),
  /** Already in the model: what the engine's own pool sequencing takes out for the pair (its interaction, negated). */
  engine: z.number(),
  /** Illustrative default (data) and the factor in use (the tenant's own dial, else the default). */
  defaultFactor: Share,
  factor: Share,
  overridden: z.boolean(),
  /** What the dial takes off net, ≥ 0. */
  adjustment: z.number().min(0),
});
export type InteractionPair = z.infer<typeof InteractionPair>;

/** `GET /api/t/:tenant/interactions?scenario=`. */
export const LeverInteractions = z.object({
  scenarioId: ScenarioId,
  /** `res.net`, the engine's. */
  net: z.number(),
  /** Σ pair adjustments. */
  adjustment: z.number().min(0),
  /** `net − adjustment`. */
  adjustedNet: z.number(),
  /** The levers that save something in the scenario, in display order (the matrix axes). */
  levers: z.array(z.object({ lever: MemberKey, label: OneLine })),
  /** Pairs worth showing: a shared pool, an engine interaction or an own dial. */
  pairs: z.array(InteractionPair),
  /** The five largest adjustments, largest first. */
  top: z.array(z.object({ a: MemberKey, b: MemberKey, adjustment: z.number() })).max(5),
});
export type LeverInteractions = z.infer<typeof LeverInteractions>;

/** Set the dial of a pair (a factor 0..1) or reset it to the default (`null`). Answers the view of `scenarioId`. */
export const InteractionOverrideRequest = z.object({
  scenarioId: ScenarioId,
  factor: Share.nullable(),
  clientRequestId: ClientRequestId.optional(),
});
export type InteractionOverrideRequest = z.infer<typeof InteractionOverrideRequest>;
