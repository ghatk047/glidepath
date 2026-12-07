import { useSyncExternalStore } from 'react';
import type { NetworkDesignParams, NetworkTier, StudyTile } from '@glidepath/api-contract';
import { sourceFor } from '../state';

/** What the person chose on the network study's Settings step. Fields stay absent until changed: tier 2 fills the defaults. */
export interface NetworkSettings {
  /** Redundancy per site kind (the kind's id). */
  tiers?: Record<string, NetworkTier>;
  maxCarriers?: number;
  latencyScale?: 0.75 | 1 | 1.5;
  carrierCap?: number;
  mbpsPerUser?: Record<string, number>;
  /** Set by "Use sample"; absent = the tenant's own sites when it has them, else the sample. */
  source?: 'sample' | 'tenant';
}

let state: NetworkSettings = {};
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** The network study's settings, shared by its Settings and Result steps (one study open at a time). */
export function useNetworkSettings(): [NetworkSettings, (patch: Partial<NetworkSettings>) => void] {
  const s = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
  return [s, (patch) => { state = { ...state, ...patch }; emit(); }];
}

export const resetNetworkSettings = (): void => {
  state = {};
  emit();
};

export const setNetworkSource = (source: 'sample' | 'tenant'): void => {
  state = { ...state, source };
  emit();
};

/** The params of a run: only what the person chose, plus where the sites come from. */
export function networkParams(s: NetworkSettings, tile: StudyTile): NetworkDesignParams {
  const source = sourceFor(tile, s.source);
  const some = (r: Record<string, unknown> | undefined): boolean => r !== undefined && Object.keys(r).length > 0;
  return {
    data: { source },
    ...(some(s.tiers) ? { tiers: s.tiers } : {}),
    ...(s.maxCarriers === undefined ? {} : { maxCarriers: s.maxCarriers }),
    ...(s.latencyScale === undefined ? {} : { latencyScale: s.latencyScale }),
    ...(s.carrierCap === undefined ? {} : { carrierCap: s.carrierCap }),
    ...(some(s.mbpsPerUser) ? { mbpsPerUser: s.mbpsPerUser } : {}),
  };
}
