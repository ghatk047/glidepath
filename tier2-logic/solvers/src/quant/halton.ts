/**
 * QNT-03: a scrambled Halton sequence, the low-discrepancy source of a Sobol design's uniforms.
 *
 * Dimension d (0-based) is the radical inverse in base p_d, the (d + 1)-th prime, of the point index n ≥ 1, with
 * every digit position t passed through its own seeded random permutation π_{d,t} of {0, …, p_d − 1} (random digit
 * permutation scrambling): u_d(n) = Σ_t π_{d,t}(a_t(n)) p_d^−(t+1), over the digits a_t of n in base p_d. The
 * scramble breaks the correlations plain Halton has between high dimensions and keeps the low discrepancy of each
 * projection. Digit positions run to the double's 53-bit resolution, so the trailing (permuted) zeros of n count
 * too, and every value lies strictly inside (0, 1), which inverse distribution functions need.
 *
 * Pure and seeded: the permutations come from the Monte Carlo `Stream` named by dimension, so a point depends only
 * on the seed, the name, its dimension and its index.
 */
import { SolverError } from '../errors';
import { Stream } from '../problems/monte-carlo/rng';

/** Bits of a double's mantissa: the resolution the digit expansion is carried to. */
const MANTISSA_BITS = 53;
const BINARY = 2;
/** Smallest and largest value returned: the open interval (0, 1) at double resolution. */
const U_MIN = BINARY ** -MANTISSA_BITS;
const U_MAX = 1 - U_MIN;
const FIRST_PRIME = 2;

/** The first `n` primes. */
export function primes(n: number): number[] {
  const out: number[] = [];
  for (let c = FIRST_PRIME; out.length < n; c++) {
    if (out.every((p) => p * p > c || c % p !== 0)) out.push(c);
  }
  return out;
}

export class ScrambledHalton {
  private readonly bases: readonly number[];
  /** Per dimension, per digit position, the digit permutation. */
  private readonly perms: readonly (readonly Uint16Array[])[];
  private readonly digits: Uint32Array;

  constructor(
    readonly dims: number,
    seed: number,
    name = 'halton',
  ) {
    if (!Number.isSafeInteger(dims) || dims < 1) throw new SolverError('BAD_PARAMS', `halton: dims ${dims} is not a positive integer`);
    this.bases = primes(dims);
    this.perms = this.bases.map((b, d) => {
      const s = new Stream(seed, `${name}:${d}`);
      const positions = Math.ceil(MANTISSA_BITS / Math.log2(b));
      return Array.from({ length: positions }, () => {
        const p = Uint16Array.from({ length: b }, (_, i) => i);
        for (let i = b - 1; i > 0; i--) {
          const j = Math.floor(s.uniform() * (i + 1));
          const t = p[i]!;
          p[i] = p[j]!;
          p[j] = t;
        }
        return p;
      });
    });
    this.digits = new Uint32Array(MANTISSA_BITS);
  }

  /** Point `n` (an integer ≥ 1) of the sequence into `out` (length ≥ dims). */
  point(n: number, out: Float64Array): Float64Array {
    if (!Number.isSafeInteger(n) || n < 1) throw new SolverError('BAD_PARAMS', `halton: index ${n} is not a positive integer`);
    for (let d = 0; d < this.dims; d++) {
      const b = this.bases[d]!;
      const perm = this.perms[d]!;
      let m = n;
      for (let t = 0; t < perm.length; t++) {
        this.digits[t] = m % b;
        m = Math.floor(m / b);
      }
      // Horner from the last digit position: Σ_t π_t(a_t) b^−(t+1).
      let u = 0;
      for (let t = perm.length - 1; t >= 0; t--) u = (u + perm[t]![this.digits[t]!]!) / b;
      out[d] = Math.min(U_MAX, Math.max(U_MIN, u));
    }
    return out;
  }
}
