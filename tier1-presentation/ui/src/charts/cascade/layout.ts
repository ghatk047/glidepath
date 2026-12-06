/** Cascade geometry: pure functions of the steps, no DOM. Units are SVG user units of `CASCADE_VIEWBOX`. */

export const CASCADE_VIEWBOX = { width: 640, height: 236 } as const;
export const CASCADE_PLOT = { left: 8, right: 632, top: 30, bottom: 190 } as const;
/** Bar width as a share of its band, and the least height a non-zero bar shows. */
export const CASCADE_BAR_SHARE = 0.62;
export const CASCADE_MIN_BAR = 2;

/** A segment of one bar (the opex / capex split of the last bar), bottom up. */
export interface CascadePart {
  key: string;
  value: number;
}

/** One bar: `from`..`to` its extent on the value axis (as tier 2 sent it), `value` its direct label. */
export interface CascadeStep {
  key: string;
  label: string;
  value: number;
  from: number;
  to: number;
  /** Tone of the bar (`data-tone`): total, soft, avoid, once, hard. */
  tone: string;
  /** Trace-drawer cell, when the bar has one. */
  cell?: string | null;
  /** Splits the bar bottom-up; its values are shares of the bar, so they need not sum to its extent exactly. */
  parts?: readonly CascadePart[];
}

export interface CascadeBar {
  step: CascadeStep;
  x: number;
  width: number;
  cx: number;
  y: number;
  height: number;
  parts: { key: string; y: number; height: number }[];
}

export interface CascadeGeometry {
  bars: CascadeBar[];
  /** y of the value axis' zero. */
  yZero: number;
  y: (v: number) => number;
  /** y of the reference line, null without one. */
  yRef: number | null;
}

/** The top of the axis: the highest extent or reference, never 0. */
export function cascadeCeiling(steps: readonly CascadeStep[], reference?: number | null): number {
  const top = Math.max(0, reference ?? 0, ...steps.flatMap((s) => [s.from, s.to]));
  return top > 0 ? top : 1;
}

export function cascadeGeometry(steps: readonly CascadeStep[], reference?: number | null): CascadeGeometry {
  const { left, right, top, bottom } = CASCADE_PLOT;
  const ceiling = cascadeCeiling(steps, reference);
  const y = (v: number): number => bottom - (Math.min(Math.max(v, 0), ceiling) / ceiling) * (bottom - top);
  const band = (right - left) / Math.max(steps.length, 1);
  const width = band * CASCADE_BAR_SHARE;
  const bars = steps.map((step, i) => {
    const cx = left + band * (i + 0.5);
    const yTop = y(Math.max(step.from, step.to));
    const yBottom = y(Math.min(step.from, step.to));
    const height = Math.abs(step.from - step.to) === 0 ? 0 : Math.max(yBottom - yTop, CASCADE_MIN_BAR);
    const total = (step.parts ?? []).reduce((s, p) => s + Math.max(p.value, 0), 0);
    let cursor = yTop + height;
    const parts = (step.parts ?? []).map((p) => {
      const h = total > 0 ? (Math.max(p.value, 0) / total) * height : 0;
      cursor -= h;
      return { key: p.key, y: cursor, height: h };
    });
    return { step, x: cx - width / 2, width, cx, y: yTop, height, parts };
  });
  return { bars, yZero: bottom, y, yRef: reference === null || reference === undefined ? null : y(reference) };
}
