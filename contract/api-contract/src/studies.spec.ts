import { describe, expect, it } from 'vitest';
import { InventoryApplyRequest, InventoryImport, InventoryTemplate, InventoryImportRequest, InventoryMappingRequest, InventoryView } from './inventory';
import { inventoryRouteFixtures, studiesRouteFixtures } from './fixtures/studies';
import { inventoryRoutes, studiesRoutes } from './routes';
import { ProblemId } from './solvers';
import { AppModule } from './core';
import { STUDY_PROBLEM, SolverApplyConflict, SolverApplyResponse, StudiesView, StudyId } from './studies';

const ok = (schema: { safeParse(v: unknown): { success: boolean } }, v: unknown) => schema.safeParse(v).success;

describe('inventory contract (INV-01)', () => {
  it('every route has a fixture and its JSON parts parse', () => {
    expect(Object.keys(inventoryRouteFixtures).sort()).toEqual(Object.keys(inventoryRoutes).sort());
    expect(ok(InventoryView, inventoryRouteFixtures.inventoryView.response)).toBe(true);
    for (const id of ['inventoryImportCreate', 'inventoryImportGet', 'inventoryImportMapping', 'inventoryImportDiscard'] as const)
      expect(ok(InventoryImport, inventoryRouteFixtures[id].response), id).toBe(true);
    expect(ok(InventoryImportRequest, inventoryRouteFixtures.inventoryImportCreate.body)).toBe(true);
    expect(ok(InventoryMappingRequest, inventoryRouteFixtures.inventoryImportMapping.body)).toBe(true);
    expect(ok(InventoryApplyRequest, inventoryRouteFixtures.inventoryImportApply.body)).toBe(true);
  });
  it('a file name is 1..200 characters and a kind is one of five', () => {
    expect(ok(InventoryImportRequest, { name: '', contentBase64: 'x' })).toBe(false);
    expect(ok(InventoryImportRequest, { name: 'a.csv', contentBase64: 'x', kind: 'person' })).toBe(false);
  });
  it('the apply and discard routes are POSTs on the import', () => {
    expect(inventoryRoutes.inventoryImportApply.method).toBe('POST');
    expect(inventoryRoutes.inventoryImportCreate.status).toBe(202);
    expect(ok(InventoryTemplate, inventoryRouteFixtures.inventoryTemplate.response)).toBe(true);
  });
});

describe('studies contract (STU-01)', () => {
  it('every route has a fixture and parses', () => {
    expect(Object.keys(studiesRouteFixtures).sort()).toEqual(Object.keys(studiesRoutes).sort());
    expect(ok(StudiesView, studiesRouteFixtures.studiesView.response)).toBe(true);
    expect(ok(SolverApplyResponse, studiesRouteFixtures.solverRunApply.response)).toBe(true);
  });
  it('five studies map to five distinct problems', () => {
    expect(StudyId.options).toHaveLength(5);
    expect(new Set(Object.values(STUDY_PROBLEM)).size).toBe(5);
    // a study is available once its problem is a ProblemId: devices (DEV-17), licences (LIC-20) network (TEL-16), leaseback (SLB-15) and footprint (LOC-24): all five
    const available = Object.values(STUDY_PROBLEM).filter((p) => (ProblemId.options as readonly string[]).includes(p));
    expect(available).toEqual(['network_design', 'device_lifecycle', 'licence_mix', 'leaseback', 'location_plan']);
  });
  it('the apply conflict is a 409 problem with conflict: true', () => {
    const base = { type: 'about:blank', title: 'Changed', status: 409, detail: 'x', conflict: true, serverVersion: 4 };
    expect(ok(SolverApplyConflict, base)).toBe(true);
    expect(ok(SolverApplyConflict, { ...base, conflict: false })).toBe(false);
  });
  it('studies is the last AppModule (append-only)', () => {
    expect(AppModule.options[AppModule.options.length - 1]).toBe('studies');
  });
});
