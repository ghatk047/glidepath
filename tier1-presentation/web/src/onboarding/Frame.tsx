import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { Aurora, GlassProvider, type GlassProviderProps } from '@glidepath/ui/glass';
import { COPY } from './copy';
import { publicCss } from './styles';

/** The Glidepath mark: a path gliding down onto a target line. Decorative; the word names it. */
export function BrandMark() {
  return (
    <svg className="gp-brand-mark" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 6c5 0 7 3 9 7s4 5 9 5" />
      <path d="M3 18h18" className="gp-brand-line" />
      <circle cx="21" cy="18" r="1.6" />
    </svg>
  );
}

export interface PublicFrameProps {
  /** Accessible name of the page's main landmark. */
  label: string;
  /** Right side of the top bar. */
  actions?: ReactNode;
  /** Extra class on the main element (screen layout). */
  className?: string;
  glass?: Pick<GlassProviderProps, 'frameSampling' | 'forceLow'>;
  children: ReactNode;
}

/**
 * The frame of the pages outside a tenant (landing, onboarding, brewing, invite): the sky, the brand and
 * one full-viewport main area. No page scroll: the screen lays itself out inside the viewport.
 */
export function PublicFrame({ label, actions, className, glass, children }: PublicFrameProps) {
  return (
    <GlassProvider {...glass}>
      <style href="glidepath-public" precedence="glidepath">
        {publicCss}
      </style>
      <Aurora />
      <div className="gp-pub">
        <header className="gp-pub-top">
          <Link to="/welcome" className="gp-brand" aria-label={COPY.home}>
            <BrandMark />
            <span className="gp-brand-word">Glidepath</span>
          </Link>
          {actions ? <div className="gp-pub-actions">{actions}</div> : null}
        </header>
        <main className={`gp-pub-main ${className ?? ''}`.trim()} aria-label={label}>
          {children}
        </main>
      </div>
    </GlassProvider>
  );
}
