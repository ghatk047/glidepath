import { useCallback, useMemo, useState } from 'react';
import { useRouter } from '@tanstack/react-router';
import { GlassPanel, Grid } from '@glidepath/ui/glass';
import { Segmented } from '@glidepath/ui/inputs/controls';
import { useViewStore, viewStore } from '../../app/view-store';
import { DimKey } from '@glidepath/api-contract';
import { useBindContext, useView } from '../../bind';
import { INTERACTIONS_COPY, InteractionsMatrix, interactionsCss, useInteractions } from '../interactions';
import { qualityCss, useQuality } from '../quality';
import { useBundle, useMembers } from '../../data';
import { Categories } from './Categories';
import { leverGroups, leverTags } from './groups';
import { LeverDetail } from './LeverDetail';
import { LeverList } from './LeverList';
import { SavingsPie } from './SavingsPie';
import { leversCss } from './styles';

const LEVER_DIM = DimKey.parse('lever');

function LeversStyles() {
  return (
    <>
      <style href="glidepath-web-levers" precedence="glidepath">
        {leversCss}
      </style>
      <style href="glidepath-web-quality" precedence="glidepath">
        {qualityCss}
      </style>
      <style href="glidepath-web-interactions" precedence="glidepath">
        {interactionsCss}
      </style>
    </>
  );
}

/** The Interactions view (LIX-01) of the middle card; it reads tier 2 only while it is on screen. */
function Interactions() {
  const { tenant, scenarioId } = useBindContext();
  return <InteractionsMatrix data={useInteractions(tenant, scenarioId)} />;
}

/** Moves `?lever=` (replace) and the view store's selection; the URL stays the source of truth. */
function useSelectLever(): (lever: string) => void {
  const router = useRouter();
  return useCallback(
    (lever: string) => {
      viewStore.getState().setSelection({ lever });
      const params = router.state.matches.at(-1)?.params as Record<string, string> | undefined;
      if (!params?.['module']) return;
      void router.navigate({
        to: '/$tenant/$scenario/$module',
        params,
        search: (prev: Record<string, unknown>) => ({ ...prev, lever }),
        replace: true,
      } as never);
    },
    [router],
  );
}

/**
 * Levers · "Lever studio" (MOD-04; UAT-05, UAT-07). A setup screen: the broad categories on the left (tier 2's
 * `levers.families` groups), the selected category's levers and the selected lever's detail in the middle card (the
 * one place a lever is tuned), savings by category, annualised, as a pie on the right. Every number is a bound cell
 * or a view tier 2 pushed. The selected lever is the URL's `?lever=` (default: the first lever tier 2 lists); the
 * category on screen is the selected lever's.
 */
export default function Levers() {
  const { tenant, scenarioId } = useBindContext();
  const quality = useQuality(tenant, scenarioId);
  const families = useView('levers.families', {});
  const scale = useView('levers.scale', {});
  const members = useMembers(tenant);
  const bundle = useBundle(tenant);
  const requested = useViewStore((s) => s.selection.lever);
  const select = useSelectLever();
  const [tab, setTab] = useState<'levers' | 'interactions'>('levers');

  const leverMembers = members.data?.dimensions[LEVER_DIM];
  const labels = useMemo(() => {
    const out: Record<string, string> = {};
    for (const m of leverMembers ?? []) out[m.key] = m.label;
    return out;
  }, [leverMembers]);

  const groups = useMemo(() => (families.payload ? leverGroups(families.payload) : []), [families.payload]);
  const tags = useMemo(() => (families.payload ? leverTags(families.payload) : new Map<string, string>()), [families.payload]);
  const listed: readonly string[] = groups.flatMap((g) => g.levers);
  const selected =
    requested !== null && listed.includes(requested) ? requested : (listed[0] ?? null);
  const group = groups.find((g) => selected !== null && g.levers.includes(selected));
  const family = families.payload?.families.find(
    (f) => selected !== null && (f.levers as readonly string[]).includes(selected),
  );
  const attrs = leverMembers?.find((m) => m.key === selected)?.attrs;
  const hyp = attrs?.['hypothesis'];
  const hypothesis = typeof hyp === 'string' ? hyp : undefined;

  return (
    <main className="gp-module" data-module="levers" aria-label="Lever studio">
      <LeversStyles />
      <Grid>
        <GlassPanel
          as="section"
          span={3}
          className="gp-lv-groups"
          header={{ label: 'Categories · in-year', labelAs: 'h2' }}
          loading={families.payload === undefined}
        >
          <Categories
            groups={groups}
            selected={group?.key ?? null}
            onSelect={(g) => {
              const first = g.levers[0];
              if (first !== undefined) select(first);
            }}
          />
        </GlassPanel>
        <GlassPanel
          as="section"
          span={6}
          className="gp-lv-levers"
          header={{
            label: group ? `Levers · ${group.label}` : 'Levers',
            labelAs: 'h2',
            status: (
              <Segmented
                label="Lever studio view"
                size="sm"
                value={tab}
                options={[
                  { id: 'levers', label: INTERACTIONS_COPY.levers },
                  { id: 'interactions', label: INTERACTIONS_COPY.tab },
                ]}
                onChange={setTab}
              />
            ),
          }}
          loading={families.payload === undefined}
        >
          {tab === 'interactions' ? (
            <Interactions />
          ) : group && selected !== null ? (
            <div className="gp-lv-split">
              <div className="gp-lv-list-wrap">
                <LeverList
                  levers={group.levers}
                  tags={tags}
                  scaleMax={scale.payload?.max}
                  labels={labels}
                  selected={selected}
                  onSelect={select}
                />
              </div>
              <LeverDetail
                lever={selected}
                label={labels[selected] ?? selected}
                family={family?.label}
                hypothesis={hypothesis}
                variables={bundle.data?.variables}
                quality={quality}
              />
            </div>
          ) : null}
        </GlassPanel>
        <SavingsPie families={families.payload} />
      </Grid>
    </main>
  );
}
