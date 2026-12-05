import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from '@tanstack/react-router';
import {
  ALL_TENANTS,
  AccessRole,
  ApiError,
  type DomainAccessRule,
  type Tenant,
} from '@glidepath/api-contract';
import { GlassPanel } from '@glidepath/ui/glass';
import { useApiClient, useTenants } from '../data';
import { FeedbackLink } from '../feedback/FeedbackLink';
import { PublicFrame } from '../onboarding/Frame';
import { ACCESS, PEOPLE } from './copy';
import People from './People';
import { accessCss } from './styles';

type Load =
  | { kind: 'loading' }
  | { kind: 'ok'; rules: DomainAccessRule[] }
  | { kind: 'refused'; detail: string };

const refusal = (e: unknown): string =>
  e instanceof ApiError
    ? e.status === 403
      ? ACCESS.forbidden
      : e.status === 401
        ? ACCESS.signedOut
        : e.problem.detail
    : ACCESS.unreachable;

/** What a rule's tenant reads as: All companies, the company's name when the admin sees it, else its slug. */
const companyOf = (tenant: string, tenants: readonly Tenant[]): string =>
  tenant === ALL_TENANTS ? ACCESS.all : (tenants.find((t) => t.slug === tenant)?.name ?? tenant);

/**
 * `/admin/access` (platform administrators, PLATFORM_ADMIN_EMAILS): the e-mail domain → company rules tier 2 applies
 * when someone signs in through Cloudflare Access. Lists them, adds one (domain, a company of the admin's or All
 * companies, role) and removes one. Tier 2 validates and answers 403 to anyone else; this page only shows its answers.
 * NXT-05: a People tab lists everyone with an account (name, address, registered, last seen, companies).
 */
export default function Access() {
  const client = useApiClient();
  const tenants = useTenants();
  const rows = tenants.data?.tenants ?? [];
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [domain, setDomain] = useState('');
  const [tenant, setTenant] = useState<string>(ALL_TENANTS);
  const [role, setRole] = useState<DomainAccessRule['role']>('editor');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'rules' | 'people'>('rules');

  const refresh = useCallback(() => {
    client.adminDomainAccessList().then(
      (r) => setLoad({ kind: 'ok', rules: r.rules }),
      (e: unknown) => setLoad({ kind: 'refused', detail: refusal(e) }),
    );
  }, [client]);
  useEffect(refresh, [refresh]);

  const add = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    client.adminDomainAccessPut({ body: { domain, tenant, role } }).then(
      (r) => {
        setLoad({ kind: 'ok', rules: r.rules });
        setDomain('');
        setBusy(false);
      },
      (err: unknown) => {
        setError(refusal(err));
        setBusy(false);
      },
    );
  };

  const remove = (rule: DomainAccessRule) => {
    setError(null);
    client.adminDomainAccessDelete({ query: { domain: rule.domain, tenant: rule.tenant } }).then(
      (r) => setLoad({ kind: 'ok', rules: r.rules }),
      (err: unknown) => setError(refusal(err)),
    );
  };

  return (
    <PublicFrame
      label={ACCESS.label}
      className="gp-acc"
      actions={
        <>
          <FeedbackLink />
          <Link to="/" className="gp-btn" data-variant="ghost">
            {ACCESS.back}
          </Link>
        </>
      }
    >
      <style href="glidepath-admin-access" precedence="glidepath">
        {accessCss}
      </style>
      <header className="gp-acc-head">
        <div className="gp-acc-head-row">
          <h1>{tab === 'rules' ? ACCESS.title : PEOPLE.title(null)}</h1>
          <div className="gp-acc-tabs" role="tablist" aria-label={ACCESS.tabs}>
            {(['rules', 'people'] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                className="gp-acc-tab"
                aria-selected={tab === t}
                data-tab={t}
                onClick={() => setTab(t)}
              >
                {t === 'rules' ? ACCESS.rulesTab : ACCESS.peopleTab}
              </button>
            ))}
          </div>
        </div>
        <p className="gp-note-x">{tab === 'rules' ? ACCESS.hint : PEOPLE.hint}</p>
      </header>
      {tab === 'people' ? (
        <People />
      ) : load.kind === 'refused' ? (
        <GlassPanel level={1} as="section" data-access="refused">
          <p className="gp-alert-x" role="alert">
            {load.detail}
          </p>
        </GlassPanel>
      ) : (
        <>
          <GlassPanel level={1} as="section" className="gp-acc-form" aria-label={ACCESS.add}>
            <form onSubmit={add} data-access-form="">
              <div className="gp-field">
                <label htmlFor="gp-acc-domain">{ACCESS.domain}</label>
                <input
                  id="gp-acc-domain"
                  className="gp-input"
                  value={domain}
                  onChange={(e) => setDomain(e.target.value)}
                  placeholder={ACCESS.domainPlaceholder}
                  autoComplete="off"
                  spellCheck={false}
                  required
                />
              </div>
              <div className="gp-field">
                <label htmlFor="gp-acc-tenant">{ACCESS.company}</label>
                <select
                  id="gp-acc-tenant"
                  className="gp-input"
                  value={tenant}
                  onChange={(e) => setTenant(e.target.value)}
                >
                  <option value={ALL_TENANTS}>{ACCESS.all}</option>
                  {rows.map((t) => (
                    <option key={t.slug} value={t.slug}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="gp-field">
                <label htmlFor="gp-acc-role">{ACCESS.role}</label>
                <select
                  id="gp-acc-role"
                  className="gp-input"
                  value={role}
                  onChange={(e) => setRole(AccessRole.parse(e.target.value))}
                >
                  {AccessRole.options.map((r) => (
                    <option key={r} value={r}>
                      {ACCESS.roles[r]}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                className="gp-btn"
                data-variant="primary"
                disabled={busy || domain.trim() === ''}
                aria-busy={busy || undefined}
              >
                {ACCESS.add}
              </button>
              {error ? (
                <p className="gp-alert-x" role="alert">
                  {error}
                </p>
              ) : null}
            </form>
          </GlassPanel>
          <GlassPanel
            level={1}
            as="section"
            className="gp-acc-list"
            header={{ label: ACCESS.rules }}
            expandable={false}
            loading={load.kind === 'loading'}
          >
            {load.kind === 'ok' && load.rules.length === 0 ? (
              <p className="gp-note-x">{ACCESS.empty}</p>
            ) : (
              <ul className="gp-acc-rules" data-access-rules="">
                {(load.kind === 'ok' ? load.rules : []).map((r) => {
                  const company = companyOf(r.tenant, rows);
                  return (
                    <li key={`${r.domain} ${r.tenant}`} className="gp-acc-rule" data-rule={`${r.domain} ${r.tenant}`}>
                      <span className="gp-acc-domain">{r.domain}</span>
                      <span className="gp-acc-company">{company}</span>
                      <span className="gp-acc-role">{ACCESS.roles[r.role]}</span>
                      <button
                        type="button"
                        className="gp-btn"
                        data-variant="ghost"
                        aria-label={ACCESS.removeLabel(r.domain, company)}
                        onClick={() => remove(r)}
                      >
                        {ACCESS.remove}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </GlassPanel>
        </>
      )}
    </PublicFrame>
  );
}
