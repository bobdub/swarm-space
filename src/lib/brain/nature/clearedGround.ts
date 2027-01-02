/**
 * clearedGround — where a building stands, so nothing grows through its
 * floor. A mounted building registers its footprint; the nature syncs
 * (`natureWorld.ts`, `wildLand.ts`) leave out what would stand in it and
 * put it back once the building is gone.
 */
import type { Vec3 } from '../earth';

/** Is this Earth-local spot under the building, or within `marginM` of its walls? */
export type FootprintTest = (n: Vec3, marginM: number) => boolean;

/** Room (m) each kind keeps from a wall: a tree's crown, a boulder's girth. */
const MARGIN: Record<string, number> = { tree: 2, stone: 1, flower: 0.3, grass: 0.3 };

const footprints = new Set<FootprintTest>();

export function registerClearedGround(test: FootprintTest): () => void {
  footprints.add(test);
  return () => { footprints.delete(test); };
}

export function hasClearedGround(): boolean {
  return footprints.size > 0;
}

/** May a plant or boulder of this kind not stand at `n`? One that has its place on some ground leaves `own` out. */
export function isGroundCleared(n: Vec3, kind: string, own?: FootprintTest): boolean {
  const margin = MARGIN[kind];
  if (margin === undefined) return false;
  for (const test of footprints) if (test !== own && test(n, margin)) return true;
  return false;
}
