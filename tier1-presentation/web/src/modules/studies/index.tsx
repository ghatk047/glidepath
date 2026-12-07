import { useCallback, useEffect, useRef, useState } from 'react';
import type { InventoryKind, StudyId, StudyTile } from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { GlassPanel, Grid } from '@glidepath/ui/glass';
import { useViewStore, viewStore } from '../../app/view-store';
import { useBindContext } from '../../bind';
import { dataKeys, useServerState, useStudies, useTenants } from '../../data';
import { Icon } from '../../global/shell/modules';
import { DataSheet } from './DataSheet';
import { UploadSheet } from './data/UploadSheet';
import { useParticipation } from './data/useParticipation';
import { COPY } from './copy';
import { STUDY_KINDS } from './registry';
import { StudyScreen, isStepId, type StepId } from './StudyScreen';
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
 * Infra modeling studies (STU-01, module `studies`): five evidence studies as tiles. Each tile is its own empty or sample state until
 * its data and solver are there; opening one starts the shared four-step flow. The one number on the home is how much of
 * the run-rate the studies back, from tier 2. A deep link (`?study=lic&step=result`) opens a study at a step.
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
  const [upload, setUpload] = useState<{ inPlan: boolean } | null>(null);
  const linked = useViewStore((s) => s.selection.study);
  const linkedStep = useViewStore((s) => s.selection.step);
  const [step, setStep] = useState<StepId | undefined>(undefined);
  useEffect(() => {
    if (linked === null || !STUDY_KINDS.some((k) => k.id === linked)) return;
    setOpen(linked as StudyId);
    setStep(isStepId(linkedStep) ? linkedStep : undefined);
    viewStore.getState().setSelection({ study: null, step: null });
  }, [linked, linkedStep]);

  // keep the last tiles while a new scenario (a fork tier 2 just made) loads, so an open study stays open
  const held = useRef<{ tenant: string; tiles: readonly StudyTile[] }>({ tenant, tiles: [] });
  if (view.data !== undefined) held.current = { tenant, tiles: view.data.tiles };
  const tiles = view.data?.tiles ?? (held.current.tenant === tenant ? held.current.tiles : []);
  const participation = useParticipation(tenant, scenarioId);
  const tile = open === null ? undefined : tiles.find((t) => t.study === open);
  const openSheet = useCallback((id?: StudyId) => setSheet(id === undefined ? ALL_KINDS : (tiles.find((t) => t.study === id)?.data.map((d) => d.kind) ?? ALL_KINDS)), [tiles]);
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
          loading={view.isLoading && tiles.length === 0}
          header={{ label: COPY.screen }}
        >
          {view.isError && (
            <p className="gp-st-problem" role="alert">
              {COPY.loadFailed}
            </p>
          )}
          {tile !== undefined ? (
            <StudyScreen key={`${tile.study}:${step ?? ''}`} tenant={tenant} scenarioId={scenarioId} tile={tile} canWrite={canWrite} participation={participation} onUpload={(inPlan) => setUpload({ inPlan })} onBack={() => { setOpen(null); setStep(undefined); }} onAddData={() => openSheet(tile.study)} initialStep={step} />
          ) : (
            <>
              <header className="gp-st-home" data-part="home">
                {backed !== undefined && backed.of > 0 ? (
                  <p className="gp-st-backed-hero" data-part="backed" title={COPY.backed}>
                    <strong>
                      {COPY.studyBacked} {fmt.money(backed.amount)}
                    </strong>
                    <span>{COPY.backedOf(fmt.money(backed.of))}</span>
                  </p>
                ) : (
                  <span />
                )}
                <button type="button" className="gp-st-btn" data-part="add-data" disabled={!canWrite} onClick={() => openSheet()}>
                  <Icon paths='<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v4h16v-4"/>' /> {COPY.addData}
                </button>
              </header>
              <div className="gp-st-tiles" data-part="tiles">
                {STUDY_KINDS.map((k) => {
                  const t = tiles.find((x) => x.study === k.id);
                  return t ? <StudyTileCard key={k.id} tenant={tenant} scenarioId={scenarioId} tile={t} canWrite={canWrite} participation={participation} onOpen={setOpen} /> : null;
                })}
              </div>
            </>
          )}
        </GlassPanel>
      </Grid>
      {upload !== null && tile !== undefined && <UploadSheet tenant={tenant} scenarioId={scenarioId} tile={tile} inPlan={upload.inPlan} participation={participation} onClose={() => setUpload(null)} />}
      {sheet !== null && <DataSheet tenant={tenant} kinds={sheet} onClose={() => setSheet(null)} onSaved={saved} />}
    </main>
  );
}

export default function StudiesModule() {
  return <Studies />;
}
