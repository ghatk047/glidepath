import { useEffect, useState, type CSSProperties } from 'react';
import { Link, Navigate } from '@tanstack/react-router';
import type { Tenant, TenantStatusResponse } from '@glidepath/api-contract';
import { GlassPanel } from '@glidepath/ui/glass';
import { useApiClient, useMe, useTenants } from '../data';
import { FeedbackLink } from '../feedback/FeedbackLink';
import type { SignInService } from '../onboarding/auth';
import { PublicFrame } from '../onboarding/Frame';
import { SignIn } from '../onboarding/SignIn';
import { brewClock, useTicking } from '../onboarding/clock';
import { LANDING } from './copy';
import { GlideVisual } from './GlideVisual';
import { landingCss } from './styles';

export interface LandingProps {
  signIn: SignInService;
}

const arrow = (
  <svg className="gp-land-arrow" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);

/** How often a brewing card asks tier 2 for its status (ms). A UI timing, not a business value. */
export const CARD_STATUS_POLL_MS = 15_000;

/** A brewing tenant's status (`GET /api/t/:tenant/status`), asked now and every `CARD_STATUS_POLL_MS` while it brews. */
function useBrewStatus(slug: string, brewing: boolean): TenantStatusResponse | null {
  const client = useApiClient();
  const [status, setStatus] = useState<TenantStatusResponse | null>(null);
  useEffect(() => {
    if (!brewing) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      client
        .tenantStatus({ params: { tenant: slug } })
        .then((s) => {
          if (!live) return;
          setStatus(s);
          if (s.status === 'brewing') timer = setTimeout(ask, CARD_STATUS_POLL_MS);
        })
        .catch(() => {
          if (live) timer = setTimeout(ask, CARD_STATUS_POLL_MS);
        });
    };
    ask();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [client, slug, brewing]);
  return status;
}

/** The live timer of a brewing card: time left by tier 2's estimate, or how far past it; the elapsed time otherwise. */
function BrewTimer({ status }: { status: TenantStatusResponse | null }) {
  const now = useTicking(status !== null && status.status === 'brewing');
  if (!status) return null;
  const t = brewClock(status.startedAt, status.estimatedReadyAt, now);
  const text =
    t.state === 'left'
      ? LANDING.brewLeft(t.main!)
      : t.state === 'over'
        ? LANDING.brewOver(t.main!)
        : t.elapsed
          ? LANDING.brewElapsed(t.elapsed)
          : null;
  return text ? (
    <span className="gp-land-co-timer" data-brew-timer={t.state}>
      {text}
    </span>
  ) : null;
}

/**
 * A company card of the signed-in landing: monogram, name, industry. While its model data is drafted (UAT-5) the
 * monogram turns in a "being built" ring, and a live timer counts down to tier 2's estimate (then up, running over);
 * the card still opens the tenant, whose route shows its brewing screen.
 */
function CompanyCard({ tenant, i }: { tenant: Tenant; i: number }) {
  const brewing = tenant.lifecycle === 'brewing';
  const status = useBrewStatus(tenant.slug, brewing);
  return (
    <li style={{ '--i': i } as CSSProperties}>
      <Link
        to="/$tenant"
        params={{ tenant: tenant.slug }}
        className="gp-land-co"
        data-company={tenant.slug}
        data-lifecycle={tenant.lifecycle ?? 'ready'}
      >
        <span className="gp-land-mono" data-monogram="" aria-hidden="true">
          {brewing ? (
            <svg className="gp-land-build" viewBox="0 0 48 48" aria-hidden="true">
              <circle className="gp-land-build-track" cx="24" cy="24" r="21" />
              <circle className="gp-land-build-arc" cx="24" cy="24" r="21" pathLength="100" />
            </svg>
          ) : null}
          {tenant.monogram ?? tenant.slug.toUpperCase()}
        </span>
        <span className="gp-land-co-text">
          <span className="gp-land-co-name">{tenant.name}</span>
          {brewing ? (
            <span className="gp-land-co-ind gp-land-co-brew">
              <span>{LANDING.beingBuilt}</span>
              <BrewTimer status={status} />
            </span>
          ) : tenant.industry ? (
            <span className="gp-land-co-ind">{tenant.industry}</span>
          ) : null}
        </span>
        {brewing ? (
          <span className="gp-chip-x" data-tone="accent" data-brewing="">
            <span className="gp-dot-x" aria-hidden="true" />
            {LANDING.brewing}
          </span>
        ) : null}
      </Link>
    </li>
  );
}

/** Signed in: the viewer's companies (tier 2's tenant list) and a card that starts the setup wizard. */
function Companies({ tenants }: { tenants: readonly Tenant[] }) {
  return (
    <section className="gp-land-companies" aria-labelledby="gp-land-cos">
      <h2 id="gp-land-cos" className="gp-eyebrow-x">
        {LANDING.companies}
      </h2>
      <ul className="gp-land-cos" data-companies="">
        {tenants.map((t, i) => (
          <CompanyCard key={t.slug} tenant={t} i={i} />
        ))}
        <li style={{ '--i': tenants.length } as CSSProperties}>
          <Link to="/start" className="gp-land-co" data-create="">
            <span className="gp-land-mono" data-plus="" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </span>
            <span className="gp-land-co-text">
              <span className="gp-land-co-name">{LANDING.create}</span>
              <span className="gp-land-co-ind">{LANDING.createLine}</span>
            </span>
          </Link>
        </li>
      </ul>
    </section>
  );
}

/**
 * `/` and `/welcome` (ONB-05): the landing. Hero (product name, one line, Start → /start, Sign in), the animated
 * glass visual and three feature tiles. A signed-in viewer gets, under the hero, their companies (tier 2's tenant
 * list, each opening `/:tenant`) and a "Create your own" card instead of the feature tiles; with exactly one ready
 * company the primary button opens it. Industry-neutral: no airline names, logos or colours.
 */
export default function Landing({ signIn }: LandingProps) {
  const me = useMe();
  const [signingIn, setSigningIn] = useState(false);
  const signedIn = me.isSuccess;
  // NXT-05: a signed-in viewer who has not given a name yet registers first (Continue comes back here).
  if (signedIn && me.data?.registered === false) return <Navigate to="/register" replace />;
  return signedIn ? (
    <SignedInLanding admin={me.data?.admin === true} />
  ) : (
    <PublicFrame label={LANDING.label} className="gp-land">
      <style href="glidepath-landing" precedence="glidepath">
        {landingCss}
      </style>
      <section className="gp-land-hero" aria-labelledby="gp-land-title">
        <p className="gp-eyebrow-x">{LANDING.eyebrow}</p>
        <h1 id="gp-land-title" className="gp-land-title">
          {LANDING.title}
        </h1>
        <p className="gp-land-pitch">{LANDING.pitch}</p>
        {signingIn ? (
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
              {arrow}
            </Link>
            <button
              type="button"
              className="gp-btn"
              data-size="l"
              onClick={() => setSigningIn(true)}
            >
              {LANDING.signIn}
            </button>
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

/** The landing of a signed-in viewer: a compact hero, the visual beside it, their companies under it. */
function SignedInLanding({ admin }: { admin: boolean }) {
  const tenants = useTenants();
  // The list may have grown since it was cached (a company created, imported or granted by an access rule).
  const { refetch } = tenants;
  useEffect(() => {
    void refetch();
  }, [refetch]);
  const rows = tenants.data?.tenants ?? [];
  const ready = rows.filter((t) => (t.lifecycle ?? 'ready') === 'ready');
  const only = ready.length === 1 ? ready[0]! : null;
  return (
    <PublicFrame
      label={LANDING.label}
      className="gp-land gp-land-in"
      actions={
        <>
          <FeedbackLink />
          {admin ? (
            <Link to="/admin/access" className="gp-btn" data-variant="ghost" data-admin-link="">
              {LANDING.admin}
            </Link>
          ) : null}
        </>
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
        <div className="gp-land-ctas">
          {only ? (
            <Link
              to="/$tenant"
              params={{ tenant: only.slug }}
              className="gp-btn"
              data-variant="primary"
              data-size="l"
              data-landing-open={only.slug}
            >
              {LANDING.openOne(only.name)}
              {arrow}
            </Link>
          ) : (
            <Link
              to="/start"
              className="gp-btn"
              data-variant="primary"
              data-size="l"
              data-landing-start=""
            >
              {LANDING.start}
              {arrow}
            </Link>
          )}
        </div>
      </section>
      <div className="gp-land-visual">
        <GlideVisual />
      </div>
      <Companies tenants={rows} />
    </PublicFrame>
  );
}
