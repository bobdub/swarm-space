/**
 * riding: whether this device's player is on their unicycle. The scene says so
 * each frame; `useBrainVoice` tells the room, which draws them on it.
 */
let riding = false;
const listeners = new Set<() => void>();

export function isRiding(): boolean { return riding; }

export function setRiding(next: boolean): void {
  if (riding === next) return;
  riding = next;
  for (const fn of listeners) fn();
}

export function subscribeRiding(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
