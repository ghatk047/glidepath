import { COMPARE_MAX, COMPARE_MIN } from '@glidepath/api-contract';

/**
 * Presentation ranges of the builder's controls. They are not model numbers: tier 2 owns the bounds and
 * answers a value past them with a VR04 violation, which the screen shows next to the control.
 *
 * - `INTENSITY`: the lever slider. 1 keeps the base scenario's values, 0 takes the lever's inputs to
 *   their registry floor, past 1 stretches them. Tier 2 sends no upper bound before a recipe is checked
 *   (the largest intensity a lever allows is named in the violation), so the track stops at 2.
 * - `PHASING`: months every lever start moves (stepper); tier 2 clamps each start and warns.
 * - `PREVIEW_DEBOUNCE_MS`: quiet time after the last control change before `POST builder/preview`.
 */
export const INTENSITY = { min: 0, max: 2, step: 0.05, base: 1 } as const;
export const PHASING = { min: -6, max: 6, step: 1 } as const;
export const PREVIEW_DEBOUNCE_MS = 250;
export const COMPARE = { min: COMPARE_MIN, max: COMPARE_MAX } as const;
