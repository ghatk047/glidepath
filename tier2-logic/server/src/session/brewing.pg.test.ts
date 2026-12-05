import { problemTypes } from '@glidepath/api-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AA_ID, MINE } from '../routes/read/testing/aa-db';
import { startSessionHarness } from './testing/harness';
import type { SessionHarness } from './testing/harness';

/**
 * TEN-04: the WS session handshake refuses a tenant whose model data is not ready, as its REST routes do (409
 * `tenantBrewing`), and only after membership: a non-member still gets the 404 of an unknown tenant. aa is a seeded,
 * ready tenant with a user scenario its owner (ana) opens; its lifecycle is switched here as the owner role would, so
 * without the check the handshake would open a session on a tenant marked brewing or failed.
 */

let h: SessionHarness;
const cookies: Record<string, string> = {};

/** Sets aa's lifecycle (owner role, FORCE RLS: inside aa's tenant context). */
async function setAa(lifecycle: 'brewing' | 'failed' | 'ready'): Promise<void> {
  await h.aa.database.withClient(async (c) => {
    await c.query('begin');
    await c.query(`select set_config('app.tenant_id', $1, true)`, [AA_ID]);
    await c.query(`update tenant set lifecycle = $1 where id = $2`, [lifecycle, AA_ID]);
    await c.query('commit');
  });
}

beforeAll(async () => {
  h = await startSessionHarness();
  cookies.ana = await h.login('ana@example.test'); // owner of aa
  cookies.carol = await h.login('carol@example.test'); // member of nothing
}, 180_000);

afterAll(async () => {
  await h?.close();
});

describe('WS /ws/session on a tenant that is brewing or failed (TEN-04)', () => {
  it('a member is refused with 409 tenantBrewing for brewing and for failed; a non-member gets the 404 of an unknown tenant', async () => {
    for (const lifecycle of ['brewing', 'failed'] as const) {
      await setAa(lifecycle);
      const r = await h.connect({ cookie: cookies.ana, tenant: 'aa', scenario: MINE });
      if (r.ok) {
        await r.socket.close();
        throw new Error(`a session opened on a ${lifecycle} tenant`);
      }
      expect(r.status, r.body).toBe(409);
      expect(JSON.parse(r.body)).toMatchObject({ status: 409, type: problemTypes.tenantBrewing });

      const stranger = await h.connect({ cookie: cookies.carol, tenant: 'aa', scenario: MINE });
      const unknown = await h.connect({ cookie: cookies.carol, tenant: 'no-such-tenant', scenario: MINE });
      expect(stranger.ok || unknown.ok).toBe(false);
      if (!stranger.ok && !unknown.ok) {
        expect(stranger.status).toBe(404);
        expect(stranger.body.replace(/"instance":"[^"]*"/, '')).toBe(unknown.body.replace(/"instance":"[^"]*"/, ''));
      }
    }
  });

  it('once the tenant is ready the same handshake opens a session', async () => {
    await setAa('ready');
    const socket = await h.open({ cookie: cookies.ana, tenant: 'aa', scenario: MINE });
    await socket.close();
  });
});
