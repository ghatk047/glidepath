import type { ReactNode } from 'react';
import { HudStyles } from './HudStyles';

/** One person on the company, as the shell hands it over (names and places come from tier 2). */
export interface PresencePerson {
  id: string;
  name: string;
  /** Where they are, e.g. "Levers · Custom (from B)"; shown on hover. */
  where?: ReactNode;
  /** Editing now: the monogram carries a mark (and the word on hover), not colour alone. */
  editing?: boolean;
}

export interface PresenceAvatarsProps {
  people: readonly PresencePerson[];
  /** Avatars shown before "+N" (default 4); all are listed on hover. */
  max?: number;
  className?: string;
}

const DEFAULT_MAX = 4;

/** Up to two initials of a display name ("Joe Lee" → "JL", "Joe" → "J"). Text only. */
export const initialsOf = (name: string): string => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0]!, words[words.length - 1]!] : words;
  return letters.map((w) => Array.from(w)[0]!.toUpperCase()).join('');
};

/**
 * Monogram avatars of the people on the company now (MUS-01), tokens only: initials in a glass
 * circle, never a photo or a colour of their own. Hover or keyboard focus lists name and place.
 */
export function PresenceAvatars({ people, max = DEFAULT_MAX, className }: PresenceAvatarsProps) {
  if (people.length === 0) return null;
  const shown = people.slice(0, max);
  const more = people.length - shown.length;
  return (
    <>
      <HudStyles />
      <div
        className={['gp-presence', className].filter(Boolean).join(' ')}
        tabIndex={0}
        role="group"
        aria-label={`${people.length} ${people.length === 1 ? 'person' : 'people'} here`}
      >
        <span className="gp-presence-stack" aria-hidden="true">
          {shown.map((p) => (
            <span
              key={p.id}
              className="gp-avatar"
              data-editing={p.editing ? 'true' : undefined}
              data-testid="presence-avatar"
            >
              {initialsOf(p.name)}
            </span>
          ))}
          {more > 0 ? <span className="gp-avatar gp-avatar-more">{`+${String(more)}`}</span> : null}
        </span>
        <ul className="gp-presence-pop" aria-label="People here">
          {people.map((p) => (
            <li key={p.id}>
              <span className="gp-presence-name">{p.name}</span>
              {p.editing ? <span className="gp-presence-edit">editing</span> : null}
              {p.where ? <span className="gp-presence-where">{p.where}</span> : null}
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

export interface NoticeBannerProps {
  children?: ReactNode;
  className?: string;
}

/** A one-line, non-blocking notice under the top bar, e.g. "Joe is editing the baseline" (MUS-01). */
export function NoticeBanner({ children, className }: NoticeBannerProps) {
  return (
    <>
      <HudStyles />
      <div className={['gp-notice', className].filter(Boolean).join(' ')} role="status">
        <span className="gp-notice-dot" aria-hidden="true" />
        <span>{children}</span>
      </div>
    </>
  );
}
