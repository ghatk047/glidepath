import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useStore } from 'zustand';
import {
  toCellKey,
  ApiError,
  type ChangesetResult,
  type ScenarioId,
  type ServerMessage,
  type TenantSlug,
} from '@glidepath/api-contract';
import { fmt } from '@glidepath/ui/format';
import { Aurora, GlassProvider, Skeleton, type GlassProviderProps } from '@glidepath/ui/glass';
import {
  ConflictCard,
  NoticeBanner,
  PresenceAvatars,
  initialsOf,
  type PresencePerson,
} from '@glidepath/ui/hud';
import { EditsTray } from '@glidepath/ui/overlays/palette';
import { DraftChip, Rail, ScenarioBar, type TenantStatus } from '@glidepath/ui/shell';
import { themeNames, type ThemeName } from '@glidepath/ui/tokens';
import type { ModuleId } from '../../app/modules';
import { useViewStore } from '../../app/view-store';
import { useRouter } from '@tanstack/react-router';
import { BindProvider } from '../../bind';
import { CommitProvider, useCommit, useCommitState, useForkNavigation } from '../../commit';
import {
  dataKeys,
  useApiClient,
  useBundle,
  useCalc,
  useChangesetInvalidation,
  useHistory,
  useMe,
  useScenarios,
  useServerState,
  useTenants,
  type ServerMessageSource,
} from '../../data';
import type { SessionClient } from '../../session';
import { FeedbackLink } from '../../feedback/FeedbackLink';
import { TourButton, TourHost, tourStore } from '../tour';
import { conflictLines, conflictTitle, editChanges, mergedToast, othersChangeToast } from './changes';
import { Icon, MODULE_COPY, TOOL_ICONS, railItems } from './modules';
import { useShellNavigation } from './navigation';
import { scenarioBarModel } from './scenarios';
import { StateChips, type ShellState } from './StateChips';
import { BoundFlightStrip, HUD_NODES } from './BoundFlightStrip';
import { layoutCss } from './styles';
import { SaveRun } from './SaveRun';
import { ToastProvider, useToast } from './toast';

/** The session parts the global layer uses (`createSessionClient()` satisfies it). */
export type ShellSession = Pick<
  SessionClient,
  'store' | 'subscribe' | 'subscribeView' | 'preview' | 'settleCommit' | 'open'
> &
  Partial<Pick<SessionClient, 'sendPresence'>>;

export interface GlobalLayoutProps {
  /** The URL's tenant, scenario and module (`/:tenant/:scenario/:module`). */
  tenant: TenantSlug;
  scenarioId: ScenarioId;
  module: ModuleId;
  /** The screen's one session client (WEB-03), created for the tenant. */
  session: ShellSession;
  /** Opens the trace drawer for a cell (WEB-07). */
  onTrace?: ((cell: string) => void) | undefined;
  /** Passed to `GlassProvider` (frame sampling off in tests). */
  glass?: Pick<GlassProviderProps, 'frameSampling' | 'forceLow'>;
  /** The module screen. */
  children?: ReactNode;
}

/**
 * Global layer I (IA §2, §6; inventory Shell): rail, scenario bar, edits counter and changeset
 * tray, theme, flight strip, toast and the screen-state chips, around the module screen. Mounts
 * the commit queue (`CommitProvider`) and the bindings (`BindProvider commit={useCommit().commit}`)
 * for everything below it. Every value comes from tier 2; this layer only sends intent.
 * Needs `DataProvider` and the router above it.
 */
/**
 * `?tour=` as the page was first loaded. Captured at module load, before the router's strict
 * search validation (parseViewSearch) rewrites the URL and drops unknown keys.
 */
const INITIAL_TOUR_LINK: string | null =
  typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('tour');

export function GlobalLayout(props: GlobalLayoutProps) {
  const { tenant, scenarioId, session, glass } = props;
  const onFork = useForkNavigation();
  return (
    <GlassProvider {...glass}>
      <style href="glidepath-shell-layout" precedence="glidepath">
        {layoutCss}
      </style>
      <Aurora />
      <ToastProvider>
        <CommitProvider tenant={tenant} scenarioId={scenarioId} session={session} onFork={onFork}>
          <ShellBody {...props} />
        </CommitProvider>
      </ToastProvider>
    </GlassProvider>
  );
}

const NET_CELL = toCellKey(HUD_NODES.net, '');

const THEME_LABEL: Readonly<Record<ThemeName, string>> = { cruise: 'Cruise', daylight: 'Daylight' };

/** Two-digit calendar year label (`2027` → `CY27`). Text only. */
const cy = (year: number) => `CY${String(year).slice(-2)}`;

const detailOf = (e: unknown): string =>
  e instanceof ApiError ? e.problem.detail : e instanceof Error ? e.message : String(e);

function ShellBody({ tenant, scenarioId, module, session, onTrace, children }: GlobalLayoutProps) {
  const queue = useCommit();
  const nav = useShellNavigation();
  const toast = useToast();
  const api = useApiClient();
  const serverState = useServerState();

  // ---- presenter deep link `?tour=<chapter|stepId>`: opens the walkthrough there, once.
  // Read raw from the router location (the module route's own search parser drops unknown keys).
  const router = useRouter();
  const tourLink = useRef(false);
  useEffect(() => {
    if (tourLink.current) return;
    tourLink.current = true;
    const target =
      new URLSearchParams(router.state.location.searchStr ?? '').get('tour') ?? INITIAL_TOUR_LINK;
    if (target) tourStore.getState().startAt(target);
  }, [router]);

  // ---- server state (tier 2's answers, as sent)
  const tenants = useTenants();
  const scenarios = useScenarios(tenant);
  const bundle = useBundle(tenant);
  const me = useMe();
  const calc = useCalc(tenant, scenarioId);
  const history = useHistory(tenant, scenarioId);
  const tenantRow = tenants.data?.tenants.find((t) => t.slug === tenant);
  const list = useMemo(() => scenarios.data?.scenarios ?? [], [scenarios.data]);
  const current = list.find((s) => s.id === scenarioId);

  // ---- session: switch on a scenario change (a fork is followed by the session itself)
  const shown = useRef(scenarioId);
  useEffect(() => {
    if (shown.current === scenarioId) return;
    shown.current = scenarioId;
    const s = session.store.getState();
    if (s.scenarioId !== scenarioId && s.opening !== scenarioId) session.open(scenarioId);
  }, [session, scenarioId]);
  const status = useStore(session.store, (s) => s.status);
  const sessionError = useStore(session.store, (s) => s.lastError);

  // `changeset` messages (anyone's commit) refetch the list, history, calc and inputs
  const source = useMemo<ServerMessageSource>(
    () => (listener) =>
      session.store.subscribe((s, prev) => {
        if (s.changeset && s.changeset !== prev.changeset) listener(s.changeset as ServerMessage);
      }),
    [session],
  );
  useChangesetInvalidation(tenant, source);

  // ---- commit queue: edits count, undo / redo, errors, toast after each answer
  const commitScenario = useCommitState((s) => s.scenarioId);
  const commitCount = useCommitState((s) => s.editsCount);
  const canUndo = useCommitState((s) => s.canUndo);
  const canRedo = useCommitState((s) => s.canRedo);
  const commitError = useCommitState((s) => s.error);
  const warnings = useCommitState((s) => s.warnings);
  const count = (commitScenario === scenarioId ? commitCount : null) ?? current?.editsCount ?? 0;

  const cause = useRef<string | null>(null);
  useEffect(
    () =>
      queue.store.subscribe((s, prev) => {
        const r: ChangesetResult | null = s.lastResult;
        if (!r || r === prev.lastResult) return;
        const what = cause.current ?? 'Change saved';
        cause.current = null;
        const net = r.outputs[NET_CELL];
        toast(net === undefined ? what : `${what} · net ${fmt.money(net)}`);
        void serverState.invalidate(dataKeys.history(tenant, r.scenarioId));
      }),
    [queue, toast, serverState, tenant],
  );

  // ---- MUS-01: a stale save merged on its own says who changed what
  const mergedLatest = useRef(bundle.data);
  mergedLatest.current = bundle.data;
  useEffect(
    () =>
      queue.store.subscribe((s, prev) => {
        if (s.merged && s.merged !== prev.merged) toast(mergedToast(s.merged, mergedLatest.current));
      }),
    [queue, toast],
  );
  // ... and someone else's commit on this scenario is named (never mine: my own POST comes back too)
  const meId = me.data?.user.id;
  const meRef = useRef(meId);
  meRef.current = meId;
  useEffect(
    () =>
      session.store.subscribe((s, prev) => {
        const m = s.changeset;
        if (!m || m === prev.changeset || meRef.current === undefined) return;
        if (!m.author || m.author.id === meRef.current) return;
        const text = othersChangeToast(m);
        if (text) toast(text);
      }),
    [session, toast],
  );

  // ---- MUS-01: presence: tell tier 2 where I am and whether edits are pending; show who else is here
  const editing = useCommitState((s) => s.pending > 0 || s.inFlight || s.conflict !== null);
  useEffect(() => {
    session.sendPresence?.(module, editing);
  }, [session, module, editing]);
  const presence = useStore(session.store, (s) => s.presence);
  const others = useMemo(
    () => presence.filter((p) => meId === undefined || p.userId !== meId),
    [presence, meId],
  );
  const people = useMemo<PresencePerson[]>(
    () =>
      others.map((p) => {
        const place = p.module ? MODULE_COPY[p.module].label : null;
        const scenario = list.find((x) => x.id === p.scenarioId)?.label;
        return {
          id: p.userId,
          name: p.name,
          editing: p.editing,
          where: [place, scenario].filter(Boolean).join(' · ') || undefined,
        };
      }),
    [others, list],
  );
  // MUS-02: the scenario picker groups My drafts / Shared / Others' drafts; initials of who is on each (presence)
  const bar = useMemo(() => {
    const here = new Map<string, string[]>();
    for (const p of others) {
      if (p.scenarioId) here.set(p.scenarioId, [...(here.get(p.scenarioId) ?? []), initialsOf(p.name)]);
    }
    return scenarioBarModel(list, scenarioId, meId, here);
  }, [list, scenarioId, meId, others]);
  const draftFrom =
    current?.visibility === 'draft' && current.ownerId === meId
      ? (list.find((s) => s.id === current.parentId)?.shortLabel ?? undefined)
      : undefined;
  const publish = (id: string) =>
    run(async () => {
      await queue.flush();
      const published = await api.scenarioPublish({ params: { tenant, id }, body: {} });
      await serverState.invalidate(dataKeys.scenarios(tenant), { exact: true });
      toast(`Published ${published.label}`);
    });
  // soft lock: they are editing the shared baseline on the screen I am on (never blocks; 409 + card is the net)
  const baselineEditor = others.find((p) => p.editingTenantDefaults && p.module === module);
  const conflict = useCommitState((s) => s.conflict);

  const [actionError, setActionError] = useState<string | null>(null);
  const run = (job: () => Promise<unknown>) => {
    setActionError(null);
    job().catch((e: unknown) => setActionError(detailOf(e)));
  };
  const undo = () =>
    run(async () => {
      cause.current = 'Undone';
      if ((await queue.undo()) === null) cause.current = null;
    });
  const redo = () =>
    run(async () => {
      cause.current = 'Redone';
      if ((await queue.redo()) === null) cause.current = null;
    });
  const saveAs = () =>
    run(async () => {
      await queue.flush();
      const created = await api.scenarioCreate({
        params: { tenant },
        body: { mode: 'copy', from: scenarioId },
      });
      await serverState.invalidate(dataKeys.scenarios(tenant), { exact: true });
      nav.toScenario(created.id);
      toast(`Saved as ${created.label}`);
    });
  const discard = () =>
    run(async () => {
      await queue.flush();
      if (!current || current.kind === 'preset') return;
      await api.scenarioPatch({
        params: { tenant, id: scenarioId },
        body: { archived: true },
      });
      await serverState.invalidate(dataKeys.scenarios(tenant), { exact: true });
      const back = current.parentId ?? bar.scenarios[0]?.id;
      if (back) nav.toScenario(back, { replace: true });
      toast('Edits discarded');
    });

  const changes = useMemo(
    () =>
      editChanges(history.data?.pages, {
        bundle: bundle.data,
        me: me.data?.user.id,
      }),
    [history.data, bundle.data, me.data],
  );

  // ---- theme and panels (view store)
  const theme = useViewStore((s) => s.theme);
  const toggleTheme = useViewStore((s) => s.toggleTheme);
  const openPanel = useViewStore((s) => s.openPanel);
  // UAT-03: the money headline (scenario chips) only on the Cockpit and on a module's final summary (Build > Result).
  const summary = useViewStore((s) => s.summary);
  const headline = module === 'cockpit' || (module === 'wizard' && summary);
  const nextTheme = themeNames[(themeNames.indexOf(theme) + 1) % themeNames.length]!;

  // ---- screen states (IA §6)
  const states: ShellState[] = [];
  const errors = [
    commitError ? { detail: commitError.detail, onDismiss: () => queue.clearError() } : null,
    actionError ? { detail: actionError, onDismiss: () => setActionError(null) } : null,
    sessionError ? { detail: sessionError.detail } : null,
    scenarios.isError ? { detail: detailOf(scenarios.error) } : null,
  ];
  for (const e of errors) if (e) states.push({ kind: 'error', ...e });
  for (const w of warnings)
    states.push({ kind: w.severity === 'error' ? 'error' : 'warning', detail: w.message });
  if (status === 'reconnecting') states.push({ kind: 'reconnecting' });
  if (calc.data?.stale) states.push({ kind: 'stale' });

  const tenantStatus: TenantStatus =
    tenantRow?.status === 'archived' ? 'unavailable' : tenants.isLoading ? 'switching' : 'ready';
  // ONB-07: another of the viewer's tenants is brewing (or its setup failed): a badge on the switcher.
  const otherTenants = tenants.data?.tenants.filter((t) => t.slug !== tenant) ?? [];
  const brewingCount = otherTenants.filter((t) => t.lifecycle === 'brewing').length;
  const failedCount = otherTenants.filter((t) => t.lifecycle === 'failed').length;
  const tenantBadge = brewingCount > 0 ? 'brewing' : failedCount > 0 ? 'failed' : undefined;
  const tenantBadgeLabel =
    brewingCount > 0
      ? `${brewingCount} brewing`
      : failedCount > 0
        ? `${failedCount} setup failed`
        : undefined;
  const onRail = (id: string, e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    nav.toModule(id as ModuleId);
  };

  return (
    <BindProvider
      tenant={tenant}
      scenarioId={scenarioId}
      session={session}
      commit={queue.commit}
      onTrace={onTrace}
    >
      <div className="gp-app" data-module={module}>
        <Rail
          items={railItems(tenant, scenarioId)}
          current={module}
          tenantCode={tenantRow?.monogram ?? tenant}
          tenantName={tenantRow?.name}
          tenantStatus={tenantStatus}
          tenantBadge={tenantBadge}
          tenantBadgeLabel={tenantBadgeLabel}
          onTenant={() => nav.toLanding()}
          onSelect={onRail}
        />
        <div className="gp-main">
          <header className="gp-topbar">
            <div className="gp-topbar-title">
              {tenantRow ? (
                <span className="gp-eyebrow">
                  {`${tenantRow.name} · ${cy(tenantRow.targetYear)} vs ${cy(tenantRow.baseYear)}`}
                </span>
              ) : (
                <Skeleton size="label" width="40%" />
              )}
              <h1>{MODULE_COPY[module].title}</h1>
            </div>
            <div className="gp-tools">
              <PresenceAvatars people={people} />
              <StateChips states={states} />
              {!headline ? null : scenarios.data ? (
                <ScenarioBar
                  scenarios={bar.scenarios}
                  customs={bar.customs}
                  drafts={bar.drafts}
                  others={bar.others}
                  paths={bar.paths}
                  current={scenarioId}
                  onSelect={(id) => nav.toScenario(id)}
                  onPublish={publish}
                />
              ) : (
                <span className="gp-bar-skeleton" aria-busy="true" aria-label="Scenarios">
                  <Skeleton size="block" width="100%" />
                </span>
              )}
              {current?.visibility === 'draft' && current.ownerId === meId ? <DraftChip from={draftFrom} /> : null}
              <EditsTray
                count={count}
                changes={changes}
                canUndo={canUndo}
                canRedo={canRedo}
                onUndo={undo}
                onRedo={redo}
                onSaveAsScenario={saveAs}
                onDiscard={discard}
                title={current ? `Changeset · ${current.label}` : 'Changeset'}
              />
              <SaveRun tenant={tenant} scenarioId={scenarioId} />
              <TourButton />
              <button
                type="button"
                className="gp-search"
                aria-keyshortcuts="Meta+K Control+K"
                title="Find any number (⌘K)"
                onClick={() => openPanel('commandPalette')}
              >
                <Icon paths={TOOL_ICONS.search} />
                <span>Find any number</span>
                <span className="gp-kbd" aria-hidden="true">
                  ⌘K
                </span>
              </button>
              <button
                type="button"
                className="gp-iconbtn"
                title="Switch light / dark"
                aria-label={`Theme ${THEME_LABEL[theme]}: switch to ${THEME_LABEL[nextTheme]}`}
                data-theme-toggle={theme}
                onClick={toggleTheme}
              >
                <Icon paths={TOOL_ICONS.sun} />
              </button>
              {/* NXT-05: the feedback form, prefilled; only when tier 2 names one. */}
              <FeedbackLink variant="icon" tenant={{ slug: tenant, name: tenantRow?.name }} />
            </div>
          </header>
          <div className="gp-content">
            {baselineEditor ? (
              <NoticeBanner>{`${baselineEditor.name} is editing the baseline`}</NoticeBanner>
            ) : null}
            {children}
          </div>
          {conflict ? (
            <ConflictCard
              title={conflictTitle(conflict)}
              items={conflictLines(conflict, bundle.data)}
              onKeepMine={() => queue.resolveConflict('mine')}
              onTakeTheirs={() => queue.resolveConflict('theirs')}
            />
          ) : null}
        </div>
      </div>
      <BoundFlightStrip hidden={module === 'cockpit'} />
      <TourHost module={module} />
    </BindProvider>
  );
}
