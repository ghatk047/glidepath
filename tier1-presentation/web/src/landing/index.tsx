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
import { DeleteCompany } from './DeleteCompany';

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
 * A row of the signed-in landing's company list (UAT-03): monogram, name, industry, status and an open arrow. While its
 * model data is drafted (UAT-5) the monogram turns in a "being built" ring and a live timer counts down to tier 2's
 * estimate (then up, running over); the row still opens the tenant, whose route shows its brewing screen.
 */
function CompanyRow({ tenant, i, onDelete }: { tenant: Tenant; i: number; onDelete: (t: Tenant) => void }) {
  const brewing = tenant.lifecycle === 'brewing';
  const failed = tenant.lifecycle === 'failed';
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
        ) : failed ? (
          <span className="gp-chip-x" data-tone="warn" data-failed="">
            {LANDING.stopped}
          </span>
        ) : null}
        <span className="gp-land-co-go" aria-hidden="true">
          {arrow}
        </span>
      </Link>
      {tenant.deletable === true && (
        <button type="button" className="gp-land-del" data-delete={tenant.slug} aria-label={LANDING.delete(tenant.name)} title={LANDING.delete(tenant.name)} onClick={() => onDelete(tenant)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3" />
          </svg>
        </button>
      )}
    </li>
  );
}

/** Signed in: "Pick an existing company", a vertical list that scrolls inside itself when it is long. */
function Companies({ tenants }: { tenants: readonly Tenant[] }) {
  const [deleting, setDeleting] = useState<Tenant | null>(null);
  return (
    <section className="gp-land-companies" aria-labelledby="gp-land-cos">
      <div className="gp-land-companies-head">
        <h2 id="gp-land-cos" className="gp-land-h2">
          {LANDING.companies}
        </h2>
        {tenants.length ? <span className="gp-chip-x">{LANDING.companiesCount(tenants.length)}</span> : null}
      </div>
      {tenants.length ? (
        <ul className="gp-land-cos" data-companies="">
          {tenants.map((t, i) => (
            <CompanyRow key={t.slug} tenant={t} i={i} onDelete={setDeleting} />
          ))}
        </ul>
      ) : (
        <p className="gp-note-x gp-land-empty" data-companies="">
          {LANDING.noCompanies}
        </p>
      )}
      {deleting !== null && <DeleteCompany tenant={deleting} onClose={() => setDeleting(null)} />}
    </section>
  );
}

/** The separate, prominent "Build your own" option: opens the wizard (UAT-03). */
function BuildOwn() {
  return (
    <Link to="/start" className="gp-land-own" data-create="">
      <span className="gp-land-mono" data-plus="" aria-hidden="true">
        <svg viewBox="0 0 24 24">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </span>
      <span className="gp-land-co-text">
        <span className="gp-land-own-t">{LANDING.buildOwn}</span>
        <span className="gp-land-co-ind gp-land-own-l">{LANDING.buildOwnLine}</span>
      </span>
      <span className="gp-land-co-go" aria-hidden="true">
        {arrow}
      </span>
    </Link>
  );
}

/** "Read the tutorial first": the big, bold link to the hands-on tutorial PDF the web tier serves, in a new tab. */
function TutorialLink() {
  return (
    <a
      className="gp-land-tutorial"
      href={LANDING.tutorialHref}
      target="_blank"
      rel="noopener"
      title={LANDING.tutorialNote}
      data-tutorial=""
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M6 3h9l4 4v14H6z" />
        <path d="M14 3v5h5M9 13h7M9 17h5" />
      </svg>
      {LANDING.tutorial}
    </a>
  );
}

/**
 * `/` and `/welcome` (ONB-05): the landing. Hero (product name, one line, Start → /start, Sign in), the animated
 * glass visual and three feature tiles. A signed-in viewer gets their companies as a list (tier 2's tenant list, each
 * opening `/:tenant`) beside a separate "Build your own" option; with exactly one ready company the primary button
 * opens it. Both show "Read the tutorial first" (the tutorial PDF) under the pitch, and the title carries the beta badge. Industry-neutral: no airline names, logos or colours.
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
        <div className="gp-land-brand">
          <h1 id="gp-land-title" className="gp-land-title">
            {LANDING.title}
          </h1>
          <span className="gp-land-beta" data-beta="" role="img" aria-label={LANDING.betaLabel}>
            <span>{LANDING.beta}</span>
            <small>{LANDING.version}</small>
          </span>
        </div>
        <p className="gp-land-pitch">{LANDING.pitch}</p>
        <TutorialLink />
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
            <button
              type="button"
              className="gp-btn"
              data-variant="primary"
              data-size="l"
              data-landing-signin=""
              onClick={() => setSigningIn(true)}
            >
              {LANDING.signIn}
              {arrow}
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

/**
 * The landing of a signed-in viewer (UAT-03, a SaaS home): the hero with a prominent "Build your own" option and the
 * tutorial link on the left, "Pick an existing company" as a vertical list on the right.
 */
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
          {admin ? (
            <Link to="/admin/usage" className="gp-btn" data-variant="ghost" data-admin-link="usage">
              {LANDING.adminUsage}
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
        <div className="gp-land-brand">
          <h1 id="gp-land-title" className="gp-land-title">
            {LANDING.title}
          </h1>
          <span className="gp-land-beta" data-beta="" role="img" aria-label={LANDING.betaLabel}>
            <span>{LANDING.beta}</span>
            <small>{LANDING.version}</small>
          </span>
        </div>
        <p className="gp-land-pitch">{LANDING.pitch}</p>
        <TutorialLink />
        <p className="gp-land-pitch" data-choose="">
          {LANDING.choose}
        </p>
        {only ? (
          <div className="gp-land-ctas">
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
          </div>
        ) : null}
        <BuildOwn />
      </section>
      <Companies tenants={rows} />
    </PublicFrame>
  );
}
