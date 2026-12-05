import type { CSSProperties } from 'react';
import type { Violation } from '@glidepath/api-contract';

/** Tier 2's messages for one control, right under it. Errors are alerts; warnings are notes. */
export function ViolationNote({ list }: { list: readonly Violation[] | undefined }) {
  if (!list || list.length === 0) return null;
  return (
    <ul className="gp-bd-viol">
      {list.map((v, i) => (
        <li key={`${v.rule}-${i}`} data-severity={v.severity} data-rule={v.rule}>
          <span role={v.severity === 'error' ? 'alert' : undefined}>{v.message}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A magnitude bar: CSS draws `max(v, -v) / max` of the track from tier 2's raw value, so tier 1 does no
 * arithmetic; a negative value takes the warning tone.
 */
export function Bar({ value, max }: { value: number | null | undefined; max: number }) {
  const v = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return (
    <span className="gp-bd-bar" aria-hidden="true" data-neg={v < 0 || undefined}>
      <i style={{ '--value': v, '--max': max } as CSSProperties} />
    </span>
  );
}
