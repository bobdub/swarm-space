/**
 * What the nearest cell is, for the small on-screen readout. Device-local
 * presentation only: written by the cell layer a couple of times a second.
 */
import { useSyncExternalStore } from 'react';

export interface CellInspection {
  /** 'resting' when this device has paused cell life (call, hidden tab, strain). */
  state: 'live' | 'resting' | 'waking';
  /** A walker on the first shore, rather than a cell in the sea. */
  onLand: boolean;
  /** Still the species that first came ashore, not one that arose on land since. */
  firstSpecies: boolean;
  species: string;
  /** Its look in a few words. */
  look: string;
  /** Species living here now, and how many have died out here. */
  speciesHere: number;
  speciesLost: number;
  /** The hard season this shore is in, if any. */
  season: string | null;
  lineage: string;
  generation: number;
  /** Energy as a share of what it needs to divide, 0–1. */
  energy: number;
  dormant: boolean;
  /** "Resembles Fish" or "Novel", with the nearest landmark. */
  resemblance: string;
  novel: boolean;
  magnification: number;
  /** Cells in this nursery now, and its lineages. */
  cells: number;
  lineages: number;
}

let current: CellInspection | null = null;
const listeners = new Set<() => void>();

export function setCellInspection(next: CellInspection | null): void {
  if (next === current) return;
  if (next && current && JSON.stringify(next) === JSON.stringify(current)) return;
  current = next;
  listeners.forEach((fn) => fn());
}

export function getCellInspection(): CellInspection | null {
  return current;
}

export function useCellInspection(): CellInspection | null {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    getCellInspection,
    getCellInspection,
  );
}
