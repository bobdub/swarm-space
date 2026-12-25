/**
 * Loading chain configuration — persisted user-selected order plus the
 * adaptive-pausing toggle. Defaults derive from the existing loading
 * priority preset so behavior is unchanged for users who never touch it.
 */

import { getLoadingPriority, type LoadingPriority } from '@/lib/settings/loadingPriority';
import type { LoadingPoint, LoadingPointId } from './loadingChain';

export const LOADING_CHAIN_STORAGE_KEY = 'swarm-loading-chain';

export interface LoadingChainConfig {
  order: string[];
  adaptive: boolean;
  /** This device's own starting thresholds, by point id. Missing means the built-in one. */
  minQ?: Record<string, number>;
}

/** No threshold may ask for more than this, or a busy browser would never start the point. */
export const MAX_MIN_Q = 0.8;

function readMinQ(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, number> = {};
  for (const [id, q] of Object.entries(raw)) {
    if (typeof q === 'number' && Number.isFinite(q)) out[id] = Math.min(MAX_MIN_Q, Math.max(0, q));
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The score a point waits for on this device. */
export function minQFor(point: Pick<LoadingPoint, 'id' | 'minQScore'>, cfg: LoadingChainConfig): number {
  return cfg.minQ?.[point.id] ?? point.minQScore;
}

/**
 * The order points really start in, used by both the runner and Settings.
 * Points the saved order doesn't know go last. Essential points come first:
 * they never wait, and a pause on a heavier point used to hold them back too.
 */
export function effectiveChainOrder(order: string[], points: Pick<LoadingPoint, 'id' | 'essential'>[]): string[] {
  const byId = new Map(points.map((p) => [p.id, p]));
  const known = [...new Set([...order.filter((id) => byId.has(id)), ...byId.keys()])];
  const essential = (id: string) => byId.get(id)!.essential;
  return [...known.filter(essential), ...known.filter((id) => !essential(id))];
}

const CHAIN_BY_PRESET: Record<LoadingPriority, LoadingPointId[]> = {
  gaming: ['local', 'brain', 'brain-game', 'mesh', 'blockchain', 'torrents', 'mining'],
  social: ['local', 'mesh', 'blockchain', 'brain', 'brain-game', 'torrents', 'mining'],
  p2p:    ['local', 'mesh', 'blockchain', 'mining', 'brain', 'brain-game', 'torrents'],
};

export function defaultChainFor(priority: LoadingPriority = getLoadingPriority()): LoadingPointId[] {
  return [...CHAIN_BY_PRESET[priority]];
}

export function getLoadingChainConfig(): LoadingChainConfig {
  if (typeof window === 'undefined') {
    return { order: defaultChainFor(), adaptive: true };
  }
  try {
    const raw = window.localStorage.getItem(LOADING_CHAIN_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LoadingChainConfig>;
      const order = Array.isArray(parsed.order) && parsed.order.length > 0 ? parsed.order : defaultChainFor();
      const adaptive = parsed.adaptive !== false;
      const minQ = readMinQ(parsed.minQ);
      return minQ ? { order, adaptive, minQ } : { order, adaptive };
    }
  } catch { /* ignore */ }
  return { order: defaultChainFor(), adaptive: true };
}

export function setLoadingChainConfig(cfg: LoadingChainConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOADING_CHAIN_STORAGE_KEY, JSON.stringify(cfg));
  } catch { /* ignore */ }
}

export const CHAIN_PRESETS = CHAIN_BY_PRESET;
