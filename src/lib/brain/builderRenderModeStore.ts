/**
 * Performance pick — Game, Base or Light (Builder Panel → Options →
 * Performance). Saved on this device; never shared with peers.
 *
 *  - Game: everything runs.
 *  - Base: skips what costs bandwidth (posts pinned to walls and the media
 *    they pull, the pub lounge film). Everything built stays, and stays solid.
 *  - Light (default): also leaves out every user placement (meshes, colliders,
 *    labels), shadows and background layers, and sends positions less often,
 *    so calls come first.
 *
 * The villagers follow it too (`npc/villageSchedule.ts`): plain destinations on
 * Light, real water and trees from Base up, evolving lives on Game.
 *
 * Devices that had chosen the old "Stacked" get Game.
 */
import { useSyncExternalStore } from 'react';

export type BuilderRenderMode = 'game' | 'base' | 'light';

const STORAGE_KEY = 'brain:builder-render-mode:v1';
const listeners = new Set<() => void>();

function load(): BuilderRenderMode {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'game' || saved === 'stacked') return 'game';
    return saved === 'base' ? 'base' : 'light';
  } catch {
    return 'light';
  }
}

let mode: BuilderRenderMode = load();

export function getBuilderRenderMode(): BuilderRenderMode {
  return mode;
}

export function isLightBuilderMode(): boolean {
  return mode === 'light';
}

/** Base and Light leave out pinned posts, their media and the lounge film. */
export function skipsHeavyMedia(): boolean {
  return mode !== 'game';
}

export function setBuilderRenderMode(next: BuilderRenderMode): void {
  if (next === mode) return;
  mode = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* storage unavailable — mode still applies for this session */
  }
  listeners.forEach((fn) => {
    try { fn(); } catch { /* listener errors must not break the store */ }
  });
}

export function subscribeBuilderRenderMode(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function useBuilderRenderMode(): BuilderRenderMode {
  return useSyncExternalStore(subscribeBuilderRenderMode, getBuilderRenderMode, getBuilderRenderMode);
}

export function useSkipsHeavyMedia(): boolean {
  return useBuilderRenderMode() !== 'game';
}

export function _resetBuilderRenderModeForTest(): void {
  mode = load();
  listeners.clear();
}
