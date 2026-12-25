/**
 * Scene gate — how the Brain's own heavy startups (placed pieces, the NPC
 * village, preloading Explore) follow the guardrails instead of starting on
 * mount.
 *
 * It waits for the loading point's turn in the user's order, then for the
 * browser to be healthy enough. It also listens to the Brain's render
 * governor, so the two health systems agree: while frames are strained the
 * browser has to be doing better in every other way before more is added.
 *
 * The wait is bounded, because someone standing in the Brain on a slow
 * computer must still get their world. When it runs out, the point is started
 * through the chain, so nothing runs twice.
 */
import { renderGovernor } from '@/lib/brain/renderGovernor';
import { getLoadingChainConfig, minQFor } from './config';
import { isPointFinished, runPoint, whenPointFinished } from './chainRunner';
import { getLoadingPoint, registerDefaultPoints } from './loadingChain';
import { waitForHealth } from './waitForHealth';

/** The longest the Brain goes without its placed pieces and villagers. */
export const SCENE_MAX_WAIT_MS = 20_000;
/** Extra score asked for while the Brain's own frames are strained. */
export const STRAINED_EXTRA_Q = 0.15;
/** Preloading a page is only a nicety, so it asks for a calm browser. */
export const PRELOAD_MIN_Q = 0.6;

export type SceneTurn = 'ready' | 'overdue' | 'aborted';

function neededWhileDrawing(base: number): number {
  return renderGovernor.pressure() === 'strained' ? base + STRAINED_EXTRA_Q : base;
}

/** Resolves when `id` has had its turn and the browser can take the scene's share of it. */
export async function waitForSceneTurn(
  id: string,
  { signal, maxWaitMs = SCENE_MAX_WAIT_MS }: { signal?: AbortSignal; maxWaitMs?: number } = {},
): Promise<SceneTurn> {
  if (signal?.aborted) return 'aborted';
  const deadline = Date.now() + maxWaitMs;

  if (!isPointFinished(id)) {
    const giveUp = new AbortController();
    const stop = () => giveUp.abort();
    signal?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, maxWaitMs);
    await whenPointFinished(id, giveUp.signal);
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    if (signal?.aborted) return 'aborted';
    if (!isPointFinished(id)) {
      void runPoint(id);
      return 'overdue';
    }
  }

  registerDefaultPoints();
  const cfg = getLoadingChainConfig();
  const point = getLoadingPoint(id);
  if (!cfg.adaptive || !point) return 'ready';
  const health = await waitForHealth(() => neededWhileDrawing(minQFor(point, cfg)), {
    signal,
    maxWaitMs: Math.max(0, deadline - Date.now()),
  });
  if (health === 'aborted') return 'aborted';
  return health === 'healthy' ? 'ready' : 'overdue';
}

/**
 * Resolves true once the Brain's own points are in and the browser is calm.
 * There is no deadline: a preload that never happens costs nothing, since the
 * page loads when it is opened.
 */
export async function waitForCalm(after: string, signal: AbortSignal): Promise<boolean> {
  await whenPointFinished(after, signal);
  if (signal.aborted) return false;
  if (!getLoadingChainConfig().adaptive) return true;
  return (await waitForHealth(() => neededWhileDrawing(PRELOAD_MIN_Q), { signal })) === 'healthy';
}
