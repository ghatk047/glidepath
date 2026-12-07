import { useSyncExternalStore } from 'react';
import type { DeviceLifecycleParams, DeviceOption, StudyTile } from '@glidepath/api-contract';
import { sourceFor } from '../state';

/** What the person chose on the device study's Settings step. Fields stay absent until changed: tier 2 fills the defaults. */
export interface DeviceSettings {
  horizon?: 3 | 5;
  options?: DeviceOption[];
  fill?: 0.9 | 0.95 | 0.99;
  share?: number;
  discountRate?: number;
  energyPrice?: number;
  loadedHourly?: number;
  cycles?: Record<string, number>;
  /** Set by "Use sample"; absent = the tenant's own register when it has one, else the sample. */
  source?: 'sample' | 'tenant';
}

let state: DeviceSettings = {};
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** The device study's settings, shared by its Settings and Result steps (one study open at a time). */
export function useDeviceSettings(): [DeviceSettings, (patch: Partial<DeviceSettings>) => void] {
  const s = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
  return [s, patch => { state = { ...state, ...patch }; emit(); }];
}

export const resetDeviceSettings = (): void => {
  state = {};
  emit();
};

export const setDeviceSource = (source: 'sample' | 'tenant'): void => {
  state = { ...state, source };
  emit();
};

/** The params of a run: only what the person chose, plus where the fleet comes from. */
export function deviceParams(s: DeviceSettings, tile: StudyTile): DeviceLifecycleParams {
  const source = sourceFor(tile, s.source);
  return {
    data: { source },
    ...(s.horizon === undefined ? {} : { horizon: s.horizon }),
    ...(s.options === undefined ? {} : { options: s.options }),
    ...(s.fill === undefined ? {} : { fill: s.fill }),
    ...(s.share === undefined ? {} : { maxRefreshShare: s.share }),
    ...(s.discountRate === undefined ? {} : { discountRate: s.discountRate }),
    ...(s.energyPrice === undefined ? {} : { energyPrice: s.energyPrice }),
    ...(s.loadedHourly === undefined ? {} : { loadedHourly: s.loadedHourly }),
    ...(s.cycles === undefined || Object.keys(s.cycles).length === 0 ? {} : { cycles: s.cycles }),
  };
}
