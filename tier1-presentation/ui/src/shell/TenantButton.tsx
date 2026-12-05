import type { MouseEventHandler } from 'react';
import { ShellStyles } from './ShellStyles';

export type TenantStatus = 'ready' | 'switching' | 'unavailable';

/** Another of the viewer's tenants is being set up (`brewing`) or its setup `failed` (ONB-07). */
export type TenantBadge = 'brewing' | 'failed';

export interface TenantButtonProps {
  /** IATA code of the tenant, shown as a neutral monogram. Never a logo (rule 9). */
  code: string;
  /** Tenant status pushed by tier 2: 'switching' dims the button, 'unavailable' adds a warn dot. */
  status?: TenantStatus;
  /** Airline name for the accessible name only. */
  name?: string;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  /** Badge dot for another tenant's setup: brewing pulses in the accent, failed is the warn dot. */
  badge?: TenantBadge;
  /** Words for the badge in the accessible name, e.g. "1 tenant brewing". Default: the badge id. */
  badgeLabel?: string;
}

const MONOGRAM_MAX = 3;

/** Tenant button (#6): the IATA code in a neutral monogram. It opens Airlines. */
export function TenantButton({
  code,
  status = 'ready',
  name,
  onClick,
  badge,
  badgeLabel,
}: TenantButtonProps) {
  const mono = code.trim().toUpperCase().slice(0, MONOGRAM_MAX);
  const state = status === 'ready' ? '' : `, ${status}`;
  const extra = badge ? `, ${badgeLabel ?? badge}` : '';
  return (
    <ShellStyles>
      <button
        type="button"
        className="gp-tenant-btn"
        data-status={status}
        data-badge={badge}
        aria-busy={status === 'switching' || undefined}
        aria-label={`${name ?? mono}${state}${extra}, switch airline`}
        title={`${name ?? mono} · switch airline`}
        onClick={onClick}
      >
        <span className="gp-tenant-code" data-monogram="">
          {mono}
        </span>
        {badge ? <span className="gp-tenant-badge" data-badge={badge} aria-hidden="true" /> : null}
      </button>
    </ShellStyles>
  );
}
