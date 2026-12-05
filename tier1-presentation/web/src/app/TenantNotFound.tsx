import { Link } from '@tanstack/react-router';
import type { Tenant } from '@glidepath/api-contract';
import type { TenantState } from './tenant-home';

/**
 * A tenant that does not exist or that the viewer is not a member of (tier 2 answers 404 for both): a plain screen
 * with the viewer's own tenants and the setup wizard, instead of an empty shell that keeps reconnecting.
 */
export default function TenantNotFound({ tenants }: { tenants: readonly Tenant[] }) {
  return (
    <main className="gp-notfound" data-tenant-not-found="">
      <h1 className="gp-notfound-title">No such company</h1>
      <p className="gp-home-note gp-notfound-note" role="alert">
        It does not exist, or you are not a member of it.
      </p>
      {tenants.length > 0 ? (
        <ul className="gp-notfound-list" aria-label="Your companies">
          {tenants.map((t) => (
            <li key={t.slug}>
              <Link to="/$tenant" params={{ tenant: t.slug }} className="gp-notfound-tenant">
                {t.name}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="gp-home-cta">
        <Link to="/start" className="gp-home-start" data-home-start="">
          Set up a company
        </Link>
      </p>
    </main>
  );
}

/** The screen of `/:tenant` when it does not redirect: not found, or tier 2 unreachable. */
export function TenantHome({ state, unreachable }: { state: TenantState; unreachable: string }) {
  if (state.kind === 'not-found') return <TenantNotFound tenants={state.tenants} />;
  return (
    <p role="alert" className="gp-home-note">
      {unreachable}
    </p>
  );
}
