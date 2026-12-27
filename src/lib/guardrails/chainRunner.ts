/**
 * Chain runner — walks the user's loading chain, pausing before any step
 * whose minQScore isn't currently met. Resumes automatically when the
 * browser QScore recovers.
 */

import { emitGuardrails, subscribeGuardrails } from './bus';
import { getBrowserQScore, startBrowserHealth, whenHealthMeasured } from './browserHealth';
import { getLoadingPoint, listLoadingPoints, registerDefaultPoints } from './loadingChain';
import { effectiveChainOrder, getLoadingChainConfig } from './config';
import { neededQ } from './neededQ';
import { recordChainSample } from './deviceProfile';
import { waitForHealth } from './waitForHealth';
import { startGovernor } from './governor';

let running = false;
/** The step the chain is waiting to start, and how to let it go early. */
let waiting: { id: string; release: AbortController } | null = null;
/** Every point starts once per page load, whoever asks for it first. */
const starts = new Map<string, Promise<void>>();
const finished = new Set<string>();

function scheduleIdle(fn: () => void): void {
  const g = globalThis as typeof globalThis & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
  if (typeof g.requestIdleCallback === 'function') {
    g.requestIdleCallback(fn, { timeout: 1500 });
  } else {
    setTimeout(fn, 200);
  }
}

/**
 * Start one point now, or join the start already under way. The chain calls
 * this in order; the Brain calls it when it can't wait any longer.
 */
export function runPoint(id: string): Promise<void> {
  const already = starts.get(id);
  if (already) return already;
  registerDefaultPoints();
  const point = getLoadingPoint(id);
  if (!point) return Promise.resolve();

  const start = (async () => {
    emitGuardrails({ type: 'chain-step', id, state: 'starting', at: Date.now() });
    try {
      await point.start();
      finished.add(id);
      emitGuardrails({ type: 'chain-step', id, state: 'done', at: Date.now() });
    } catch (err) {
      finished.add(id);
      emitGuardrails({
        type: 'chain-step',
        id,
        state: 'error',
        at: Date.now(),
        error: err instanceof Error ? err.message : String(err),
      });
    }
  })();
  starts.set(id, start);
  // Someone else started the step the chain was holding back: move on.
  if (waiting?.id === id) waiting.release.abort();
  return start;
}

/** True once a point has started and finished (or failed) on this page load. */
export function isPointFinished(id: string): boolean { return finished.has(id); }

/** Resolves when a point has finished, whenever the chain gets to it. */
export function whenPointFinished(id: string, signal?: AbortSignal): Promise<void> {
  if (finished.has(id) || signal?.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = () => {
      unsub();
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const unsub = subscribeGuardrails((evt) => {
      if (evt.type === 'chain-step' && evt.id === id && evt.state !== 'starting') done();
    });
    signal?.addEventListener('abort', done, { once: true });
  });
}

export async function startChain(): Promise<void> {
  if (running) return;
  running = true;
  startBrowserHealth();
  startGovernor();

  // Register defaults once. Idempotent.
  registerDefaultPoints();

  const cfg = getLoadingChainConfig();
  for (const id of effectiveChainOrder(cfg.order, listLoadingPoints())) {
    const point = getLoadingPoint(id);
    if (!point) continue;

    if (cfg.adaptive && !point.essential && !starts.has(id)) {
      await whenHealthMeasured();
      const need = neededQ(point, cfg);
      const q = getBrowserQScore();
      if (q < need) {
        const release = new AbortController();
        waiting = { id, release };
        emitGuardrails({ type: 'chain-paused', reason: `${point.label} needs Q≥${need.toFixed(2)} (Q=${q.toFixed(2)})`, at: Date.now() });
        recordChainSample({ pausedAt: id, qScore: q });
        await waitForHealth(() => neededQ(point, cfg), { signal: release.signal });
        waiting = null;
        emitGuardrails({ type: 'chain-resumed', at: Date.now() });
      }
    }

    await runPoint(id);
    await new Promise<void>((r) => scheduleIdle(r));
  }
  running = false;
}

export function isChainPaused(): boolean { return waiting !== null; }
