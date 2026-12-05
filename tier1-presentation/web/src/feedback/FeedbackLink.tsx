import { useRouterState } from '@tanstack/react-router';
import { useMe } from '../data';
import { feedbackHref, type FeedbackTenant } from './url';

export const FEEDBACK = {
  label: 'Feedback',
  title: 'Send feedback (opens a form in a new tab)',
} as const;

const ICON = '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>';

export interface FeedbackLinkProps {
  /** The tenant the viewer is in; null (or absent) outside any tenant. */
  tenant?: FeedbackTenant | null;
  /** `icon`: a 36 px icon button (the shell's top bar); `text`: a ghost button with the word (public pages). */
  variant?: 'icon' | 'text';
}

/** The current page's full URL; follows navigation (the router's location). */
function usePageUrl(): string {
  const href = useRouterState({ select: (s) => s.location.href });
  return typeof window === 'undefined' ? href : new URL(href, window.location.origin).toString();
}

/**
 * The Feedback button (NXT-05): opens the feedback form in a new tab, prefilled with the viewer's name, address,
 * tenant and page. Shown only when tier 2 names a form (`feedbackUrl` on `GET /api/me`).
 */
export function FeedbackLink({ tenant = null, variant = 'text' }: FeedbackLinkProps) {
  const me = useMe();
  const page = usePageUrl();
  const href = feedbackHref(me.data, tenant, page);
  if (!href) return null;
  return variant === 'icon' ? (
    <a
      className="gp-iconbtn"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={FEEDBACK.title}
      aria-label={FEEDBACK.title}
      data-feedback=""
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
        dangerouslySetInnerHTML={{ __html: ICON }}
      />
    </a>
  ) : (
    <a
      className="gp-btn"
      data-variant="ghost"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={FEEDBACK.title}
      data-feedback=""
    >
      {FEEDBACK.label}
    </a>
  );
}
