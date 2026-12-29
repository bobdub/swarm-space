/** The place the app's header keeps for a running call's bar (TopNavigationBar), so it covers nothing. */
import { useSyncExternalStore } from 'react';

let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

/** The header's ref. */
export function setCallBarSlot(element: HTMLElement | null): void {
  slot = element;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const useCallBarSlot = (): HTMLElement | null => useSyncExternalStore(subscribe, () => slot);
