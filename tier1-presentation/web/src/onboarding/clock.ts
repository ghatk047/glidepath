import { useEffect, useState } from 'react';

/**
 * The brew timer (UAT-5): a count-down to tier 2's `estimatedReadyAt`, a count-up "running over" once it has passed,
 * and the time since `startedAt`. Wall-clock labels only: the times themselves are tier 2's.
 */

const SECOND_MS = 1000;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;

/** `m:ss`, or `h:mm:ss` from an hour on, of a non-negative number of milliseconds (whole seconds, rounded down). */
export function clockText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / SECOND_MS));
  const h = Math.floor(total / SECONDS_PER_HOUR);
  const m = Math.floor((total % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  const s = total % SECONDS_PER_MINUTE;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export interface BrewClock {
  /** `left` before the estimate, `over` after it, `none` without one. */
  readonly state: 'left' | 'over' | 'none';
  /** Time left (`left`) or past the estimate (`over`); null for `none`. */
  readonly main: string | null;
  /** Time since the brew started; null without a start. */
  readonly elapsed: string | null;
}

const at = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
};

export function brewClock(
  startedAt: string | null | undefined,
  estimatedReadyAt: string | null | undefined,
  nowMs: number,
): BrewClock {
  const start = at(startedAt);
  const ready = at(estimatedReadyAt);
  const elapsed = start === null ? null : clockText(nowMs - start);
  if (ready === null) return { state: 'none', main: null, elapsed };
  return ready >= nowMs
    ? { state: 'left', main: clockText(ready - nowMs), elapsed }
    : { state: 'over', main: clockText(nowMs - ready), elapsed };
}

/** The clock, ticking each second while `active` (tests pass a fake `now`). */
export function useTicking(active: boolean, now: () => number = Date.now): number {
  const [clock, setClock] = useState(now);
  useEffect(() => {
    if (!active) return;
    setClock(now());
    const id = setInterval(() => setClock(now()), SECOND_MS);
    return () => clearInterval(id);
  }, [active, now]);
  return clock;
}
