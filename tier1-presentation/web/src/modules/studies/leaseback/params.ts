import { useSyncExternalStore } from 'react';
import type { LeasebackEnd, LeasebackParams, StudyTile } from '@glidepath/api-contract';

/** What the person chose on the leaseback study's Settings step. Fields stay absent until changed: tier 2 fills the defaults. */
export interface LeasebackSettings {
  /** `max`, or an amount of cash in $M. */
  target?: 'max' | number;
  terms?: (24 | 36 | 48)[];
  ends?: LeasebackEnd[];
  carve?: boolean;
  cap?: number;
  leaseDebt?: boolean;
  leaseEbitda?: boolean;
  haircut?: number;
  discount?: number;
  bookLoss?: number;
  ebitda?: number;
  netDebt?: number;
  taxRate?: number;
  /** Set by "Use sample"; absent = the tenant's own register when it has one, else the sample. */
  source?: 'sample' | 'tenant';
}

let state: LeasebackSettings = {};
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** The leaseback study's settings, shared by its Data, Settings and Result steps (one study open at a time). */
export function useLeasebackSettings(): [LeasebackSettings, (patch: Partial<LeasebackSettings>) => void] {
  const s = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
  return [s, (patch) => { state = { ...state, ...patch }; emit(); }];
}

export const resetLeasebackSettings = (): void => {
  state = {};
  emit();
};

export const setLeasebackSource = (source: 'sample' | 'tenant'): void => {
  state = { ...state, source };
  emit();
};

/** The params of a run: only what the person chose, plus where the assets come from. */
export function leasebackParams(s: LeasebackSettings, tile: StudyTile): LeasebackParams {
  const source = s.source ?? (tile.ready ? 'tenant' : 'sample');
  const covenant = {
    ...(s.cap === undefined ? {} : { cap: s.cap }),
    ...(s.leaseDebt === undefined ? {} : { leaseIsDebt: s.leaseDebt }),
    ...(s.leaseEbitda === undefined ? {} : { leaseInEbitda: s.leaseEbitda }),
    ...(s.ebitda === undefined ? {} : { ebitda: s.ebitda }),
    ...(s.netDebt === undefined ? {} : { netDebt: s.netDebt }),
  };
  return {
    data: { source },
    ...(s.target === undefined ? {} : { cashTarget: s.target }),
    ...(s.terms === undefined ? {} : { terms: s.terms }),
    ...(s.ends === undefined ? {} : { ends: s.ends }),
    ...(s.carve === undefined ? {} : { carveOut: { enabled: s.carve } }),
    ...(Object.keys(covenant).length === 0 ? {} : { covenant }),
    ...(s.haircut === undefined ? {} : { haircut: s.haircut }),
    ...(s.discount === undefined ? {} : { discountRate: s.discount }),
    ...(s.bookLoss === undefined ? {} : { maxBookLoss: s.bookLoss }),
    ...(s.taxRate === undefined ? {} : { taxRate: s.taxRate }),
  };
}
