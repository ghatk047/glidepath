import { useState, type CSSProperties } from 'react';
import { Link } from '@tanstack/react-router';
import { GlassPanel } from '@glidepath/ui/glass';
import { useMe } from '../data';
import type { SignInService } from '../onboarding/auth';
import { PublicFrame } from '../onboarding/Frame';
import { SignIn } from '../onboarding/SignIn';
import { LANDING } from './copy';
import { GlideVisual } from './GlideVisual';
import { landingCss } from './styles';

export interface LandingProps {
  signIn: SignInService;
}

/**
 * `/welcome` (ONB-05): the public landing. Hero (product name, one line, Start → /start, Sign in),
 * the animated glass visual and three feature tiles. A signed-in viewer gets "Open Glidepath" instead
 * of Sign in. Industry-neutral: no airline names, logos or colours.
 */
export default function Landing({ signIn }: LandingProps) {
  const me = useMe();
  const [signingIn, setSigningIn] = useState(false);
  const signedIn = me.isSuccess;
  return (
    <PublicFrame
      label={LANDING.label}
      className="gp-land"
      actions={
        signedIn ? (
          <Link to="/" className="gp-btn" data-variant="ghost">
            {LANDING.open}
          </Link>
        ) : undefined
      }
    >
      <style href="glidepath-landing" precedence="glidepath">
        {landingCss}
      </style>
      <section className="gp-land-hero" aria-labelledby="gp-land-title">
        <p className="gp-eyebrow-x">{LANDING.eyebrow}</p>
        <h1 id="gp-land-title" className="gp-land-title">
          {LANDING.title}
        </h1>
        <p className="gp-land-pitch">{LANDING.pitch}</p>
        {signingIn && !signedIn ? (
          <GlassPanel level={1} as="div" className="gp-land-signin">
            <SignIn
              service={signIn}
              hint={LANDING.signInHint}
              autoFocus
              onSignedIn={() => void me.refetch()}
            />
            <button
              type="button"
              className="gp-btn"
              data-variant="ghost"
              onClick={() => setSigningIn(false)}
            >
              {LANDING.close}
            </button>
          </GlassPanel>
        ) : (
          <div className="gp-land-ctas">
            <Link
              to="/start"
              className="gp-btn"
              data-variant="primary"
              data-size="l"
              data-landing-start=""
            >
              {LANDING.start}
              <svg className="gp-land-arrow" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            </Link>
            {signedIn ? null : (
              <button
                type="button"
                className="gp-btn"
                data-size="l"
                onClick={() => setSigningIn(true)}
              >
                {LANDING.signIn}
              </button>
            )}
          </div>
        )}
      </section>
      <div className="gp-land-visual">
        <GlideVisual />
      </div>
      <ul className="gp-land-tiles" aria-label="Features">
        {LANDING.features.map((f, i) => (
          <li key={f.id} style={{ '--i': i } as CSSProperties}>
            <GlassPanel
              level={1}
              as="article"
              className="gp-land-tile"
              data-feature={f.id}
              aria-labelledby={`gp-feat-${f.id}`}
            >
              <svg
                className="gp-land-icon"
                viewBox="0 0 24 24"
                aria-hidden="true"
                dangerouslySetInnerHTML={{ __html: f.icon }}
              />
              <h2 id={`gp-feat-${f.id}`}>{f.title}</h2>
              <p>{f.line}</p>
            </GlassPanel>
          </li>
        ))}
      </ul>
    </PublicFrame>
  );
}
