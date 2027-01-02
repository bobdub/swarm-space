/**
 * groundWalls — the sides of holes dug into reshaped land (`terraform.ts`) hold
 * whoever is down there, as the walls of a dug hole do on the Earth.
 *
 * A side of a block is a wall when the block was dug down and the ground beyond
 * that side is more than a step higher. Blocks dug to about the same depth are
 * open to each other, so a wide pit is walked about in and a stair of blocks is
 * walked up. Raised land has no walls.
 */
import type { Vec3 } from '@/lib/brain/earth';
import { isCindraLava } from '@/lib/brain/cindraLava';
import { PIT_STEP_OUT_M } from '@/lib/brain/pitHold';
import type { ShapedWalls } from '@/lib/brain/shapedWalls';
import { groundOver, type LandWorldId } from '@/lib/brain/worldGround';
import { landWorldOfBlock, normalToTangent, tangentDirection } from './landGrid';
import { PLOT_CELL, tangentToCell } from './landPlots';
import { groundLowered, isReshaped, naturalHeight, shapedHeight } from './terraform';

const HALF = PLOT_CELL / 2;
/** So far (m) from the middle of a block its floor is flat on the fine triangles, however deep it is. */
const FLOOR_M = 0.2;
/** Someone beside a wall is brought to the floor this far (m) a step, not at once. */
const SLIDE_M = 0.07;
/** Ground lower than it was by this much (m) is inside a hole. */
const INSIDE_M = 0.1;
/** Feet coming down this far (m) over the rim go in: nobody runs across on the Moon's weak pull. */
const RIM_M = 0.3;
/** Climbing out looks no further than this (m). */
const OUT_REACH_M = 12;

interface Cell { cx: number; cz: number }
const wayTo = (c: Cell, x: number, z: number): Vec3 => tangentDirection((c.cx + 0.5) * PLOT_CELL + x, (c.cz + 0.5) * PLOT_CELL + z);
const dugDown = (c: Cell): boolean => isReshaped(c) && naturalHeight(c) - shapedHeight(c) > PIT_STEP_OUT_M;
/** Is the ground of the block this way more than a step above this one's? */
const walled = (c: Cell, x: number, z: number): boolean => shapedHeight({ cx: c.cx + x, cz: c.cz + z }) - shapedHeight(c) > PIT_STEP_OUT_M;

/** The dug block at `n`, and how far (m) from its middle that is. */
function holeAt(world: LandWorldId, n: Vec3): { c: Cell; x: number; z: number } | null {
  const { tx, tz } = normalToTangent(n, world);
  const c = tangentToCell(tx, tz);
  return dugDown(c) ? { c, x: tx - (c.cx + 0.5) * PLOT_CELL, z: tz - (c.cz + 0.5) * PLOT_CELL } : null;
}

export const shapedWalls: ShapedWalls = {
  hold(world, was, now, feet, rising) {
    if (world === 'earth') return null;
    const hole = holeAt(world, now) ?? holeAt(world, was);
    if (!hole) return null;
    const { c } = hole;
    const from = normalToTangent(was, world);
    const to = normalToTangent(now, world);
    const mid = { x: (c.cx + 0.5) * PLOT_CELL, z: (c.cz + 0.5) * PLOT_CELL };
    const [x0, z0, x1, z1] = [from.tx - mid.x, from.tz - mid.z, to.tx - mid.x, to.tz - mid.z];
    // Across a join of the grid the numbers jump. No hole lies there.
    if (Math.abs(x1 - x0) > PLOT_CELL || Math.abs(z1 - z0) > PLOT_CELL) return null;
    if (groundLowered(world, was) < INSIDE_M && groundLowered(world, now) < INSIDE_M) return null;
    /** Is this side a wall to these feet? */
    const wall = (x: number, z: number): boolean => {
      if (!walled(c, x, z)) return false;
      const rim = Math.max(groundOver(wayTo(c, x * HALF, z * HALF), world), isReshaped({ cx: c.cx + x, cz: c.cz + z }) ? -Infinity : naturalHeight(c));
      return feet < rim + (rising ? 0 : RIM_M);
    };
    const west = wall(-1, 0), east = wall(1, 0), north = wall(0, -1), south = wall(0, 1);
    const keep = (v: number, before: number, low: boolean, high: boolean): number => {
      if (high && v > FLOOR_M) return Math.min(v, Math.max(FLOOR_M, before - SLIDE_M));
      if (low && v < -FLOOR_M) return Math.max(v, Math.min(-FLOOR_M, before + SLIDE_M));
      return v;
    };
    let x = keep(x1, x0, west, east);
    let z = keep(z1, z0, north, south);
    // The corner between two open sides can be a wall too: keep to the one nearer.
    const [sx, sz] = [Math.sign(x), Math.sign(z)];
    const corner = Math.abs(x) > FLOOR_M && Math.abs(z) > FLOOR_M && !(sx < 0 ? west : east) && !(sz < 0 ? north : south) && wall(sx, sz);
    if (corner) {
      if (Math.abs(x) < Math.abs(z)) x = keep(x, x0, true, true);
      else z = keep(z, z0, true, true);
    }
    if (!west && !east && !north && !south && !corner) return null;
    return { n: x === x1 && z === z1 ? now : wayTo(c, x, z), round: (west && east) || (north && south) ? 'narrow' : 'wide' };
  },

  outOf(world, n, prefer) {
    const { tx, tz } = normalToTangent(n, world);
    const ahead = normalToTangent(n.map((v, i) => v + prefer[i] * 1e-3) as Vec3, world);
    const facing = Math.atan2(ahead.tz - tz, ahead.tx - tx);
    let hot: Vec3 | null = null;
    for (let far = PLOT_CELL / 2; far <= OUT_REACH_M; far += 0.25) {
      for (const turn of [0, 1, -1, 2, -2, 3, -3, 4]) {
        const a = facing + (turn * Math.PI) / 4;
        const [x, z] = [tx + Math.cos(a) * far, tz + Math.sin(a) * far];
        const cell = tangentToCell(x, z);
        if (landWorldOfBlock(cell.cx) !== world || dugDown(cell)) continue;
        const p = tangentDirection(x, z);
        if (world !== 'cindra' || !isCindraLava(p)) return p;
        hot ??= p;
      }
    }
    return hot;
  },
};
