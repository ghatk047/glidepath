/**
 * Donut geometry from shares tier 2 sent (each slice's share of the whole, 0..1): no value is summed or divided
 * here, the shares are laid end to end round the circle from 12 o'clock, clockwise.
 */
export const PIE_VIEWBOX = 120;
const C = PIE_VIEWBOX / 2;
export const PIE_OUTER = 54;
export const PIE_INNER = 34;
const TAU = Math.PI * 2;
/** A full slice is drawn as two halves (an SVG arc cannot start and end at the same point). */
const FULL = 0.9999;

export interface PieSliceGeometry {
  readonly key: string;
  readonly path: string;
  readonly start: number;
  readonly end: number;
}

const point = (r: number, turn: number): [number, number] => {
  const a = turn * TAU - Math.PI / 2;
  return [C + r * Math.cos(a), C + r * Math.sin(a)];
};
const n = (v: number) => Math.round(v * 1000) / 1000;

function ring(t0: number, t1: number): string {
  const large = t1 - t0 > 0.5 ? 1 : 0;
  const [ox0, oy0] = point(PIE_OUTER, t0);
  const [ox1, oy1] = point(PIE_OUTER, t1);
  const [ix1, iy1] = point(PIE_INNER, t1);
  const [ix0, iy0] = point(PIE_INNER, t0);
  return [
    `M${n(ox0)} ${n(oy0)}`,
    `A${PIE_OUTER} ${PIE_OUTER} 0 ${large} 1 ${n(ox1)} ${n(oy1)}`,
    `L${n(ix1)} ${n(iy1)}`,
    `A${PIE_INNER} ${PIE_INNER} 0 ${large} 0 ${n(ix0)} ${n(iy0)}`,
    'Z',
  ].join('');
}

/** One ring segment per slice with a share above 0; shares past the whole are cut at the end of the circle. */
export function pieGeometry(slices: readonly { key: string; share: number }[]): PieSliceGeometry[] {
  const out: PieSliceGeometry[] = [];
  let at = 0;
  for (const s of slices) {
    const share = Math.max(0, Math.min(1 - at, s.share));
    if (share <= 0) continue;
    const end = at + share;
    const path = share >= FULL ? `${ring(at, at + 0.5)}${ring(at + 0.5, at + FULL)}` : ring(at, end);
    out.push({ key: s.key, path, start: at, end });
    at = end;
  }
  return out;
}
