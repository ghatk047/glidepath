import { useCallback } from 'react';
import type { StudyId, StudyTile, TenantSlug } from '@glidepath/api-contract';
import { dataKeys, useApiClient, useServerState } from '../../../data';
import { deviceParams, useDeviceSettings } from '../devices/params';
import { footprintParams, useFootprintSettings } from '../footprint/params';
import { leasebackParams, useLeasebackSettings } from '../leaseback/params';
import { licenceParams, useLicenceSettings } from '../licences/params';
import { networkParams, useNetworkSettings } from '../network/params';

/** Runs a study on the data just uploaded, with the settings the person chose; the plan is not touched. */
export function useRunStudy(tenant: TenantSlug) {
  const api = useApiClient();
  const serverState = useServerState();
  const [dev] = useDeviceSettings();
  const [lic] = useLicenceSettings();
  const [tel] = useNetworkSettings();
  const [slb] = useLeasebackSettings();
  const [loc] = useFootprintSettings();
  return useCallback(
    async (tile: StudyTile, scenarioId: string): Promise<void> => {
      // an upload to an inventory study makes the tenant's own rows the source
      const now: StudyTile = { ...tile, source: 'tenant' };
      type Spec = Parameters<typeof api.solverRunQuick>[0]['body']['spec'];
      const spec: Readonly<Record<StudyId, () => unknown>> = {
        dev: () => ({ problem: 'device_lifecycle', params: deviceParams(dev, now) }),
        lic: () => ({ problem: 'licence_mix', params: licenceParams(lic, now) }),
        tel: () => ({ problem: 'network_design', params: networkParams(tel, now) }),
        slb: () => ({ problem: 'leaseback', params: leasebackParams(slb, now) }),
        loc: () => ({ problem: 'location_plan', params: footprintParams(loc) }),
      };
      await api.solverRunQuick({ params: { tenant }, body: { scenarioId: scenarioId as never, spec: spec[tile.study]() as Spec } });
      await serverState.invalidate(dataKeys.studies(tenant, scenarioId as never));
    },
    [api, serverState, tenant, dev, lic, tel, slb, loc],
  );
}
