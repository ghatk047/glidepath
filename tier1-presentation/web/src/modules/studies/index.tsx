import { useCallback, useState } from 'react';
import type { InventoryKind, StudyId } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { GlassPanel, Grid } from '@glidepath/ui/glass';
import { useBindContext } from '../../bind';
import { dataKeys, useServerState, useStudies, useTenants } from '../../data';
import { DataSheet } from './DataSheet';
import { COPY } from './copy';
import { STUDY_KINDS } from './registry';
import { StudyScreen } from './StudyScreen';
import { studiesCss } from './styles';
import { StudyTileCard } from './Tile';

function StudiesStyles() {
  return (
    <style href="glidepath-web-studies" precedence="glidepath">
      {studiesCss}
    </style>
  );
}

const ALL_KINDS: readonly InventoryKind[] = ['site', 'asset', 'licence', 'usage', 'offer'];

/**
 * Studies (STU-01, module `studies`): five evidence studies as tiles. Each tile is its own empty or sample state until
 * its data and solver are there; opening one starts the shared four-step flow. The one number on the home is how much of
 * the run-rate the studies back, from tier 2.
 */
export function Studies() {
  const { tenant, scenarioId } = useBindContext();
  const view = useStudies(tenant, scenarioId);
  const tenants = useTenants();
  const serverState = useServerState();
  const role = tenants.data?.tenants.find((t) => t.slug === tenant)?.role;
  const canWrite = role === 'owner' || role === 'editor';
  const [open, setOpen] = useState<StudyId | null>(null);
  const [sheet, setSheet] = useState<readonly InventoryKind[] | null>(null);

  const tiles = view.data?.tiles ?? [];
  const tile = open === null ? undefined : tiles.find((t) => t.study === open);
  const openSheet = useCallback((id: StudyId) => setSheet(tiles.find((t) => t.study === id)?.data.map((d) => d.kind) ?? ALL_KINDS), [tiles]);
  const saved = useCallback(() => {
    void serverState.invalidate(dataKeys.inventory(tenant), { exact: true });
    void serverState.invalidate(dataKeys.studies(tenant, scenarioId));
  }, [serverState, tenant, scenarioId]);
  const backed = view.data?.backed;

  return (
    <main className="gp-module gp-studies" data-module="studies" aria-label={COPY.screen}>
      <StudiesStyles />
      <Grid>
        <GlassPanel
          span={12}
          className="gp-st-panel"
          loading={view.isLoading}
          header={{
            label: COPY.screen,
            status:
              backed !== undefined && backed.of > 0 ? (
                <span className="gp-st-chip" data-tone="pos" data-part="backed" title={COPY.backed}>
                  {COPY.backed} · {COPY.backedOf(fmt.money(backed.amount), fmt.money(backed.of))}
                </span>
              ) : undefined,
          }}
        >
          {view.isError && (
            <p className="gp-st-problem" role="alert">
              {COPY.loadFailed}
            </p>
          )}
          {tile !== undefined ? (
            <StudyScreen tenant={tenant} scenarioId={scenarioId} tile={tile} canWrite={canWrite} onBack={() => setOpen(null)} onAddData={() => openSheet(tile.study)} />
          ) : (
            <div className="gp-st-tiles" data-part="tiles">
              {STUDY_KINDS.map((k) => {
                const t = tiles.find((x) => x.study === k.id);
                return t ? <StudyTileCard key={k.id} tile={t} canWrite={canWrite} onOpen={setOpen} onAddData={openSheet} /> : null;
              })}
            </div>
          )}
        </GlassPanel>
      </Grid>
      {sheet !== null && <DataSheet tenant={tenant} kinds={sheet} onClose={() => setSheet(null)} onSaved={saved} />}
    </main>
  );
}

export default function StudiesModule() {
  return <Studies />;
}
