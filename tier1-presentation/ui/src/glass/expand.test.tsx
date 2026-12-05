// @vitest-environment jsdom
import { useEffect, useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPortal } from 'react-dom';
import { CommandPalette } from '../overlays/palette';
import { TraceDrawer, overlayCss, type TraceContent } from '../overlays/drawer';
import { GlassPanel, GlassProvider, glassCss } from './index';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const LABEL = 'Net savings · CY27';

/** A child with local state and a mount counter: it must survive expand and collapse. */
let mounts = 0;
function Counter() {
  const [n, setN] = useState(0);
  useEffect(() => {
    mounts += 1;
  }, []);
  return (
    <button type="button" onClick={() => setN(n + 1)}>
      count {n}
    </button>
  );
}

function Panel({ expandable }: { expandable?: boolean }) {
  return (
    <GlassProvider frameSampling={false}>
      <main>
        <GlassPanel
          data-testid="panel"
          className="gp-x"
          expandable={expandable}
          header={{ label: LABEL, status: <span>chip</span> }}
        >
          <Counter />
          <a href="#more">more</a>
        </GlassPanel>
      </main>
    </GlassProvider>
  );
}

const expandBtn = () => screen.getByRole('button', { name: `Expand ${LABEL}` });
const dialog = () => screen.getByRole('dialog', { name: LABEL });
const press = (key: string, shiftKey = false) =>
  act(() => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key, shiftKey });
  });

describe('POP-01 GlassPanel expand: the header button', () => {
  it('a header shows a maximize button after the status area; the body stays a direct child', () => {
    render(<Panel />);
    const panel = screen.getByTestId('panel');
    const btn = expandBtn();
    expect(btn.getAttribute('type')).toBe('button');
    expect(btn.getAttribute('aria-haspopup')).toBe('dialog');
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(btn.previousElementSibling?.className).toBe('gp-panel-status');
    expect(btn.querySelector('.gp-icon')?.getAttribute('aria-hidden')).toBe('true');
    // no svg in a panel (UI-02: nothing that reads as a spinner): the glyph is CSS
    expect(panel.querySelector('svg')).toBeNull();
    expect(panel.querySelector(':scope > .gp-body')?.textContent).toContain('count 0');
    expect(panel.querySelector('.gp-panel-status')!.textContent).toBe('chip');
  });

  it('expandable={false} opts out; without a header there is no button', () => {
    render(<Panel expandable={false} />);
    expect(screen.queryByRole('button', { name: /expand/i })).toBeNull();
    cleanup();
    render(<GlassPanel>body</GlassPanel>);
    expect(screen.queryByRole('button', { name: /expand/i })).toBeNull();
  });

  it('a non-text label still names the button "Expand <label>"', () => {
    render(
      <GlassPanel header={{ label: <span>Bridge · FY27</span> }}>
        <p>body</p>
      </GlassPanel>,
    );
    expect(screen.getByRole('button', { name: 'Expand Bridge · FY27' })).toBeTruthy();
  });
});

describe('POP-01 GlassPanel expand: the full-screen overlay', () => {
  it('opens a modal level-3 dialog in a portal with the same children, not re-mounted', () => {
    mounts = 0;
    render(<Panel />);
    const panel = screen.getByTestId('panel');
    fireEvent.click(screen.getByRole('button', { name: 'count 0' }));
    expect(mounts).toBe(1);

    fireEvent.click(expandBtn());
    const d = dialog();
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(d.dataset.level).toBe('3');
    expect(d.classList.contains('gp-x')).toBe(true);
    expect(panel.contains(d)).toBe(false);
    expect(d.closest('.gp-expand-scrim')?.parentElement).toBe(document.body);
    // the header label is repeated as the title; the state of the child is kept
    expect(within(d).getByText(LABEL).id).toBe(d.getAttribute('aria-labelledby'));
    const counter = within(d).getByRole('button', { name: 'count 1' });
    expect(d.querySelector(':scope > .gp-body')?.contains(counter)).toBe(true);
    // only one copy of the children: the in-place panel keeps a placeholder
    expect(screen.getAllByRole('button', { name: /count/ })).toHaveLength(1);
    const ph = panel.querySelector(':scope > .gp-body')!;
    expect(ph.classList.contains('gp-body-ph')).toBe(true);
    expect(ph.getAttribute('aria-hidden')).toBe('true');
    expect(expandBtn().getAttribute('aria-expanded')).toBe('true');
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.click(counter);
    fireEvent.click(within(d).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(panel.querySelector(':scope > .gp-body')?.textContent).toContain('count 2');
    expect(panel.querySelector('.gp-body-ph')).toBeNull();
    expect(mounts).toBe(1);
    expect(document.body.style.overflow).toBe('');
  });

  it('Escape, the close button and a press on the backdrop close it; focus returns to the button', () => {
    render(<Panel />);
    // Escape
    fireEvent.click(expandBtn());
    expect(document.activeElement).toBe(within(dialog()).getByRole('button', { name: 'Close' }));
    press('Escape');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(expandBtn());
    // close button
    fireEvent.click(expandBtn());
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(expandBtn());
    // a press inside the panel keeps it open; a press on the backdrop closes it
    fireEvent.click(expandBtn());
    fireEvent.mouseDown(dialog());
    expect(screen.queryByRole('dialog')).not.toBeNull();
    fireEvent.mouseDown(screen.getByTestId('expand-scrim'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(expandBtn());
  });

  it('focus is trapped while open: Tab and Shift+Tab cycle inside, outside focus is pulled back', () => {
    render(<Panel />);
    fireEvent.click(expandBtn());
    const d = dialog();
    const close = within(d).getByRole('button', { name: 'Close' });
    const link = within(d).getByRole('link', { name: 'more' });
    link.focus();
    press('Tab');
    expect(document.activeElement).toBe(close);
    press('Tab', true);
    expect(document.activeElement).toBe(link);
    act(() => expandBtn().focus());
    expect(d.contains(document.activeElement)).toBe(true);
  });

  it('a layer opened on top keeps its focus and its Escape (palette, a popover portalled to the body)', () => {
    const { rerender } = render(<Panel />);
    fireEvent.click(expandBtn());
    // the palette (modal, its own trap) opens above the expanded panel
    rerender(
      <>
        <Panel />
        <CommandPalette open onOpenChange={() => {}} items={[]} onSelect={() => {}} />
      </>,
    );
    const q = screen.getByRole('combobox');
    expect(document.activeElement).toBe(q);
    act(() => q.focus());
    expect(document.activeElement).toBe(q);
    rerender(<Panel />);
    expect(screen.queryByRole('dialog', { name: LABEL })).not.toBeNull();
    // a popover in a body portal: its input keeps focus, Escape there is not ours
    const onEsc = vi.fn();
    function Pop() {
      return createPortal(
        <div role="dialog" aria-label="Edit" className="gp-pop">
          <input aria-label="value" onKeyDown={(e) => e.key === 'Escape' && onEsc()} />
        </div>,
        document.body,
      );
    }
    rerender(
      <>
        <Panel />
        <Pop />
      </>,
    );
    const input = screen.getByRole('textbox', { name: 'value' });
    act(() => input.focus());
    expect(document.activeElement).toBe(input);
    press('Escape');
    expect(onEsc).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: LABEL })).not.toBeNull();
  });

  it('unmounting while open puts nothing back on the page and unlocks the scroll', () => {
    const { unmount } = render(<Panel />);
    fireEvent.click(expandBtn());
    unmount();
    expect(document.querySelector('.gp-expand-scrim')).toBeNull();
    expect(document.body.style.overflow).toBe('');
  });

  it('passes axe while open', async () => {
    render(<Panel />);
    fireEvent.click(expandBtn());
    const res = await axe.run(document.body, { rules: { region: { enabled: false } } });
    expect(res.violations.map((v) => v.id)).toEqual([]);
  });
});

/** z-index of the top-level rule for `selector` in a one-rule-per-line stylesheet. */
const zIndexOf = (css: string, selector: string): number => {
  for (const line of css.split('\n')) {
    const m = /^([^{}@]+)\{([^{}]*)\}$/.exec(line);
    if (m && m[1]!.trim() === selector) return Number(/z-index:\s*(\d+)/.exec(m[2]!)?.[1] ?? NaN);
  }
  return NaN;
};

describe('UAT-6 a number pressed in the full-screen view opens its trace on top', () => {
  const trace: TraceContent = { title: 'In-year saving', value: '$23.5M', nodeId: 'lev.iy', formula: 'run-rate × ramp' };

  /** A shell with its own stacking context (as the app's `.gp-app`, z-index 1) holding the panel and the drawer. */
  function Shell() {
    const [open, setOpen] = useState(false);
    return (
      <GlassProvider frameSampling={false}>
        <div className="gp-app" style={{ position: 'relative', zIndex: 1 }}>
          <GlassPanel header={{ label: LABEL }}>
            <button type="button" data-node="lev.iy" onClick={() => setOpen(true)}>
              $23.5M
            </button>
          </GlassPanel>
          <TraceDrawer content={open ? trace : null} onClose={() => setOpen(false)} />
        </div>
      </GlassProvider>
    );
  }

  it('the drawer is portalled to the body, after the full-screen scrim and above it, outside the shell', () => {
    render(<Shell />);
    fireEvent.click(screen.getByRole('button', { name: `Expand ${LABEL}` }));
    const scrim = screen.getByTestId('expand-scrim');
    fireEvent.click(within(scrim).getByRole('button', { name: '$23.5M' }));
    const drawer = screen.getByRole('dialog', { name: /Trace · In-year saving/ });
    expect(drawer.parentElement).toBe(document.body);
    expect(drawer.closest('.gp-app')).toBeNull();
    // later in the body than the scrim, and a higher z-index: painted on top of the full-screen view
    expect(scrim.compareDocumentPosition(drawer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(zIndexOf(overlayCss, '.gp-drawer')).toBeGreaterThan(zIndexOf(glassCss, '.gp-expand-scrim'));
    // the full-screen view stays open under it, and the drawer's Escape closes the drawer only
    fireEvent.keyDown(drawer, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: /Trace/ })?.getAttribute('data-state') ?? 'closed').toBe('closed');
    expect(screen.getByTestId('expand-scrim')).toBeTruthy();
  });
});

describe('POP-01 GlassPanel expand: charts re-measure at the new size', () => {
  /** A chart that sizes itself from a ResizeObserver on its own element. */
  function Chart() {
    const ref = useRef<HTMLDivElement>(null);
    const [w, setW] = useState(0);
    useEffect(() => {
      const el = ref.current!;
      const ro = new ResizeObserver(() => setW(el.clientWidth));
      ro.observe(el);
      return () => ro.disconnect();
    }, []);
    return (
      <div ref={ref} data-testid="chart">
        width {w}
      </div>
    );
  }

  it('the observed node is the same before and after; the observer reports the new size', () => {
    const callbacks: Array<() => void> = [];
    const observed: Element[] = [];
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          callbacks.push(cb);
        }
        observe(el: Element) {
          observed.push(el);
        }
        disconnect = disconnect;
      },
    );
    // the drawn width follows where the chart is: wide inside the full-screen dialog
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
      return this.closest('[role="dialog"]') ? 1600 : 400;
    });
    const fire = () => act(() => callbacks.forEach((cb) => cb()));
    const onResize = vi.fn();
    window.addEventListener('resize', onResize);
    try {
      render(
        <GlassPanel header={{ label: 'Bridge' }}>
          <Chart />
        </GlassPanel>,
      );
      fire();
      const chart = screen.getByTestId('chart');
      expect(chart.textContent).toBe('width 400');

      fireEvent.click(screen.getByRole('button', { name: 'Expand Bridge' }));
      expect(onResize).toHaveBeenCalledTimes(1);
      fire();
      expect(screen.getByTestId('chart')).toBe(chart);
      expect(within(screen.getByRole('dialog')).getByTestId('chart').textContent).toBe(
        'width 1600',
      );

      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(onResize).toHaveBeenCalledTimes(2);
      fire();
      expect(screen.getByTestId('chart')).toBe(chart);
      expect(chart.textContent).toBe('width 400');
      expect(observed).toEqual([chart]);
      expect(disconnect).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('resize', onResize);
    }
  });
});

describe('POP-01 GlassPanel expand: styles', () => {
  const block = (sel: string) => {
    const i = glassCss.indexOf(`${sel} {`);
    return i < 0 ? '' : glassCss.slice(i, glassCss.indexOf('}', i) + 1);
  };

  it('the overlay fills the viewport with internal scroll, under the drawer, palette and tooltips', () => {
    expect(block('.gp-expand-scrim')).toContain('position: fixed; inset: 0; z-index: 60;');
    expect(block('.gp-panel.gp-expand')).toContain('height: 100%');
    expect(block('.gp-panel.gp-expand > .gp-body')).toContain('overflow: auto');
    expect(block('.gp-panel.gp-expand > .gp-body')).toContain('min-height: 0');
  });

  it('reduced motion switches off the open animation', () => {
    expect(glassCss).toContain(
      '@media (prefers-reduced-motion: reduce) {\n  .gp-panel.gp-expand { animation: none; }\n}',
    );
  });

  it('tokens only: no raw px and no literal colours in the expand rules', () => {
    const css = ['.gp-expand-btn', '.gp-expand-btn:hover', '.gp-icon', '.gp-expand-scrim']
      .concat(['.gp-panel.gp-expand', '.gp-panel.gp-expand > .gp-body'])
      .map(block)
      .join('\n');
    expect(css.length).toBeGreaterThan(0);
    expect(css).not.toMatch(/\d+px/);
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});
