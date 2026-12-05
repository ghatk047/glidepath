import { useEffect, useState } from 'react';
import { ApiError, type AdminUser } from '@glidepath/api-contract';
import { GlassPanel } from '@glidepath/ui/glass';
import { useApiClient } from '../data';
import { PEOPLE } from './copy';

type Load = { kind: 'loading' } | { kind: 'ok'; users: AdminUser[] } | { kind: 'refused'; detail: string };
type Order = 'desc' | 'asc';

const refusal = (e: unknown): string =>
  e instanceof ApiError
    ? e.status === 403
      ? PEOPLE.forbidden
      : e.status === 401
        ? PEOPLE.signedOut
        : e.problem.detail
    : PEOPLE.unreachable;

/** Tier 2's ISO timestamp as `2026-12-04 09:30` in UTC (no locale formatting, as the import panel); a dash when none. */
export const when = (iso: string | null): string =>
  iso === null ? PEOPLE.never : new Date(iso).toISOString().replace('T', ' ').slice(0, 16);

/** By last seen (never seen last either way), then by address. Display order only. */
export function sortByLastSeen(users: readonly AdminUser[], order: Order): AdminUser[] {
  const t = (u: AdminUser) => (u.lastSeenAt === null ? null : Date.parse(u.lastSeenAt));
  return [...users].sort((a, b) => {
    const ta = t(a);
    const tb = t(b);
    if (ta !== tb) {
      if (ta === null) return 1;
      if (tb === null) return -1;
      return order === 'desc' ? tb - ta : ta - tb;
    }
    return a.email.localeCompare(b.email);
  });
}

/**
 * The People tab of the administrators' page (NXT-05, `GET /api/admin/users`): everyone with an account, their name,
 * address, when they registered, when they were last seen and how many companies they are in. Sorted by last seen
 * (newest first; the column header flips it). Tier 2 answers 403 to anyone but a platform administrator.
 */
export default function People() {
  const client = useApiClient();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [order, setOrder] = useState<Order>('desc');

  useEffect(() => {
    let live = true;
    client.adminUsersList().then(
      (r) => live && setLoad({ kind: 'ok', users: r.users }),
      (e: unknown) => live && setLoad({ kind: 'refused', detail: refusal(e) }),
    );
    return () => {
      live = false;
    };
  }, [client]);

  if (load.kind === 'refused') {
    return (
      <GlassPanel level={1} as="section" className="gp-acc-people" data-people="refused">
        <p className="gp-alert-x" role="alert">
          {load.detail}
        </p>
      </GlassPanel>
    );
  }
  const users = load.kind === 'ok' ? sortByLastSeen(load.users, order) : [];
  return (
    <GlassPanel
      level={1}
      as="section"
      className="gp-acc-people"
      header={{ label: PEOPLE.title(load.kind === 'ok' ? load.users.length : null) }}
      expandable={false}
      loading={load.kind === 'loading'}
    >
      {load.kind === 'ok' && users.length === 0 ? (
        <p className="gp-note-x">{PEOPLE.empty}</p>
      ) : (
        <table className="gp-acc-table" data-people="">
          <thead>
            <tr>
              <th scope="col">{PEOPLE.name}</th>
              <th scope="col">{PEOPLE.email}</th>
              <th scope="col">{PEOPLE.registered}</th>
              <th scope="col" aria-sort={order === 'desc' ? 'descending' : 'ascending'}>
                <button
                  type="button"
                  className="gp-acc-sort"
                  onClick={() => setOrder(order === 'desc' ? 'asc' : 'desc')}
                  data-sort={order}
                >
                  {PEOPLE.lastSeen}
                  <span aria-hidden="true">{order === 'desc' ? '↓' : '↑'}</span>
                </button>
              </th>
              <th scope="col" className="gp-acc-num">
                {PEOPLE.companies}
              </th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.email} data-person={u.email} data-registered={u.registered ? 'yes' : 'no'}>
                <td className="gp-acc-name">{u.name}</td>
                <td className="gp-acc-domain">{u.email}</td>
                <td>{u.registered ? (u.registeredAt === null ? PEOPLE.yes : when(u.registeredAt)) : PEOPLE.notYet}</td>
                <td>{when(u.lastSeenAt)}</td>
                <td className="gp-acc-num">{u.companies}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </GlassPanel>
  );
}
