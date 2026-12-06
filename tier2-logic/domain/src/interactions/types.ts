// LIX-01 view-model. Domain may not import contract/api-contract (02 §1), so these mirror the contract's
// interactions.ts schemas field for field (`LeverInteractions` and its parts); the server parses the payload with them.

/** One pair of levers on at least one shared cost pool, or with an engine interaction, or a tenant dial. */
export interface InteractionPair {
  /** Lever ids, `a` before `b` in display order. */
  readonly a: string;
  readonly b: string;
  /** Pools where both levers save money (positive `lev.eff`), in display order. */
  readonly pools: readonly string[];
  /** CY27 in-year, $M: Σ over shared pools of min(a's saving, b's saving) on the pool: what an overlap of 100% would remove. */
  readonly base: number;
  /** CY27 in-year net, $M, the engine already takes out for the pair: −(net(both) − net(A) − net(B) + net(neither)). */
  readonly engine: number;
  /** Illustrative default factor 0..1 (data), and the factor in use (the tenant's own dial, else the default). */
  readonly defaultFactor: number;
  readonly factor: number;
  readonly overridden: boolean;
  /** CY27 in-year, $M taken off net for the pair, ≥ 0, after the caps: `factor × base` at most. */
  readonly adjustment: number;
}

/** `GET interactions` (contract `LeverInteractions`). Money in $M, CY27 in-year (the basis of `res.net`). */
export interface LeverInteractionsView {
  readonly scenarioId: string;
  /** `res.net`, the engine's. */
  readonly net: number;
  /** Σ pair adjustments. */
  readonly adjustment: number;
  /** `net − adjustment`. */
  readonly adjustedNet: number;
  /** The levers that save something in the scenario, in display order (the matrix axes). */
  readonly levers: readonly { readonly lever: string; readonly label: string }[];
  /** Pairs worth showing (shared pool, engine interaction or own dial), in matrix order. */
  readonly pairs: readonly InteractionPair[];
  /** The five largest adjustments, largest first. */
  readonly top: readonly { readonly a: string; readonly b: string; readonly adjustment: number }[];
}
