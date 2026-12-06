import { describe, expect, it } from 'vitest';
import { CapacityDemandRequest, CapacityInput, CapacityRoleRequest, CapacityView } from './capacity';
import { capacityRouteFixtures } from './fixtures/m6';
import { WavePlanParams } from './solvers';

const ok = (schema: { safeParse(v: unknown): { success: boolean } }, v: unknown) => schema.safeParse(v).success;
const flat = (x: number) => new Array<number>(12).fill(x);

describe('capacity contract', () => {
  it('the fixtures parse against the view', () => {
    for (const f of Object.values(capacityRouteFixtures)) expect(ok(CapacityView, f.response)).toBe(true);
  });
  it('a role request holds 12 months of FTE, none negative', () => {
    expect(ok(CapacityRoleRequest, { fte: flat(2) })).toBe(true);
    expect(ok(CapacityRoleRequest, { fte: flat(2).slice(1) })).toBe(false);
    expect(ok(CapacityRoleRequest, { fte: [...flat(2).slice(1), -1] })).toBe(false);
  });
  it('a demand request sets whole months 1..12 and a lag 0..11, or resets', () => {
    expect(ok(CapacityDemandRequest, { role: 'sourcing', total: 4, months: 3, lag: 0 })).toBe(true);
    expect(ok(CapacityDemandRequest, { role: 'sourcing', reset: true })).toBe(true);
    expect(ok(CapacityDemandRequest, { role: 'sourcing', months: 0 })).toBe(false);
    expect(ok(CapacityDemandRequest, { role: 'sourcing', lag: 12 })).toBe(false);
    expect(ok(CapacityDemandRequest, { role: 'Bad Role', total: 1 })).toBe(false);
  });
  it('wave_plan params take useCapacity and a capacity', () => {
    const capacity = { roles: [{ id: 'architects', available: flat(3) }], demand: [{ lever: 'L01', role: 'architects', total: 6, months: 3, lag: 0 }] };
    expect(ok(CapacityInput, capacity)).toBe(true);
    expect(ok(WavePlanParams, { useCapacity: true, capacity })).toBe(true);
    expect(ok(WavePlanParams, {})).toBe(true);
    expect(ok(WavePlanParams, { capacity: { ...capacity, roles: [{ id: 'architects', available: [1] }] } })).toBe(false);
  });
});
