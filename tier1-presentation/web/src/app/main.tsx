import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from '@tanstack/react-router';
import '@glidepath/ui/tokens.css';
import { reducedMotionCss } from '@glidepath/ui/motion';
import './fonts.css';
import './app.css';
import { schedulePreload } from './modules';
import { createAppRouter } from './router';

/**
 * A deploy replaces the hashed chunks, so a tab opened before it can ask for a file that no longer exists. Reload once
 * (guarded, so a real outage cannot loop) to pick up the new index.html and its chunks.
 */
const RELOAD_KEY = 'glidepath-chunk-reload';
const reloadOnce = () => {
  const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
  if (Date.now() - last < 10_000) return false;
  sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  window.location.reload();
  return true;
};
window.addEventListener('vite:preloadError', (e) => {
  if (reloadOnce()) e.preventDefault();
});
window.addEventListener('unhandledrejection', (e) => {
  const msg = String((e.reason as { message?: string } | undefined)?.message ?? e.reason);
  if (/dynamically imported module|Importing a module script failed|Loading chunk/i.test(msg)) reloadOnce();
});

const router = createAppRouter();

const style = document.createElement('style');
style.textContent = reducedMotionCss;
document.head.append(style);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);

// Cockpit, Levers and Path are fetched once the first screen has painted (07 §5).
schedulePreload();
