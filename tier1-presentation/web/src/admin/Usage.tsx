import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { ApiError, type AdminTelemetry, type TelemetryPath } from '@glidepath/api-contract';
import { GlassPanel } from '@glidepath/ui/glass';
import { useApiClient } from '../data';
import { FeedbackLink } from '../feedback/FeedbackLink';
import { PublicFrame } from '../onboarding/Frame';
import { USAGE, USAGE_DAYS, USAGE_REFRESH_MS, duration } from './copy';
import { accessCss } from './styles';
import { when } from './People';

type Load = { kind: 'loading' } | { kind: 'ok'; data: AdminTelemetry } | { kind: 'refused'; detail: string };
type Tab = 'users' | 'pages' | 'paths';

const refusal = (e: unknown): string =>
  e instanceof ApiError
    ? e.status === 403
      ? USAGE.forbidden
      : e.status === 401
        ? USAGE.signedOut
        : e.problem.detail
    : USAGE.unreachable;

const who = (name: string, email: string): string => (name.trim() === '' || name === email ? email : name);

function Path({ path }: { path: TelemetryPath }) {
  return (
    <li className="gp-use-path" data-session={path.sessionId}>
      <div className="gp-use-path-head">
        <b>{who(path.name, path.email)}</b>
        <span>{when(path.startedAt)} UTC</span>
        <span>{duration(path.steps.reduce((n, s) => n + s.seconds, 0))}</span>
      </div>
      <ol className="gp-use-steps">
        {path.steps.map((s, i) => (
          <li key={`${s.at}-${i}`} data-step={s.route}>
            <code>{s.route}</code>
            {s.tenant ? <span>{s.tenant}</span> : null}
            <span>{duration(s.seconds)}</span>
          </li>
        ))}
      </ol>
    </li>
  );
}

/**
 * `/admin/usage` (platform administrators, PLATFORM_ADMIN_EMAILS): the UAT usage telemetry of tier 2
 * (`GET /api/admin/telemetry`). Who is on which page now, then per person, per page, and the click path of the latest
 * sessions. Asks again every {@link USAGE_REFRESH_MS} while open. Tier 2 answers 403 to anyone else. The page's own
 * visits are not recorded (the tracker ignores this route).
 */
export default function Usage() {
  const client = useApiClient();
  const [days, setDays] = useState<number>(14);
  const [tab, setTab] = useState<Tab>('users');
  const [load, setLoad] = useState<Load>({ kind: 'loading' });

  // Only the latest request may set the state: a slow answer for an earlier period never overwrites a newer one.
  const latest = useRef(0);
  const refresh = useCallback(() => {
    const mine = ++latest.current;
    client.adminTelemetry({ query: { days } }).then(
      (data) => mine === latest.current && setLoad({ kind: 'ok', data }),
      (e: unknown) =>
        mine === latest.current &&
        setLoad((prev) => (prev.kind === 'ok' && !(e instanceof ApiError) ? prev : { kind: 'refused', detail: refusal(e) })),
    );
  }, [client, days]);

  useEffect(() => {
    refresh();
    const timer = globalThis.setInterval(() => {
      if (globalThis.document?.visibilityState !== 'hidden') refresh();
    }, USAGE_REFRESH_MS);
    return () => {
      latest.current++;
      globalThis.clearInterval(timer);
    };
  }, [refresh]);

  const data = load.kind === 'ok' ? load.data : null;
  return (
    <PublicFrame
      label={USAGE.label}
      className="gp-acc"
      actions={
        <>
          <FeedbackLink />
          <Link to="/" className="gp-btn" data-variant="ghost">
            {USAGE.back}
          </Link>
        </>
      }
    >
      <style href="glidepath-admin-access" precedence="glidepath">
        {accessCss}
      </style>
      <header className="gp-acc-head">
        <div className="gp-acc-head-row">
          <h1>{USAGE.title}</h1>
          <div className="gp-acc-tabs" role="tablist" aria-label={USAGE.tabs}>
            {(['users', 'pages', 'paths'] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                className="gp-acc-tab"
                aria-selected={tab === t}
                data-tab={t}
                onClick={() => setTab(t)}
              >
                {t === 'users' ? USAGE.usersTab : t === 'pages' ? USAGE.pagesTab : USAGE.pathsTab}
              </button>
            ))}
          </div>
          <label className="gp-use-days">
            {USAGE.window}
            <select className="gp-input" value={days} onChange={(e) => setDays(Number(e.target.value))} data-days="">
              {USAGE_DAYS.map((d) => (
                <option key={d} value={d}>
                  {USAGE.windowChoice(d)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="gp-note-x">
          {USAGE.hint} {USAGE.refreshing}
        </p>
      </header>
      {load.kind === 'refused' ? (
        <GlassPanel level={1} as="section" data-usage="refused">
          <p className="gp-alert-x" role="alert">
            {load.detail}
          </p>
        </GlassPanel>
      ) : (
        <>
          <GlassPanel
            level={1}
            as="section"
            header={{ label: USAGE.nowTitle(data ? data.now.length : null) }}
            expandable={false}
            loading={load.kind === 'loading'}
            data-usage-now=""
          >
            {data && data.now.length === 0 ? (
              <p className="gp-note-x">{USAGE.nowNobody}</p>
            ) : (
              <ul className="gp-use-now">
                {(data?.now ?? []).map((n) => (
                  <li key={n.email} data-now={n.email}>
                    <b>{who(n.name, n.email)}</b>
                    <code>{n.route}</code>
                    {n.tenant ? <span>{n.tenant}</span> : null}
                    <span>
                      {USAGE.nowSince} {when(n.since).slice(11)} UTC
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </GlassPanel>
          <GlassPanel level={1} as="section" className="gp-use-main" expandable={false} loading={load.kind === 'loading'}>
            {data && data.users.length === 0 && data.pages.length === 0 ? (
              <p className="gp-note-x">{USAGE.empty}</p>
            ) : tab === 'users' ? (
              <table className="gp-use-table" data-usage-users="">
                <thead>
                  <tr>
                    <th scope="col">{USAGE.name}</th>
                    <th scope="col">{USAGE.email}</th>
                    <th scope="col">{USAGE.lastSeen}</th>
                    <th scope="col" className="gp-acc-num">{USAGE.sessions}</th>
                    <th scope="col" className="gp-acc-num">{USAGE.views}</th>
                    <th scope="col" className="gp-acc-num">{USAGE.total}</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.users ?? []).map((u) => (
                    <tr key={u.email} data-user={u.email}>
                      <td className="gp-acc-name">{who(u.name, u.email)}</td>
                      <td>{u.email}</td>
                      <td>{when(u.lastSeenAt)}</td>
                      <td className="gp-acc-num">{u.sessions}</td>
                      <td className="gp-acc-num">{u.views}</td>
                      <td className="gp-acc-num" data-seconds={u.totalSeconds}>{duration(u.totalSeconds)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : tab === 'pages' ? (
              <table className="gp-use-table" data-usage-pages="">
                <thead>
                  <tr>
                    <th scope="col">{USAGE.page}</th>
                    <th scope="col" className="gp-acc-num">{USAGE.views}</th>
                    <th scope="col" className="gp-acc-num">{USAGE.users}</th>
                    <th scope="col" className="gp-acc-num">{USAGE.total}</th>
                    <th scope="col" className="gp-acc-num">{USAGE.average}</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.pages ?? []).map((p) => (
                    <tr key={p.route} data-page={p.route}>
                      <td className="gp-acc-name">{p.route}</td>
                      <td className="gp-acc-num">{p.views}</td>
                      <td className="gp-acc-num">{p.users}</td>
                      <td className="gp-acc-num" data-seconds={p.totalSeconds}>{duration(p.totalSeconds)}</td>
                      <td className="gp-acc-num">{duration(p.avgSeconds)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <>
                <p className="gp-note-x">{USAGE.pathsHint}</p>
                <ul className="gp-use-paths" data-usage-paths="">
                  {(data?.paths ?? []).map((p) => (
                    <Path key={`${p.email}-${p.sessionId}`} path={p} />
                  ))}
                </ul>
              </>
            )}
          </GlassPanel>
        </>
      )}
    </PublicFrame>
  );
}
