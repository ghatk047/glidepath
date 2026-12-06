import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  toCellKey,
  type ScenarioId,
  type SearchResult,
  type TenantSlug,
} from '@glidepath/api-contract';
import { CommandPalette, MAX_RESULTS, type PaletteItem } from '@glidepath/ui/overlays/palette';
import { useBundle, useInputs } from '../../data';
import { BoundEditPopover } from './BoundEditPopover';
import { BoundAskSheet } from './ask/BoundAskSheet';
import { ASK_ROW_ID, askQualifies } from './ask/copy';
import { BoundTraceDrawer } from './BoundTraceDrawer';
import {
  overlayController,
  usePaletteOpen,
  usePopoverTarget,
  useTraceCell,
  type OverlayController,
} from './controller';
import { useJump } from './jump';
import { usePaletteSearch } from './palette';

export interface GlobalOverlaysProps {
  tenant: TenantSlug;
  scenarioId: ScenarioId;
  /** Default: the app's `overlayController`. */
  controller?: OverlayController | undefined;
  /** How long a jump waits for the control on the new screen (default `FOCUS_WAIT_MS`). */
  focusWaitMs?: number | undefined;
}

/**
 * Global layer II (IA §2): ⌘K palette, edit popover and trace drawer, wired to tier 2.
 * Mount it inside `GlobalLayout` (it needs the router, `DataProvider`, `CommitProvider` and
 * `BindProvider` that the layout mounts) and pass `controller.openTrace` as `GlobalLayout onTrace`.
 */
export function GlobalOverlays({
  tenant,
  scenarioId,
  controller = overlayController,
  focusWaitMs,
}: GlobalOverlaysProps) {
  const paletteOpen = usePaletteOpen(controller);
  const popover = usePopoverTarget(controller);
  const traceCell = useTraceCell(controller);
  const search = usePaletteSearch(tenant, scenarioId);
  const jump = useJump(focusWaitMs);
  const bundle = useBundle(tenant);
  const inputs = useInputs(tenant, scenarioId);

  // read at pick time: a jump lands after navigation, on whatever tier 2 sent by then
  const latest = useRef({ bundle: bundle.data, inputs: inputs.data });
  latest.current = { bundle: bundle.data, inputs: inputs.data };

  /** Member a variable opens on: scalar `''`; else the first cell tier 2 resolved for it. */
  const memberOf = useCallback((id: string) => {
    const def = latest.current.bundle?.variables.find((v) => v.id === id);
    if (!def || def.dims.length === 0) return '';
    return latest.current.inputs?.inputs.find((i) => i.var === id)?.member ?? '';
  }, []);

  const onPick = useCallback(
    (result: SearchResult) => {
      void jump(result).then((el) => {
        if (result.kind === 'input') {
          controller.openPopover({
            kind: 'input',
            variable: result.id,
            member: memberOf(result.id),
            anchor: el,
          });
        } else if (result.kind === 'node') {
          controller.openTrace(toCellKey(result.id, ''));
        }
      });
    },
    [jump, controller, memberOf],
  );

  // each opening starts from an empty query (the screens), however it was opened
  const { setQuery } = search;
  useEffect(() => {
    if (paletteOpen) setQuery('');
  }, [paletteOpen, setQuery]);
  const onOpenChange = (open: boolean) =>
    open ? controller.openPalette() : controller.closePalette();

  // ASK-01: ⌘J opens the ask sheet; ⌘K's last row asks what was typed when it reads as a question
  const [typed, setTyped] = useState('');
  useEffect(() => {
    if (!paletteOpen) setTyped('');
  }, [paletteOpen]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        controller.openAsk();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [controller]);
  const askRow = useMemo<PaletteItem>(() => ({ id: ASK_ROW_ID, label: 'Ask the model', kind: '⏎' }), []);
  const items = useMemo(
    () => (askQualifies(typed) ? [...search.items.slice(0, MAX_RESULTS - 1), askRow] : search.items),
    [search.items, typed, askRow],
  );

  return (
    <>
      <CommandPalette
        open={paletteOpen}
        onOpenChange={onOpenChange}
        items={items}
        filter={false}
        onQueryChange={(q) => {
          setTyped(q);
          search.setQuery(q);
        }}
        onSelect={(item: PaletteItem) => {
          if (item.id === ASK_ROW_ID) {
            controller.openAsk(typed.trim());
            return;
          }
          const r = search.resultOf(item);
          if (r) onPick(r);
        }}
      />
      {popover && <BoundEditPopover target={popover} onClose={controller.closePopover} />}
      <BoundTraceDrawer cell={traceCell} onClose={controller.closeTrace} />
      <BoundAskSheet tenant={tenant} scenarioId={scenarioId} controller={controller} />
    </>
  );
}
