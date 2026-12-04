import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import type { GlassLevel } from './budget';
import { ExpandOverlay } from './ExpandOverlay';
import { useGlassBlur, useGlassQuality } from './GlassProvider';
import type { Span } from './layout';
import { PanelSkeleton } from './Skeleton';

export interface GlassPanelHeader {
  /** Small mono noun, e.g. "Net savings · CY27". Names the panel region. */
  label: ReactNode;
  /** Right-hand status chip area: status chip, job progress, error or stale chip, actions. */
  status?: ReactNode;
  /** Element for the label. Default h2. */
  labelAs?: 'h2' | 'h3' | 'h4' | 'span';
}

export interface GlassPanelProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  /**
   * Glass level (moodboard glass recipe): 1 = panel (glass-2 → glass), 2 = raised surface
   * (glass-3 → glass-2), 3 = overlay such as popover, palette, drawer, tooltip (glass-3).
   */
  level?: GlassLevel;
  header?: GlassPanelHeader;
  /** Grid columns at desktop width (see Grid). */
  span?: Span;
  /** Panel padding: panel tokens (22/24), tight (16/18) or none. */
  padding?: 'panel' | 'tight' | 'none';
  /** Loading: header stays, body shows skeletons at 40%, aria-busy is set. Never a spinner. */
  loading?: boolean;
  /** Skeleton layout to show while loading (default: hero + two lines). */
  skeleton?: ReactNode;
  /**
   * Maximize button in the header that shows the same body full screen (POP-01). Default true
   * when there is a header; false opts out (overlays, trays). Without a header it is ignored.
   */
  expandable?: boolean;
  as?: 'section' | 'div' | 'article' | 'aside';
  children?: ReactNode;
}

export function GlassPanel({
  level = 1,
  header,
  span,
  padding = 'panel',
  loading = false,
  skeleton,
  expandable,
  as: Tag = 'section',
  className,
  children,
  ...rest
}: GlassPanelProps) {
  const blurred = useGlassBlur(level);
  const quality = useGlassQuality();
  const labelId = useId();
  const expandTextId = useId();
  // numbers fade in once evaluated: reveal only on a loading -> loaded transition
  const [prevLoading, setPrevLoading] = useState(loading);
  const [reveal, setReveal] = useState(false);
  if (prevLoading !== loading) {
    setPrevLoading(loading);
    setReveal(prevLoading && !loading);
  }

  const canExpand = !!header && expandable !== false;
  const [expanded, setExpanded] = useState(false);
  const open = canExpand && expanded;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setExpanded(false), []);

  // An expandable panel renders its children through a portal into `host`, a `.gp-body` element
  // that GlassPanel places itself: right after the header in place, or inside the overlay while
  // open (a placeholder of the same height keeps the in-place layout). The portal container never
  // changes, so the children keep their state, hooks and observers, and React events still reach
  // them wherever the node sits. Closed, the DOM is the same as a plain panel's.
  const [dom] = useState(() => {
    if (typeof document === 'undefined') return null;
    const host = document.createElement('div');
    host.className = 'gp-body';
    const placeholder = document.createElement('div');
    placeholder.className = 'gp-body gp-body-ph';
    placeholder.setAttribute('aria-hidden', 'true');
    return { host, placeholder };
  });
  const portalled = canExpand && dom !== null;
  // header ref: the host goes right after the header, before any child effect measures it
  const placeHost = useCallback(
    (h: HTMLElement | null) => {
      if (!dom) return;
      if (h) h.after(dom.host);
      else dom.host.remove();
    },
    [dom],
  );
  const restore = useCallback(() => {
    if (dom?.placeholder.parentNode) dom.placeholder.replaceWith(dom.host);
  }, [dom]);
  const adopt = useCallback(
    (slot: HTMLElement | null) => {
      if (!slot) return restore();
      if (!dom || dom.host.parentNode === slot) return;
      dom.placeholder.style.height = `${dom.host.offsetHeight}px`;
      dom.host.replaceWith(dom.placeholder);
      slot.appendChild(dom.host);
    },
    [dom, restore],
  );
  // close (or the panel unmounting while open) puts the body back in place
  useLayoutEffect(() => {
    if (!open) restore();
    return restore;
  }, [open, restore]);
  useLayoutEffect(() => {
    dom?.host.toggleAttribute('data-reveal', reveal);
  }, [dom, reveal]);
  // after a move, charts that listen to the window (not a ResizeObserver) re-measure at the new
  // size; on close focus returns to the maximize button (Safari never focused it on click)
  const moved = useRef(false);
  useLayoutEffect(() => {
    if (!moved.current && !open) return;
    moved.current = true;
    if (!open) buttonRef.current?.focus();
    window.dispatchEvent(new Event('resize'));
  }, [open]);

  const body = loading ? (skeleton ?? <PanelSkeleton />) : children;
  const cls = ['gp-panel', span ? `gp-span-${span}` : null, className].filter(Boolean).join(' ');
  const Label = header?.labelAs ?? 'h2';
  const textLabel =
    typeof header?.label === 'string' || typeof header?.label === 'number'
      ? `Expand ${header.label}`
      : null;

  return (
    <Tag
      {...rest}
      className={cls}
      data-level={level}
      data-blur={blurred ? 'on' : 'off'}
      data-quality={quality}
      data-pad={padding}
      aria-busy={loading || undefined}
      aria-labelledby={header ? labelId : rest['aria-labelledby']}
    >
      {header && (
        <header className="gp-panel-h" ref={portalled ? placeHost : undefined}>
          <Label id={labelId} className="gp-label">
            {header.label}
          </Label>
          <div className="gp-panel-status" aria-live="polite">
            {header.status}
          </div>
          {canExpand && (
            <button
              ref={buttonRef}
              type="button"
              className="gp-expand-btn"
              aria-label={textLabel ?? undefined}
              aria-labelledby={textLabel ? undefined : `${expandTextId} ${labelId}`}
              aria-haspopup="dialog"
              aria-expanded={open}
              onClick={() => setExpanded(true)}
            >
              {!textLabel && (
                <span id={expandTextId} hidden>
                  Expand
                </span>
              )}
              <span className="gp-icon" data-icon="expand" aria-hidden="true" />
            </button>
          )}
        </header>
      )}
      {portalled && dom ? (
        createPortal(body, dom.host)
      ) : (
        <div className="gp-body" data-reveal={reveal || undefined}>
          {body}
        </div>
      )}
      {open && header && (
        <ExpandOverlay
          label={header.label}
          labelAs={Label}
          className={className}
          adopt={adopt}
          onClose={close}
        />
      )}
    </Tag>
  );
}
