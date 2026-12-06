import { useSyncExternalStore } from 'react';
import type { LicenceMixParams, LicenceMove, StudyTile } from '@glidepath/api-contract';

/** What the person chose on the licence study's Settings step. Fields stay absent until changed: tier 2 fills the defaults. */
export interface LicenceSettings {
  moves?: LicenceMove[];
  /** Share of seats kept above use, a fraction. */
  buffer?: number;
  wait?: boolean;
  /** Set by "Use sample" or "Use sample usage"; absent = the tenant's own data when it has it all, else the sample. */
  source?: 'sample' | 'tenant';
  /** Read the tenant's licences against a sample usage picture. */
  sampleUsage?: boolean;
}

let state: LicenceSettings = {};
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** The licence study's settings, shared by its Settings and Result steps (one study open at a time). */
export function useLicenceSettings(): [LicenceSettings, (patch: Partial<LicenceSettings>) => void] {
  const s = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
  return [s, (patch) => { state = { ...state, ...patch }; emit(); }];
}

export const resetLicenceSettings = (): void => {
  state = {};
  emit();
};

/** "Use sample" (everything illustrative) or "Use sample usage" (the tenant's licences, illustrative usage). */
export const setLicenceSource = (source: 'sample' | 'tenant', sampleUsage = false): void => {
  state = { ...state, source, sampleUsage };
  emit();
};

const rowsOf = (tile: StudyTile, kind: 'licence' | 'usage'): number => tile.data.find((d) => d.kind === kind)?.rows ?? 0;
export const hasLicences = (tile: StudyTile): boolean => rowsOf(tile, 'licence') > 0;
export const hasUsage = (tile: StudyTile): boolean => rowsOf(tile, 'usage') > 0;

/** The params of a run: only what the person chose, plus where the estate comes from. */
export function licenceParams(s: LicenceSettings, tile: StudyTile): LicenceMixParams {
  const source = s.source ?? (tile.ready ? 'tenant' : 'sample');
  return {
    data: { source },
    ...(source === 'tenant' && s.sampleUsage === true ? { sampleUsage: true } : {}),
    ...(s.moves === undefined ? {} : { moves: s.moves }),
    ...(s.buffer === undefined ? {} : { buffer: s.buffer }),
    ...(s.wait === undefined ? {} : { respectRenewals: s.wait }),
  };
}
