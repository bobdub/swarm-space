/**
 * relicStore — the relic being read, and whether you have dug up the
 * barkeeper's sword. Both are your own: nothing is sent, and the grave is
 * open only on the device that dug it.
 */
import { useSyncExternalStore } from 'react';

const DUG_KEY = 'ember-isle:sword-dug:v1';

interface RelicState { reading: string | null; dug: boolean }
let state: RelicState | null = null;
const listeners = new Set<() => void>();

function read(): RelicState {
  if (state) return state;
  let dug = false;
  try { dug = localStorage.getItem(DUG_KEY) === '1'; } catch { /* private mode: buried again next time */ }
  return state = { reading: null, dug };
}
function set(next: Partial<RelicState>): void {
  state = { ...read(), ...next };
  listeners.forEach((l) => l());
}

export const getRelics = read;
export const openRelic = (id: string): void => set({ reading: id });
export const closeRelic = (): void => set({ reading: null });
export function setSwordDug(dug: boolean): void {
  try { if (dug) localStorage.setItem(DUG_KEY, '1'); else localStorage.removeItem(DUG_KEY); } catch { /* as above */ }
  set({ dug });
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const useRelics = (): RelicState => useSyncExternalStore(subscribe, read, read);
