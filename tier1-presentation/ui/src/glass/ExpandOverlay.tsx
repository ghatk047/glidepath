import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useGlassBlur, useGlassQuality } from './GlassProvider';

export interface ExpandOverlayProps {
  /** The panel's header label, repeated as the dialog title. */
  label: ReactNode;
  labelAs: 'h2' | 'h3' | 'h4' | 'span';
  /** The panel's own class names, so `.x > .gp-body` rules still match the moved body. */
  className: string | undefined;
  /** Callback ref for the overlay panel: GlassPanel moves its `.gp-body` in (and back on null). */
  adopt: (slot: HTMLElement | null) => void;
  onClose: () => void;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const focusables = (root: HTMLElement): HTMLElement[] =>
  [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest('[hidden]'));
/** Layers that may open above the full-screen view and keep their own focus and keys. */
const OTHER_LAYER = '[role="dialog"], [role="tooltip"], [role="listbox"], [role="menu"], .gp-pop, .gp-drawer, .gp-tip, .gp-scrim, .gp-tray';

/**
 * Full-screen view of a GlassPanel (POP-01): a glass level-3 dialog in a portal on the body,
 * filling the viewport with internal scroll. The header label is repeated with a close button;
 * Escape, the button and a press on the backdrop close it; focus is trapped while open and the
 * page under it does not scroll. The body itself is GlassPanel's own `.gp-body`, moved in by
 * `adopt`, so the children are not re-mounted.
 */
export function ExpandOverlay({ label, labelAs, className, adopt, onClose }: ExpandOverlayProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const blurred = useGlassBlur(3);
  const quality = useGlassQuality();
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  // Focus trap and Escape. Unlike the palette's useDialog, keys and focus that belong to another
  // layer opened on top (an edit popover, the trace drawer, a tooltip, the palette) are left to
  // that layer: its Escape closes it, not the full-screen view, and its focus is not pulled back.
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    root.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    const mine = (t: EventTarget | null) => t instanceof Node && root.contains(t);
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !mine(e.target)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = focusables(root);
      const head = items[0];
      const tail = items[items.length - 1];
      if (!head || !tail) return e.preventDefault();
      if (e.shiftKey && document.activeElement === head) {
        e.preventDefault();
        tail.focus();
      } else if (!e.shiftKey && document.activeElement === tail) {
        e.preventDefault();
        head.focus();
      }
    };
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target;
      if (mine(t) || (t instanceof Element && t.closest(OTHER_LAYER))) return;
      (focusables(root)[0] ?? root).focus();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, []);

  // scroll lock: the page under the overlay stays put
  useEffect(() => {
    const body = document.body;
    const prev = body.style.overflow;
    body.style.overflow = 'hidden';
    return () => {
      body.style.overflow = prev;
    };
  }, []);

  const Title = labelAs;
  const cls = ['gp-panel', 'gp-expand', className].filter(Boolean).join(' ');
  return createPortal(
    <div
      ref={ref}
      className="gp-expand-scrim"
      data-testid="expand-scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={adopt}
        className={cls}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-level={3}
        data-blur={blurred ? 'on' : 'off'}
        data-quality={quality}
        data-pad="panel"
      >
        <header className="gp-panel-h">
          <Title id={titleId} className="gp-label">
            {label}
          </Title>
          <button
            type="button"
            className="gp-expand-btn"
            aria-label="Close"
            data-autofocus
            onClick={onClose}
          >
            <span className="gp-icon" data-icon="close" aria-hidden="true" />
          </button>
        </header>
      </div>
    </div>,
    document.body,
  );
}
