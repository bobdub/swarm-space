/**
 * What lives in the pond now, for the readout beside it. Device-local
 * presentation only: written by `PondLifeWatch` about once a second.
 */
import { useSyncExternalStore } from 'react';

export interface PondInspection {
  /** Stages so far, such as "Cell → Fish". */
  stages: string;
  species: string;
  generation: number;
  grown: number;
  fry: number;
  /** "resembles Fish" or "novel, nearest Fish", for most of the shoal. */
  resemblance: string;
  /** Minutes until the next spawning. */
  nextSpawnMin: number;
}

let current: PondInspection | null = null;
const listeners = new Set<() => void>();

export function setPondInspection(next: PondInspection | null): void {
  if (JSON.stringify(next) === JSON.stringify(current)) return;
  current = next;
  listeners.forEach((fn) => fn());
}

export const getPondInspection = (): PondInspection | null => current;

export function usePondInspection(): PondInspection | null {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    getPondInspection,
    getPondInspection,
  );
}
