import { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  ApiError,
  TenantSlug,
  type TenantStatusResponse,
  type TenantStep,
} from '@glidepath/api-contract';
import { ComputeFlow } from '@glidepath/ui/compute';
import { GlassPanel } from '@glidepath/ui/glass';
import { BundleImport } from '../bundle';
import { dataKeys, useApiClient, useServerState, useTenants } from '../data';
import { brewClock } from './clock';
import { BREWING } from './copy';
import { PublicFrame } from './Frame';
import { openingScenario } from './resolve';

/** How often the status is asked while brewing (ms). A UI timing, not a business value. */
export const BREW_POLL_MS = 3000;
const SECOND_MS = 1000;
const SECONDS_PER_MINUTE = 60;

export interface BrewingProps {
  tenant: string;
  pollMs?: number;
  /** Clock in ms (tests pass a fake). */
  now?: () => number;
}

/** `m:ss` since `startedAt`, from the clock. A wall-clock label, not a business number. */
export function elapsedLabel(startedAt: string | null, nowMs: number): string {
  if (!startedAt) return '0:00';
  const total = Math.max(0, Math.floor((nowMs - Date.parse(startedAt)) / SECOND_MS));
  const m = Math.floor(total / SECONDS_PER_MINUTE);
  const s = total % SECONDS_PER_MINUTE;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * The time left until tier 2's `estimatedReadyAt`, from the clock: whole minutes rounded up, "under a minute" in the
 * last minute (and once the estimate has passed). Null without an estimate. A wall-clock label, not a business number.
 */
export function etaLabel(estimatedReadyAt: string | null, nowMs: number): string | null {
  if (!estimatedReadyAt) return null;
  const at = Date.parse(estimatedReadyAt);
  if (Number.isNaN(at)) return null;
  const leftMs = at - nowMs;
  if (leftMs < SECONDS_PER_MINUTE * SECOND_MS) return BREWING.underAMinute;
  return BREWING.minutesLeft(Math.ceil(leftMs / (SECONDS_PER_MINUTE * SECOND_MS)));
}

const ICON: Readonly<Record<TenantStep['state'], string | null>> = {
  pending: null,
  running: null,
  done: 'M5 12.5l4.5 4.5L19 7.5',
  failed: 'M12 7v6M12 16.5v.5',
};

function StepRow({ step }: { step: TenantStep }) {
  const d = ICON[step.state];
  return (
    <li
      className="gp-brew-step"
      data-step={step.key}
      data-state={step.state}
      aria-current={step.state === 'running' ? 'step' : undefined}
    >
      <span className="gp-brew-icon" aria-hidden="true">
        {d ? (
          <svg viewBox="0 0 24 24">
            <path d={d} />
          </svg>
        ) : null}
      </span>
      <span>{step.label}</span>
      <span className="gp-brew-state">{BREWING.stateLabel[step.state]}</span>
    </li>
  );
}

type Load =
  { kind: 'loading' } | { kind: 'ok'; status: TenantStatusResponse } | { kind: 'missing' };

/**
 * `/:tenant/brewing` (ONB-07): the tenant's model data is being drafted by tier 2 (`tenant.generate`).
 * Polls `GET /api/t/:tenant/status`, shows each step as tier 2 names it, the elapsed time and that a
 * mail follows; opens the Cockpit when `ready`. `failed` shows the step and tier 2's reason, and an
 * owner can retry.
 */
export default function Brewing({ tenant, pollMs = BREW_POLL_MS, now = Date.now }: BrewingProps) {
  const client = useApiClient();
  const serverState = useServerState();
  const navigate = useNavigate();
  const tenants = useTenants();
  const row = tenants.data?.tenants.find((t) => t.slug === tenant);
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [offline, setOffline] = useState(false);
  const [clock, setClock] = useState(now);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [openError, setOpenError] = useState(false);
  const [tick, setTick] = useState(0);
  const [importing, setImporting] = useState(false);
  const opened = useRef(false);

  // Poll the status while brewing (and once for any other state).
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      client
        .tenantStatus({ params: { tenant } })
        .then((status) => {
          if (!live) return;
          setOffline(false);
          setLoad({ kind: 'ok', status });
          if (status.status === 'brewing') timer = setTimeout(ask, pollMs);
        })
        .catch((e: unknown) => {
          if (!live) return;
          if (e instanceof ApiError && (e.status === 404 || e.status === 403))
            return setLoad({ kind: 'missing' });
          setOffline(true);
          timer = setTimeout(ask, pollMs);
        });
    };
    ask();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [client, tenant, pollMs, tick]);

  const status = load.kind === 'ok' ? load.status : null;
  const lifecycle = status?.status ?? null;

  // The elapsed clock ticks each second while brewing.
  useEffect(() => {
    if (lifecycle !== 'brewing') return;
    const id = setInterval(() => setClock(now()), SECOND_MS);
    return () => clearInterval(id);
  }, [lifecycle, now]);

  // Ready: refresh the tenant list (its badge and lifecycle) and open the Cockpit.
  useEffect(() => {
    if (lifecycle !== 'ready' || opened.current) return;
    opened.current = true;
    void (async () => {
      await Promise.all([
        serverState.invalidate(dataKeys.tenants()),
        serverState.invalidate(dataKeys.me()),
        serverState.invalidate(['t', tenant]),
      ]).catch(() => undefined);
      try {
        const scenario = await openingScenario(client, tenant);
        if (!scenario) return setOpenError(true);
        await navigate({
          to: '/$tenant/$scenario/$module',
          params: { tenant, scenario, module: 'cockpit' },
          replace: true,
        });
      } catch {
        setOpenError(true);
      }
    })();
  }, [lifecycle, client, tenant, navigate, serverState]);

  const retry = () => {
    setRetrying(true);
    setRetryError(null);
    client
      .tenantStatusRetry({ params: { tenant } })
      .then((s) => {
        setLoad({ kind: 'ok', status: s });
        setRetrying(false);
        setClock(now());
        void serverState.invalidate(dataKeys.tenants());
        setTick((n) => n + 1);
      })
      .catch((e: unknown) => {
        setRetrying(false);
        setRetryError(e instanceof ApiError ? e.problem.detail : BREWING.unreachable);
      });
  };

  const name = row?.name ?? null;
  const title =
    lifecycle === 'failed'
      ? BREWING.failedTitle
      : name
        ? BREWING.title(name)
        : BREWING.titleFallback;
  const failedStep = status?.error?.step
    ? (status.steps.find((s) => s.key === status.error?.step)?.label ?? status.error.step)
    : null;
  const owner = row?.role === 'owner';
  const eta = etaLabel(status?.estimatedReadyAt ?? null, clock);
  const timer = brewClock(status?.startedAt, status?.estimatedReadyAt, clock);
  const canImport = owner && (lifecycle === 'brewing' || lifecycle === 'failed');

  if (load.kind === 'missing') {
    return (
      <PublicFrame label={BREWING.label} className="gp-inv">
        <GlassPanel level={2} className="gp-inv-card">
          <p className="gp-note-x" role="alert">
            {BREWING.notFound}
          </p>
        </GlassPanel>
      </PublicFrame>
    );
  }

  return (
    <PublicFrame label={BREWING.label} className="gp-brew">
      <div className="gp-brew-hero" data-brewing={lifecycle ?? 'loading'}>
        <div className="gp-brew-orb" data-state={lifecycle ?? 'brewing'} aria-hidden="true">
          <svg viewBox="0 0 100 100">
            <circle className="gp-orb-track" cx="50" cy="50" r="46" />
            <circle className="gp-orb-ring" cx="50" cy="50" r="46" pathLength="300" />
            <circle className="gp-orb-ring2" cx="50" cy="50" r="38" pathLength="180" />
            <circle className="gp-orb-core" cx="50" cy="50" r="30" />
          </svg>
          {lifecycle === 'brewing' ? (
            <ComputeFlow active variant="field" className="gp-compute" />
          ) : null}
        </div>
        <h1>{title}</h1>
        {lifecycle === 'brewing' ? (
          <div className="gp-brew-timer" data-timer={timer.state} role="timer" aria-label={BREWING.timerLabel}>
            <span className="gp-brew-timer-main" data-timer-main="">
              {timer.state === 'over' ? `+${timer.main}` : (timer.main ?? timer.elapsed ?? '0:00')}
            </span>
            <span className="gp-brew-timer-k">
              {timer.state === 'left' ? BREWING.timerLeft : timer.state === 'over' ? BREWING.timerOver : BREWING.elapsed}
            </span>
            {timer.state !== 'none' && timer.elapsed !== null ? (
              <span className="gp-brew-timer-sub" data-elapsed="">
                {`${BREWING.elapsed} ${timer.elapsed}`}
              </span>
            ) : null}
          </div>
        ) : null}
        <div className="gp-brew-meta">
          <span
            className="gp-chip-x"
            data-tone={lifecycle === 'failed' ? 'warn' : lifecycle === 'ready' ? 'pos' : 'accent'}
          >
            <span className="gp-dot-x" aria-hidden="true" />
            {lifecycle === 'ready'
              ? BREWING.ready
              : lifecycle === 'failed'
                ? BREWING.failed
                : BREWING.label}
          </span>
          {lifecycle === 'brewing' && eta ? (
            <span className="gp-chip-x" data-eta="">
              {eta}
            </span>
          ) : null}
          {offline ? (
            <span className="gp-chip-x" data-tone="warn" role="status">
              {BREWING.unreachable}
            </span>
          ) : null}
        </div>
        {lifecycle === 'failed' && status ? (
          <div className="gp-brew-fail" role="alert" data-brew-failed="">
            {failedStep ? <h2>{BREWING.failedAt(failedStep)}</h2> : null}
            <p className="gp-note-x">{status.error?.message}</p>
            {owner ? (
              <div>
                <button
                  type="button"
                  className="gp-btn"
                  data-variant="primary"
                  disabled={retrying}
                  aria-busy={retrying || undefined}
                  onClick={retry}
                >
                  {retrying ? BREWING.retrying : BREWING.retry}
                </button>
              </div>
            ) : (
              <p className="gp-note-x">{BREWING.ownerOnly}</p>
            )}
            {retryError ? <p className="gp-alert-x">{retryError}</p> : null}
          </div>
        ) : lifecycle === 'ready' ? (
          <div role="status">
            {openError ? (
              <a className="gp-btn" data-variant="primary" href={`/${tenant}`}>
                {BREWING.open}
              </a>
            ) : (
              <p className="gp-note-x">{BREWING.opening}</p>
            )}
          </div>
        ) : (
          <>
            <p className="gp-note-x">{BREWING.sub}</p>
            <p className="gp-note-x" data-mail-note="">
              {BREWING.mail}
            </p>
          </>
        )}
        {canImport ? (
          <div>
            <button
              type="button"
              className="gp-btn"
              data-variant="ghost"
              aria-pressed={importing}
              onClick={() => setImporting((v) => !v)}
            >
              {importing ? BREWING.importBack : BREWING.importInstead}
            </button>
          </div>
        ) : null}
      </div>
      {canImport && importing ? (
        <GlassPanel
          level={1}
          as="section"
          className="gp-brew-steps"
          header={{ label: BREWING.importTitle }}
          expandable={false}
        >
          {/* After a real import tier 2 marks the tenant ready: ask the status now, the poll opens the Cockpit. */}
          <BundleImport tenant={TenantSlug.parse(tenant)} onImported={() => setTick((n) => n + 1)} />
        </GlassPanel>
      ) : (
        <GlassPanel
          level={1}
          as="section"
          className="gp-brew-steps"
          header={{ label: BREWING.steps }}
          expandable={false}
          loading={load.kind === 'loading'}
        >
          <ol aria-live="polite">
            {(status?.steps ?? []).map((s) => (
              <StepRow key={s.key} step={s} />
            ))}
          </ol>
        </GlassPanel>
      )}
    </PublicFrame>
  );
}
