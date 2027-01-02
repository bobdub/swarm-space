/**
 * shapedWalls — what the walker's physics asks about the holes settlers dig into
 * the ground of the Moon and the planets (`lib/world/groundWalls.ts` answers).
 * Handed in, never imported, as the Earth's holes are (`pitHold.ts`).
 */
import type { Vec3 } from './earth';
import type { LandWorldId } from './worldGround';

/** `narrow`: too tight for a camera behind you. `wide`: room to walk, with a wall beside you. */
export type WallsRound = 'narrow' | 'wide';

export interface ShapedWalls {
  /**
   * Somebody down a hole who went from direction `was` to `now`, in the world's
   * own frame, with their feet `feet` m over its radius: where the walls let them
   * be, and what is round them. Null on open ground.
   */
  hold(world: LandWorldId, was: Vec3, now: Vec3, feet: number, rising: boolean): { n: Vec3; round: WallsRound } | null;
  /** The nearest ground outside the hole at `n`, towards `prefer` where there is a choice. */
  outOf(world: LandWorldId, n: Vec3, prefer: Vec3): Vec3 | null;
}
