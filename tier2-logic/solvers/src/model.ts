import type { StressPreset } from './problems/stress';
import type { CellKey, CompiledModel, Evaluation, ModelBundle, TenantMembers } from '@glidepath/engine';

/**
 * What every solver runs on (the `model` of `runSolver(model, params, …)`): a compiled model, the
 * evaluation of the start scenario, and the registry. Tier 2 builds it from the session or the job's
 * scenario; the solvers never read tier 3.
 */
export interface SolverModel {
  readonly compiled: CompiledModel;
  /** Evaluation of the start point (the scenario's committed inputs and pins). */
  readonly base: Evaluation;
  /** The model_version: variables (registry: kind, min, max, step, dims, scenario_varies). */
  readonly bundle: Pick<ModelBundle, 'variables'>;
  /** Tenant members, in evaluation order: dimensioned decision variables expand over them. */
  readonly members: TenantMembers;
  /**
   * Resolved inputs of the presets whose per-cell maximum is the stretch cap of a lever-intensity input
   * (`solvers.json` `decision_variable_sets.lever_intensity`: "stretch cap default = max(C, D) preset
   * value"). Which presets count is tenant data the caller supplies; absent or empty = no stretch cap.
   */
  readonly stretch?: readonly ReadonlyMap<CellKey, number>[];
  /** User-widened caps per cell (04 §1: "The user can widen it"); replace the stretch-capped upper bound. */
  readonly caps?: ReadonlyMap<CellKey, number>;
  /**
   * WHY-01: decisions forced to a value. A pinned cell's decision bounds are `[value, value]`; `base` must already
   * hold the value (`pinModel` builds both), so no search moves it.
   */
  readonly pins?: ReadonlyMap<CellKey, number>;
  /**
   * Named shocks of `solvers.json` `problems[stress_presets].examples` (`parseStressPresets`). Tenant and
   * spec data the caller supplies; the `stress_presets` problem has no list of its own.
   */
  readonly presets?: readonly StressPreset[];
  /**
   * Resolved inputs of the scenarios a `scenario_blend` may name as `from` / `to`, by scenario id
   * (`v_inputs_resolved`). Tenant data the caller supplies; the solvers never read tier 3.
   */
  readonly scenarios?: ReadonlyMap<string, ReadonlyMap<CellKey, number>>;
  /**
   * The reference scenarios of the Path screen's savings-vs-risk scatter, by preset key (`C`, `D`): their
   * resolved inputs (and pins). Tenant data the caller supplies. When present, a `min_risk_mix` result also
   * reports `net[<key>]` and `risk_exposure[<key>]` for each, and for `allvps` (the all-VP plan).
   */
  readonly references?: ReadonlyMap<string, ReferenceScenario>;
  /**
   * STU-01: the tenant's inventory rows a study reads (tier 2 loads them, a solver never reads tier 3). `device_lifecycle`
   * takes the asset register: one aggregated cohort per class, purchase year and ownership.
   */
  readonly studyData?: {
    readonly assets?: readonly {
      readonly class: string;
      readonly year: number;
      readonly count: number;
      readonly unit_cost: number;
      readonly ownership: 'own' | 'lease' | 'daas';
      readonly monthly?: number;
      readonly tickets?: number;
      /** SLB-15: net book value and tax written-down value of the cohort, dollars. */
      readonly nbv?: number;
      readonly tax_wdv?: number;
    }[];
    /** LIC-20: the licence lines and the usage segments (counts only; no person). */
    readonly licences?: readonly {
      readonly publisher: string;
      readonly product: string;
      readonly edition: string;
      readonly metric: 'user' | 'device' | 'core' | 'subscription';
      readonly owned: number;
      readonly unit_price: number;
      readonly renewal?: string;
      readonly cores?: number;
    }[];
    readonly usage?: readonly {
      readonly publisher: string;
      readonly needs: readonly { readonly product: string; readonly edition: string }[];
      readonly active: number;
      readonly inactive: number;
    }[];
    /** TEL-16: the site list (with its current circuits) and the price quotes. */
    readonly sites?: readonly {
      readonly id: string;
      readonly label: string;
      readonly kind: string;
      readonly region: string;
      readonly users: number;
      readonly lat?: number;
      readonly lon?: number;
      readonly mbps?: number;
      readonly tier?: 'gold' | 'silver' | 'bronze';
      readonly circuits: readonly { readonly carrier: string; readonly tech: string; readonly mbps: number; readonly monthly: number; readonly term_end?: string }[];
    }[];
    readonly offers?: readonly {
      readonly carrier: string;
      readonly tech: string;
      readonly region: string;
      readonly mbps: number;
      readonly monthly: number;
      readonly install?: number;
      readonly latency_ms?: number;
      readonly backup_only?: boolean;
    }[];
  };
}

/** Resolved inputs of one reference scenario (`v_inputs_resolved`: values, and pinned overrides). */
export interface ReferenceScenario {
  readonly values: ReadonlyMap<CellKey, number>;
  readonly overrides?: ReadonlyMap<CellKey, number>;
}
