/**
 * lazyWithRetry — wraps React.lazy() with one retry then a hard reload.
 *
 * Production deploys publish a new index.html plus new hashed chunk
 * filenames (e.g. `prefabHouseCatalog-C2Fkdxug.js`). A tab opened before
 * the deploy still holds the old index.html and tries to fetch chunks
 * that no longer exist, surfacing as:
 *
 *   TypeError: error loading dynamically imported module: .../assets/<name>-<hash>.js
 *
 * This helper retries the import once (handles transient CDN misses),
 * then triggers a single page reload using a sessionStorage flag so we
 * never reload-loop. After reload the browser fetches the new
 * index.html and the new chunk hashes.
 */
import { lazy, type ComponentType } from 'react';

const RELOAD_FLAG = 'lovable:chunk-reload';
const RELOAD_COOLDOWN_MS = 10_000;

function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /dynamically imported module|Failed to fetch dynamically imported module|Importing a module script failed/i.test(msg);
}

function shouldReload(): boolean {
  try {
    if (typeof sessionStorage === 'undefined') return true;
    const prev = sessionStorage.getItem(RELOAD_FLAG);
    const now = Date.now();
    if (prev) {
      const ts = Number(prev);
      if (Number.isFinite(ts) && now - ts < RELOAD_COOLDOWN_MS) return false;
    }
    sessionStorage.setItem(RELOAD_FLAG, String(now));
    return true;
  } catch { return true; }
}

/**
 * How long a route chunk may take before we stop waiting. A fetch on a
 * connection that died while the tab sat in the Brain for an hour (VPN,
 * sleeping Wi-Fi, NAT timeout) can hang with no error at all, which left
 * the page on the Suspense spinner forever. After this long we reload.
 */
export const CHUNK_IMPORT_TIMEOUT_MS = 15_000;

class ChunkTimeoutError extends Error {
  constructor() {
    super('Timed out loading dynamically imported module');
    this.name = 'ChunkTimeoutError';
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new ChunkTimeoutError()), ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}

function hardReload(): Promise<never> | null {
  if (!shouldReload() || typeof window === 'undefined') return null;
  try {
    // Cache-bust index.html so the browser fetches the new chunk map.
    const url = new URL(window.location.href);
    url.searchParams.set('_r', String(Date.now()));
    window.location.replace(url.toString());
    return new Promise<never>(() => { /* never resolves */ });
  } catch {
    try { window.location.reload(); } catch { /* noop */ }
  }
  return null;
}

/** The import with its retry, timeout and reload. Exposed for tests. */
/**
 * Set when a hung import reloaded the page. Kept for a while (not cleared
 * on boot), so a chunk that is merely slow reloads once and then is given
 * all the time it needs, instead of restarting the page every 15 s.
 */
const TIMEOUT_RELOAD_FLAG = 'lovable:chunk-timeout-reload';
const TIMEOUT_RELOAD_WINDOW_MS = 5 * 60_000;

function timeoutReloadUsed(): boolean {
  try {
    const ts = Number(sessionStorage.getItem(TIMEOUT_RELOAD_FLAG));
    return Number.isFinite(ts) && ts > 0 && Date.now() - ts < TIMEOUT_RELOAD_WINDOW_MS;
  } catch { return false; }
}

function markTimeoutReload(): void {
  try { sessionStorage.setItem(TIMEOUT_RELOAD_FLAG, String(Date.now())); } catch { /* noop */ }
}

export async function importWithRetry<M>(factory: () => Promise<M>): Promise<M> {
  const first = factory();
  try {
    // After one recovery reload, wait for a slow chunk without a deadline.
    if (timeoutReloadUsed()) return await first;
    return await withTimeout(first, CHUNK_IMPORT_TIMEOUT_MS);
  } catch (firstErr) {
    if (!isChunkLoadError(firstErr)) throw firstErr;
    let err = firstErr;
    // A hung import cannot be retried in place (the browser hands back
    // the same pending module), so go straight to a fresh page load.
    if (!(firstErr instanceof ChunkTimeoutError)) {
      await new Promise((r) => setTimeout(r, 350));
      try {
        return await withTimeout(factory(), CHUNK_IMPORT_TIMEOUT_MS);
      } catch (err2) {
        if (!isChunkLoadError(err2)) throw err2;
        err = err2;
      }
    }
    if (firstErr instanceof ChunkTimeoutError) {
      markTimeoutReload();
      const reloading = hardReload();
      if (reloading) return await reloading;
      // No reload allowed right now: keep waiting on the download itself.
      return await first;
    }
    const reloading = hardReload();
    if (reloading) return await reloading;
    throw err;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- as React.lazy: a page may take any props
export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
) {
  return lazy(() => importWithRetry(factory));
}

/** Call once on successful boot to clear the reload guard. */
export function clearChunkReloadFlag(): void {
  try { sessionStorage.removeItem(RELOAD_FLAG); } catch { /* noop */ }
}