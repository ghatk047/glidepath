/**
 * QNT-02: the dense simplex behind the CVaR frontier's cutting-plane masters. Textbook programs with known
 * optima, phase 1 (negative right-hand sides), free and upper-bounded variables, redundant rows, Beale's
 * cycling example (Bland's rule must not cycle), and the infeasible, unbounded and empty-box statuses.
 */
import { describe, expect, it } from 'vitest';
import { solveLp, type LpResult } from './lp';

const optimal = (r: LpResult) => {
  expect(r.status).toBe('optimal');
  return r as Extract<LpResult, { status: 'optimal' }>;
};

describe('QNT-02 simplex: known optima', () => {
  it('max 3x + 5y s.t. x ≤ 4, 2y ≤ 12, 3x + 2y ≤ 18 is 36 at (2, 6)', () => {
    const r = optimal(
      solveLp({
        objective: [3, 5],
        rows: [
          { a: [1, 0], b: 4 },
          { a: [0, 2], b: 12 },
          { a: [3, 2], b: 18 },
        ],
      }),
    );
    expect(r.value).toBeCloseTo(36, 10);
    expect([...r.x]).toEqual([expect.closeTo(2, 10), expect.closeTo(6, 10)]);
  });

  it('phase 1: max −x − y s.t. x + y ≥ 2 (a negative right-hand side) is −2', () => {
    const r = optimal(solveLp({ objective: [-1, -1], rows: [{ a: [-1, -1], b: -2 }] }));
    expect(r.value).toBeCloseTo(-2, 10);
    expect(r.x[0]! + r.x[1]!).toBeCloseTo(2, 10);
  });

  it('bounds as variable bounds: max x + y with x ∈ [1, 3], y ≤ 2 upper only (lower −∞), x + y ≤ 4', () => {
    const r = optimal(solveLp({ objective: [1, 1], rows: [{ a: [1, 1], b: 4 }], lower: [1, -Infinity], upper: [3, 2] }));
    expect(r.value).toBeCloseTo(4, 10);
    const lo = optimal(solveLp({ objective: [-1, 0], rows: [], lower: [1, 0], upper: [3, 0] }));
    expect(lo.x[0]).toBeCloseTo(1, 12);
  });

  it('a free variable: min t s.t. t ≥ |x − 3|, x ∈ [0, 10] is 0 at x = 3', () => {
    const r = optimal(
      solveLp({
        objective: [0, -1],
        rows: [
          { a: [1, -1], b: 3 },
          { a: [-1, -1], b: -3 },
        ],
        lower: [0, -Infinity],
        upper: [10, Infinity],
      }),
    );
    expect(r.value).toBeCloseTo(0, 10);
    expect(r.x[0]).toBeCloseTo(3, 10);
    // And a free variable pushed negative: min t s.t. t ≥ x − 3, t ≥ −x − 1 over x ∈ [−1, 1]: −2 at x = 1 … t = −2.
    const neg = optimal(
      solveLp({
        objective: [0, -1],
        rows: [
          { a: [1, -1], b: 3 },
          { a: [-1, -1], b: 1 },
        ],
        lower: [-1, -Infinity],
        upper: [1, Infinity],
      }),
    );
    expect(neg.value).toBeCloseTo(2, 10);
    expect(neg.x[1]).toBeCloseTo(-2, 10);
  });

  it('redundant rows (x + y = 2 written as two inequalities, twice) keep the optimum: max x + 2y = 4', () => {
    const r = optimal(
      solveLp({
        objective: [1, 2],
        rows: [
          { a: [1, 1], b: 2 },
          { a: [-1, -1], b: -2 },
          { a: [2, 2], b: 4 },
          { a: [-2, -2], b: -4 },
        ],
      }),
    );
    expect(r.value).toBeCloseTo(4, 10);
    expect(r.x[1]).toBeCloseTo(2, 10);
  });

  it("Beale's cycling example ends at 5/4 (Bland's rule does not cycle)", () => {
    const r = optimal(
      solveLp({
        objective: [0.75, -20, 0.5, -6],
        rows: [
          { a: [0.25, -8, -1, 9], b: 0 },
          { a: [0.5, -12, -0.5, 3], b: 0 },
          { a: [0, 0, 1, 0], b: 1 },
        ],
      }),
    );
    expect(r.value).toBeCloseTo(1.25, 10);
    expect([...r.x]).toEqual([expect.closeTo(1, 10), expect.closeTo(0, 10), expect.closeTo(1, 10), expect.closeTo(0, 10)]);
  });

  it('is deterministic: the same program gives the same vertex, bit for bit', () => {
    const lp = { objective: [1, 1, 1], rows: [{ a: [1, 1, 1], b: 1 }] };
    expect(optimal(solveLp(lp)).x).toEqual(optimal(solveLp(lp)).x);
  });
});

describe('QNT-02 simplex: statuses', () => {
  it('infeasible rows, an empty box', () => {
    expect(solveLp({ objective: [1], rows: [{ a: [1], b: -1 }] }).status).toBe('infeasible');
    expect(solveLp({ objective: [1], rows: [], lower: [2], upper: [1] }).status).toBe('infeasible');
    expect(
      solveLp({
        objective: [1, 1],
        rows: [
          { a: [1, 1], b: 1 },
          { a: [-1, -1], b: -3 },
        ],
      }).status,
    ).toBe('infeasible');
  });

  it('unbounded: max x with no upper bound', () => {
    expect(solveLp({ objective: [1, 0], rows: [{ a: [0, 1], b: 1 }] }).status).toBe('unbounded');
    expect(solveLp({ objective: [1], rows: [], lower: [-Infinity], upper: [Infinity] }).status).toBe('unbounded');
  });

  it('missing coefficients read as 0; a program with no rows sits on its bounds', () => {
    const r = optimal(solveLp({ objective: [2, -1], rows: [{ a: [1], b: 5 }], upper: [Infinity, 4] }));
    expect(r.value).toBeCloseTo(10, 10);
    expect(r.x[1]).toBe(0);
  });
});
