// SQW-01 view-model. Domain may not import contract/api-contract (02 §1), so these mirror the contract's
// quality.ts schemas field for field (`SavingsQuality` and its parts); the server parses the payload with
// them, which brands the keys.

import type { QUALITY_AXES } from '../validation';

/** The four classification axes, each a share 0..1 of a lever's CY27 in-year saving (see quality.ts). */
export type QualityAxis = (typeof QUALITY_AXES)[number];

/** A lever's four shares. */
export type QualityShares = Readonly<Record<QualityAxis, number>>;

/** The waterfall's bars, in order. */
export const QUALITY_STEP_KEYS = ['gross', 'soft', 'avoidance', 'oneTime', 'hardRecurring'] as const;
export type QualityStepKey = (typeof QUALITY_STEP_KEYS)[number];

/** One bar: a level for `gross` and `hardRecurring`, a signed (negative) change between; `from`/`to` its extent. */
export interface QualityStep {
  readonly key: QualityStepKey;
  /** The engine cell the bar comes from (contract CellKey), for the trace drawer; null for a derived bar. */
  readonly cell: string | null;
  readonly value: number;
  readonly from: number;
  readonly to: number;
}

/** One lever's row: its classified saving, the default shares, those in use and which are the tenant's own. */
export interface QualityLeverRow {
  readonly lever: string;
  readonly label: string;
  /** `lev.iy`, $M. */
  readonly gross: number;
  readonly soft: number;
  readonly avoidance: number;
  readonly oneTime: number;
  readonly hardRecurring: number;
  /** The part of `hardRecurring` that is capex. */
  readonly hardRecurringCapex: number;
  readonly defaults: QualityShares;
  readonly effective: QualityShares;
  readonly overridden: Readonly<Record<QualityAxis, boolean>>;
}

/** `GET quality` (contract `SavingsQuality`). Money in $M, CY27 in-year (the basis of `res.net`). */
export interface SavingsQualityView {
  readonly scenarioId: string;
  readonly steps: readonly [QualityStep, QualityStep, QualityStep, QualityStep, QualityStep];
  /** Opex / capex split of the hard, recurring, budget-reducing saving. */
  readonly split: { readonly opex: number; readonly capex: number };
  /** "Of `identified`, `hardRecurring` is hard recurring budget reduction"; `share` = hardRecurring / identified (0 when none). */
  readonly headline: { readonly identified: number; readonly hardRecurring: number; readonly share: number };
  /**
   * Against the target (cash basis, as `res.net`): `reported` = `res.net`; `countable` = gross − soft − avoidance −
   * one-time cost charged to IT (`res.tot_ot_it`); `gap` = countable − `bar`; `reportedGap` = `res.gap`.
   */
  readonly target: {
    readonly target: number;
    readonly bar: number;
    readonly costToAchieve: number;
    readonly reported: number;
    readonly countable: number;
    readonly gap: number;
    readonly reportedGap: number;
  };
  /** Levers in display order. */
  readonly levers: readonly QualityLeverRow[];
}
