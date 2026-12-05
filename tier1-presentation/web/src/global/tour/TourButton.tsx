import { Icon, TOOL_ICONS } from '../shell/modules';
import { tourStore, useTour } from './store';

const css = [
  '.gp-tour-btn { position: relative; white-space: nowrap; }',
  // laptop width: the label alone, so the top bar keeps the title on one line
  '@media (max-width: 90em) { .gp-tour-btn > svg { display: none; } }',
  '.gp-tour-btn[data-tour-seen] .gp-tour-dot { display: none; }',
  '.gp-tour-btn:not([data-tour-seen]) { border-color: var(--accent); color: var(--ink); }',
  '.gp-tour-btn:not([data-tour-seen]) svg { color: var(--accent); }',
  '.gp-tour-dot { position: absolute; top: 0.25rem; right: 0.25rem; width: 0.4rem; height: 0.4rem; border-radius: var(--radius-pill); background: var(--accent); box-shadow: none; }',
  '@media (max-width: 40rem) { .gp-tour-btn > span:not(.gp-tour-dot) { display: none; } }',
].join('\n');

/**
 * Top-bar entry (WIZ-10 mounts it before "Find any number"). "Start here" (UIX-04) always opens
 * step 1 of the eight-step quick track; its first and last cards offer the full tour.
 */
export function TourButton() {
  const seen = useTour((s) => s.seen);
  return (
    <>
      <style href="glidepath-tour-button" precedence="glidepath">
        {css}
      </style>
      <button
        type="button"
        className="gp-search gp-tour-btn"
        aria-label="Start here: the five-minute walkthrough"
        data-tour-button=""
        data-tour-seen={seen ? '' : undefined}
        onClick={() => tourStore.getState().startQuick()}
      >
        <Icon paths={TOOL_ICONS.tour} />
        <span>Start here</span>
        <span className="gp-tour-dot" aria-hidden="true" />
      </button>
    </>
  );
}
