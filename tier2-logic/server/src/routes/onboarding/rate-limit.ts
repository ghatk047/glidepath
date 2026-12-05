import type { Context } from 'hono';

/**
 * A small in-process rate limiter (TEN-03 open sign-up: industry detect for signed-out visitors). Fixed windows per
 * key, a bounded number of keys (expired windows are dropped first, then the oldest), and an injected clock. One per
 * app instance: it limits what one server process answers, which is what the keyword lookup costs.
 */

/** Signed-out detect requests one address may make per window. Operational limits, like the health probe timeout. */
export const DETECT_SIGNED_OUT_MAX = 20;
export const DETECT_SIGNED_OUT_WINDOW_MS = 60_000;
/** Addresses tracked at once. */
export const RATE_LIMIT_MAX_KEYS = 10_000;

export interface RateLimiterOptions {
  readonly max: number;
  readonly windowMs: number;
  readonly maxKeys?: number;
  readonly now?: () => number;
}

export interface RateLimiter {
  /** Counts one request of `key`: 0 when allowed, else the seconds until its window ends. */
  take(key: string): number;
  /** Keys held (tests). */
  readonly size: number;
}

export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  const now = options.now ?? (() => Date.now());
  const maxKeys = options.maxKeys ?? RATE_LIMIT_MAX_KEYS;
  const windows = new Map<string, { start: number; count: number }>();

  function prune(at: number): void {
    for (const [k, w] of windows) if (at - w.start >= options.windowMs) windows.delete(k);
    while (windows.size >= maxKeys) {
      const oldest = windows.keys().next().value;
      if (oldest === undefined) break;
      windows.delete(oldest);
    }
  }

  return {
    take(key) {
      const at = now();
      let w = windows.get(key);
      if (w === undefined || at - w.start >= options.windowMs) {
        if (w !== undefined) windows.delete(key);
        if (windows.size >= maxKeys) prune(at);
        w = { start: at, count: 0 };
        windows.set(key, w);
      }
      if (w.count >= options.max) return Math.max(1, Math.ceil((w.start + options.windowMs - at) / 1000));
      w.count += 1;
      return 0;
    },
    get size() {
      return windows.size;
    },
  };
}

/**
 * The caller's address as the edge saw it: Cloudflare's `CF-Connecting-IP`, else the last `X-Forwarded-For` entry
 * (the one the proxy in front of tier 2 added), else `X-Real-IP`; `unknown` when none is there (every such caller
 * then shares one window).
 */
export function clientAddress(c: Context): string {
  const cf = c.req.header('cf-connecting-ip')?.trim();
  if (cf) return cf;
  const xff = c.req.header('x-forwarded-for');
  const last = xff?.split(',').map((s) => s.trim()).filter((s) => s !== '').at(-1);
  if (last) return last;
  return c.req.header('x-real-ip')?.trim() || 'unknown';
}
