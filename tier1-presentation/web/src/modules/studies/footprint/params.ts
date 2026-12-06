import { useSyncExternalStore } from 'react';
import type { LocationPlanParams } from '@glidepath/api-contract';

type Overrides = NonNullable<LocationPlanParams['overrides']>;
type Split = NonNullable<LocationPlanParams['split']>;

/** What the person chose on the footprint study's steps. Fields stay absent until changed: tier 2 fills the defaults. */
export interface FootprintSettings {
  horizon?: 3 | 4 | 5;
  /** Included location ids; absent = every location. The home location is always in (tier 2). */
  locations?: string[];
  cap?: number;
  severance?: boolean;
  growth?: number;
  overrides?: Overrides;
  split?: Split;
  /** The family whose rates the More table shows. */
  family?: string;
}

let state: FootprintSettings = {};
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** The footprint study's settings, shared by its Today, Settings and Result steps (one study open at a time). */
export function useFootprintSettings(): [FootprintSettings, (patch: Partial<FootprintSettings>) => void] {
  const s = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
  return [
    s,
    (patch) => {
      state = { ...state, ...patch };
      emit();
    },
  ];
}

export const resetFootprintSettings = (): void => {
  state = {};
  emit();
};

/** The params of a run: only what the person chose. */
export function footprintParams(s: FootprintSettings): LocationPlanParams {
  return {
    ...(s.horizon === undefined ? {} : { horizon: s.horizon }),
    ...(s.locations === undefined ? {} : { locations: s.locations }),
    ...(s.cap === undefined ? {} : { concentrationCap: s.cap }),
    ...(s.severance === undefined ? {} : { allowSeverance: s.severance }),
    ...(s.growth === undefined ? {} : { demandGrowth: s.growth }),
    ...(s.overrides === undefined || Object.keys(s.overrides).length === 0 ? {} : { overrides: s.overrides }),
    ...(s.split === undefined || Object.keys(s.split).length === 0 ? {} : { split: s.split }),
  };
}
