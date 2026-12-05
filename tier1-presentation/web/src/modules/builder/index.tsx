import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { useRouter } from '@tanstack/react-router';
import { DimKey, type Scenario } from '@glidepath/api-contract';
import { Grid } from '@glidepath/ui/glass';
import { Segmented } from '@glidepath/ui/inputs/controls';
import { useBindContext } from '../../bind';
import { useBundle, useInputs, useMembers, useScenarios } from '../../data';
import { useToast } from '../../global/shell/toast';
import { CompareTable, ComparePicker } from './ComparePanel';
import { COPY } from './copy';
import { COMPARE, PREVIEW_DEBOUNCE_MS } from './params';
import { PreviewPanel } from './PreviewPanel';
import { RecipePanel } from './RecipePanel';
import { emptyDraft, leversWithIntensity, recipeReducer } from './recipe';
import { SavedPanel } from './SavedPanel';
import { builderCss } from './styles';
import { useBuilderActions, useCanWrite, useCompare, type SaveOutcome } from './useBuilder';
import { usePreview } from './usePreview';
import { placeViolations } from './violations';

const LEVER_DIM = DimKey.parse('lever');
type Mode = 'build' | 'compare';

function BuilderStyles() {
  return (
    <style href="glidepath-web-builder" precedence="glidepath">
      {builderCss}
    </style>
  );
}

export interface BuilderProps {
  /** Quiet time before a preview request (tests pass 0). */
  previewDelayMs?: number;
  /** Idempotency key of a save (default `crypto.randomUUID()`). */
  newRequestId?: () => string;
}

const randomId = () => crypto.randomUUID();

/**
 * Scenario builder (SCN-03, module `builder`). A recipe on a base scenario (lever intensities, a phasing
 * shift, input overrides) previewed live by tier 2 (`POST builder/preview`, nothing written), saved as a
 * custom scenario (`POST builder/save`, one changeset) and compared with up to three others
 * (`GET builder/compare`). Every number on screen is tier 2's: results, deltas, bounds and checks.
 * Viewers and advisors see the controls read-only; compare is a read and works for every role.
 */
export function Builder({ previewDelayMs = PREVIEW_DEBOUNCE_MS, newRequestId = randomId }: BuilderProps) {
  const { tenant, scenarioId } = useBindContext();
  const router = useRouter();
  const toast = useToast();
  const scenarios = useScenarios(tenant);
  const bundle = useBundle(tenant);
  const members = useMembers(tenant);
  const writable = useCanWrite(tenant);
  const canWrite = writable === true;

  const list = useMemo(() => scenarios.data?.scenarios ?? [], [scenarios.data]);
  const live = useMemo(() => list.filter((s) => !s.archived), [list]);
  const saved = useMemo(() => live.filter((s) => s.kind === 'user'), [live]);

  const [mode, setMode] = useState<Mode>('build');
  const [draft, dispatch] = useReducer(recipeReducer, null, () => emptyDraft(null));
  const [saveIssue, setSaveIssue] = useState<SaveOutcome | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);

  // The recipe starts from the scenario on screen (else the first one tier 2 lists), and moves there again
  // when its base leaves the list (archived); archived scenarios leave the compare picks too.
  useEffect(() => {
    if (live.length === 0 || (draft.base !== null && live.some((s) => s.id === draft.base))) return;
    const start = live.find((s) => s.id === scenarioId) ?? live[0]!;
    dispatch({ type: 'base', base: start.id });
  }, [draft.base, live, scenarioId]);
  useEffect(() => {
    if (live.length === 0) return;
    setPicked((cur) => (cur.every((id) => live.some((s) => s.id === id)) ? cur : cur.filter((id) => live.some((s) => s.id === id))));
  }, [live]);

  // A changed recipe drops the last refused save's messages (the preview checks it again).
  useEffect(() => setSaveIssue(null), [draft]);

  const inputs = useInputs(tenant, (draft.base ?? scenarioId) as typeof scenarioId);
  const preview = usePreview(tenant, draft, canWrite, previewDelayMs);
  const actions = useBuilderActions(tenant, newRequestId);

  const levers = useMemo(
    () =>
      leversWithIntensity(
        (members.data?.dimensions[LEVER_DIM] ?? []).map((m) => ({ key: m.key as string, label: m.label })),
        bundle.data?.variables,
      ),
    [members.data, bundle.data],
  );

  const placed = useMemo(
    () =>
      saveIssue?.violations && saveIssue.violations.length > 0
        ? placeViolations(saveIssue.violations, saveIssue.sentRowIds ?? [])
        : placeViolations(preview.violations, preview.sentRowIds),
    [saveIssue, preview.violations, preview.sentRowIds],
  );

  const save = useCallback(async () => {
    setActionError(null);
    const out = await actions.save(draft);
    if (out.scenario) {
      toast(COPY.savedToast(out.scenario.shortLabel));
      dispatch({ type: 'name', name: '' });
    } else if (out.detail) {
      setSaveIssue(out);
      setActionError(out.detail);
    }
  }, [actions, draft, toast]);

  const open = useCallback(
    (s: Scenario) =>
      void router.navigate({
        to: '/$tenant/$scenario/$module',
        params: { tenant, scenario: s.id, module: 'cockpit' },
      } as never),
    [router, tenant],
  );
  const duplicate = useCallback(
    (s: Scenario) => {
      dispatch({ type: 'restart', base: s.id });
      toast(COPY.startedFrom(s.shortLabel));
    },
    [toast],
  );
  const archive = useCallback(
    async (s: Scenario) => {
      setActionError(null);
      const failed = await actions.archive(s.id);
      if (failed) setActionError(failed);
      else toast(COPY.archivedToast(s.shortLabel));
    },
    [actions, toast],
  );

  const enough = picked.length >= COMPARE.min;
  const compare = useCompare(tenant, mode === 'compare' && enough ? picked : null);
  const toggle = (id: string) =>
    setPicked((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : cur.length >= COMPARE.max ? cur : [...cur, id],
    );
  const switchMode = (m: Mode) => {
    setMode(m);
    if (m === 'compare' && picked.length === 0 && draft.base !== null) setPicked([draft.base]);
  };

  const modeSwitch = (
    <Segmented<Mode>
      label={COPY.modes}
      size="sm"
      value={mode}
      options={[
        { id: 'build', label: COPY.build },
        { id: 'compare', label: COPY.compare },
      ]}
      onChange={switchMode}
    />
  );

  return (
    <main className="gp-module" data-module="builder" data-mode={mode} aria-label={COPY.screen}>
      <BuilderStyles />
      <Grid>
        {mode === 'build' ? (
          <>
            <RecipePanel
              tenant={tenant}
              draft={draft}
              dispatch={dispatch}
              bases={live}
              levers={levers}
              bundle={bundle.data}
              members={members.data}
              inputs={inputs.data}
              placed={placed}
              canWrite={writable !== false}
              modeSwitch={modeSwitch}
            />
            <PreviewPanel state={preview} bundle={bundle.data} general={placed.general} canWrite={writable !== false} />
            <SavedPanel
              saved={saved}
              loading={scenarios.data === undefined}
              canWrite={canWrite}
              canSave={draft.base !== null && draft.name.trim() !== ''}
              saving={actions.saving}
              detail={actionError}
              onSave={() => void save()}
              onOpen={open}
              onDuplicate={duplicate}
              onArchive={(s) => void archive(s)}
            />
          </>
        ) : (
          <>
            <ComparePicker scenarios={live} picked={picked} onToggle={toggle} modeSwitch={modeSwitch} />
            <CompareTable state={compare} enough={enough} />
          </>
        )}
      </Grid>
    </main>
  );
}

export default function BuilderModule() {
  return <Builder />;
}
