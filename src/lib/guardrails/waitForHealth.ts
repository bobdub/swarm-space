/**
 * Waits until the browser's health score reaches a level. The one recovery
 * watcher, shared by the loading chain and everything that follows its rules.
 */
import { getBrowserQScore } from './browserHealth';

/** A score that had dropped must hold this long before work goes on. */
export const RESUME_STABLE_MS = 2500;
const RECOVERY_POLL_MS = 500;

export type HealthWait = 'healthy' | 'timeout' | 'aborted';

export interface HealthWaitOptions {
  /** Go on anyway after this long. Leave out to wait as long as it takes. */
  maxWaitMs?: number;
  signal?: AbortSignal;
}

/**
 * Resolves at once while the score is high enough. The score is polled,
 * because the bus only reports level changes and a score can recover inside
 * one level without sending any.
 */
export function waitForHealth(needed: () => number, opts: HealthWaitOptions = {}): Promise<HealthWait> {
  const { maxWaitMs, signal } = opts;
  if (signal?.aborted) return Promise.resolve('aborted');
  if (getBrowserQScore() >= needed()) return Promise.resolve('healthy');
  if (maxWaitMs !== undefined && maxWaitMs <= 0) return Promise.resolve('timeout');

  return new Promise<HealthWait>((resolve) => {
    const startedAt = Date.now();
    let stableSince = 0;
    const finish = (result: HealthWait) => {
      clearInterval(poll);
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };
    const onAbort = () => finish('aborted');
    const poll = setInterval(() => {
      const now = Date.now();
      if (getBrowserQScore() >= needed()) {
        if (stableSince === 0) stableSince = now;
        if (now - stableSince >= RESUME_STABLE_MS) { finish('healthy'); return; }
      } else {
        stableSince = 0;
      }
      if (maxWaitMs !== undefined && now - startedAt >= maxWaitMs) finish('timeout');
    }, RECOVERY_POLL_MS);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
