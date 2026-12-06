import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { GlassPanel } from '../glass';
import { ShellStyles } from './ShellStyles';

export interface ScenarioOption {
  id: string;
  /** Short letter shown on its own on a phone (R, A, B, C, D). */
  letter: string;
  name: string;
}
/** A Custom or Path scenario, listed in the overflow menu. */
export interface ScenarioMenuItem {
  id: string;
  name: string;
  /** Initials of whose scenario it is (MUS-02); shown beside the name. Text only. */
  owner?: string;
  /** Initials of the people on it now (MUS-01 presence). */
  here?: readonly string[];
}

export interface ScenarioBarProps {
  scenarios: readonly ScenarioOption[];
  /** id of the current scenario: a preset, a custom or a path. */
  current: string;
  /** Shared scenarios (MUS-02: the group is titled "Shared"). */
  customs?: readonly ScenarioMenuItem[];
  /** My personal drafts, listed first; each has a Publish action when `onPublish` is given. */
  drafts?: readonly ScenarioMenuItem[];
  /** Other people's drafts (read-only: an edit forks them into mine). */
  others?: readonly ScenarioMenuItem[];
  paths?: readonly ScenarioMenuItem[];
  onSelect: (id: string) => void;
  /** Publish my draft (turns it into a shared scenario). */
  onPublish?: (id: string) => void;
  /** Accessible name of the group. */
  label?: string;
}

const MENU_ITEMS = '[role="menuitemradio"], [role="menuitem"]';

/**
 * Scenario bar (#2): segmented letters + names (letters only on a phone), pressed = glass-3.
 * Custom and Path scenarios live in an overflow menu. Presentational: no scenario logic.
 */
export function ScenarioBar({
  scenarios,
  current,
  customs = [],
  drafts = [],
  others = [],
  paths = [],
  onSelect,
  onPublish,
  label = 'Scenario',
}: ScenarioBarProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const hasMore = customs.length + drafts.length + others.length + paths.length > 0;
  const more = [...drafts, ...customs, ...others, ...paths].find((s) => s.id === current);

  const items = () =>
    Array.from(wrapRef.current?.querySelectorAll<HTMLButtonElement>(MENU_ITEMS) ?? []);

  // focus the checked (else first) item on open; close on an outside press
  useEffect(() => {
    if (!open) return;
    const list = items();
    (list.find((b) => b.getAttribute('aria-checked') === 'true') ?? list[0])?.focus();
    const outside = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };
  const choose = (id: string) => {
    onSelect(id);
    close(true);
  };

  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const go = (n: number) => {
      e.preventDefault();
      list[(n + list.length) % list.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(list.length - 1);
    else if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    } else if (e.key === 'Tab') setOpen(false);
  };

  const onTriggerKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' && !open) {
      e.preventDefault();
      setOpen(true);
    }
  };

  const group = (
    key: string,
    heading: string,
    list: readonly ScenarioMenuItem[],
    publishable = false,
  ) =>
    list.length > 0 && (
      <div className="gp-menu-group" role="group" aria-label={heading} key={key}>
        <span className="gp-menu-label" aria-hidden="true">
          {heading}
        </span>
        {list.map((s) => (
          <div className="gp-menu-row" key={s.id}>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={s.id === current}
              tabIndex={-1}
              data-scenario={s.id}
              onClick={() => choose(s.id)}
            >
              <span className="gp-menu-name">{s.name}</span>
              {s.owner || (s.here && s.here.length > 0) ? (
                <span className="gp-menu-meta">
                  {s.owner ? (
                    <span className="gp-menu-owner" data-testid="scenario-owner">
                      {s.owner}
                    </span>
                  ) : null}
                  {s.here && s.here.length > 0 ? (
                    <span className="gp-menu-here" aria-label={`Here now: ${s.here.join(', ')}`}>
                      {s.here.join(' ')}
                    </span>
                  ) : null}
                </span>
              ) : null}
            </button>
            {publishable && onPublish ? (
              <button
                type="button"
                role="menuitem"
                className="gp-menu-publish"
                tabIndex={-1}
                aria-label={`Publish ${s.name}`}
                onClick={() => {
                  onPublish(s.id);
                  close(true);
                }}
              >
                Publish
              </button>
            ) : null}
          </div>
        ))}
      </div>
    );

  return (
    <ShellStyles>
      <div className="gp-seg-wrap" ref={wrapRef}>
        <div className="gp-seg" role="group" aria-label={label}>
          {scenarios.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={s.id === current}
              data-scenario={s.id}
              onClick={() => onSelect(s.id)}
            >
              <span className="gp-seg-k">{s.letter}</span>
              <span className="gp-seg-t">{s.name}</span>
            </button>
          ))}
          {hasMore && (
            <button
              ref={triggerRef}
              type="button"
              aria-haspopup="menu"
              aria-expanded={open}
              aria-controls={open ? menuId : undefined}
              aria-label={more ? `More scenarios, ${more.name} selected` : 'More scenarios'}
              data-active={more ? 'true' : undefined}
              onClick={() => setOpen((o) => !o)}
              onKeyDown={onTriggerKey}
            >
              <span aria-hidden="true">…</span>
              {more && (
                <span className="gp-seg-more-name" aria-hidden="true">
                  {more.name}
                </span>
              )}
            </button>
          )}
        </div>
        {open && (
          <div className="gp-menu-pop" onKeyDown={onMenuKey}>
            <GlassPanel level={3} as="div" padding="tight">
              <div id={menuId} className="gp-menu" role="menu" aria-label="More scenarios">
                {group('drafts', 'My drafts', drafts, true)}
                {group('customs', 'Shared', customs)}
                {group('others', "Others' drafts", others)}
                {group('paths', 'Paths', paths)}
              </div>
            </GlassPanel>
          </div>
        )}
      </div>
    </ShellStyles>
  );
}

export interface DraftChipProps {
  /** Name of the scenario the draft was made from ("Balanced"). */
  from?: string | undefined;
}

/** "Your draft · from Balanced": shown where the scenario name is, when the scenario on screen is my draft (MUS-02). */
export function DraftChip({ from }: DraftChipProps) {
  return (
    <ShellStyles>
      <span className="gp-draft-chip" data-testid="draft-chip">
        {from ? `Your draft · from ${from}` : 'Your draft'}
      </span>
    </ShellStyles>
  );
}
