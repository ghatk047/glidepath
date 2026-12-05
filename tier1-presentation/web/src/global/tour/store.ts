import { createStore, useStore } from 'zustand';
import { readSeen, writeSeen } from './seen';
import { TOUR_CHAPTERS, stepIndex, stepsOf, type TourChapter, type TourTrack } from './steps';

export type TourCloseReason = 'done' | 'skip';

export interface TourState {
  open: boolean;
  /** Which steps run: the 24-step full tour or the eight-step "Start here" (UIX-04). */
  track: TourTrack;
  index: number;
  /** Mirrors `readSeen()`; drives the Tour button's dot. */
  seen: boolean;
  /** Always step 1. The tour never auto-starts: only a click (or a presenter call) opens it. */
  start(): void;
  /** "Start here": step 1 of the quick track. */
  startQuick(): void;
  /** Opens at a step id or a chapter name (`wizard`). Unknown ids are ignored. */
  startAt(target: string): void;
  /** Moves an open tour to a step id or chapter name. No-op when closed or unknown. */
  jumpTo(target: string): void;
  next(): void;
  back(): void;
  close(reason: TourCloseReason): void;
}

const last = (track: TourTrack) => stepsOf(track).length - 1;

/** A step id, or a chapter name resolved to its step id; -1 when unknown. */
export const resolveStep = (target: string): number =>
  stepIndex(target) >= 0
    ? stepIndex(target)
    : stepIndex(TOUR_CHAPTERS[target as TourChapter] ?? '');

/** The track and index of a step id or chapter: the full tour first, then the quick track. */
function locate(target: string): { track: TourTrack; index: number } | null {
  const full = resolveStep(target);
  if (full >= 0) return { track: 'full', index: full };
  const quick = stepIndex(target, 'quick');
  return quick >= 0 ? { track: 'quick', index: quick } : null;
}

export const tourStore = createStore<TourState>()((set, get) => ({
  open: false,
  track: 'full',
  index: 0,
  seen: readSeen(),
  start: () => set({ open: true, track: 'full', index: 0 }),
  startQuick: () => set({ open: true, track: 'quick', index: 0 }),
  startAt: (target) => {
    const at = locate(target);
    if (at) set({ open: true, ...at });
  },
  jumpTo: (target) => {
    const at = locate(target);
    if (at && get().open) set(at);
  },
  next: () => {
    const { open, index, track } = get();
    if (!open) return;
    if (index >= last(track)) get().close('done');
    else set({ index: index + 1 });
  },
  back: () => {
    const { open, index } = get();
    if (open && index > 0) set({ index: index - 1 });
  },
  close: () => {
    // done and skip both count as seen; the page is left exactly as the presenter had it
    writeSeen();
    set({ open: false, track: 'full', index: 0, seen: true });
  },
}));

export const useTour = <T,>(select: (s: TourState) => T): T => useStore(tourStore, select);
