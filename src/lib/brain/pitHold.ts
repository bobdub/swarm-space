/**
 * pitHold — standing in a dug hole. Pure geometry for the walker's physics:
 * the floor of the hole under them, the walls that keep them in it, and
 * where they come out. The ground itself (`groundElevationAt`) is not
 * changed, so terrain, water, beach, map and villagers are as before.
 */
import { EARTH_RADIUS, type Vec3 } from './earth';
import { groundElevationAt } from './groundHeight';
import { deckElevationAt } from './sea/deckSupport';
import { PIT_RADIUS_M } from '@/lib/world/pitSize';

export interface Pit { cellKey: string; normal: Vec3; depth: number }
/** Where the walker reads the dug holes from (`carvedPits`); handed in, never imported. */
export interface PitSource {
  at(localNormal: Vec3): Pit | null;
  get(cellKey: string): Pit | null;
}

/** A hole no deeper than this is simply walked into and out of (m). */
export const PIT_STEP_OUT_M = 0.6;
/** How close the body's centre comes to a hole's wall (m). */
const BODY_REACH_M = 0.3;
/** Feet this far below the rim are inside the hole (m). */
const INSIDE_M = 0.1;
/** Farther than this from the hole's centre, the body was carried away (m). */
const LET_GO_M = PIT_RADIUS_M + 1;

export interface PitStand {
  cellKey: string;
  /** Elevation of the hole's floor (m above mean sea level). */
  floor: number;
  /** Elevation of the ground at the hole's mouth. */
  rim: number;
  /** The walls hold the body. */
  held: boolean;
}

function metresApart(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * EARTH_RADIUS;
}

/**
 * The hole under (or around) a walker whose feet are at elevation `feet`,
 * given the one that already holds them. Null on ordinary ground.
 */
export function pitStandAt(pits: PitSource, localN: Vec3, feet: number, heldKey: string | null): PitStand | null {
  if (heldKey) {
    const cell = pits.get(heldKey);
    if (cell && cell.depth > PIT_STEP_OUT_M && metresApart(localN, cell.normal) <= LET_GO_M) {
      const rim = groundElevationAt(cell.normal);
      return { cellKey: heldKey, floor: rim - cell.depth, rim, held: true };
    }
  }
  const cell = pits.at(localN);
  if (!cell) return null;
  const depth = cell.depth;
  const rim = groundElevationAt(cell.normal);
  // A floor built over the hole still holds whoever walks on it.
  if (deckElevationAt(localN, feet) > groundElevationAt(localN) && feet >= rim - INSIDE_M) return null;
  return { cellKey: cell.cellKey, floor: rim - depth, rim, held: depth > PIT_STEP_OUT_M && feet < rim - INSIDE_M };
}

/** Where the walls put a body that has pressed past them, or null when it is inside. */
export function holdInPit(pits: PitSource, localN: Vec3, cellKey: string): Vec3 | null {
  const cell = pits.get(cellKey);
  if (!cell) return null;
  const c = cell.normal;
  const dot = localN[0] * c[0] + localN[1] * c[1] + localN[2] * c[2];
  const off: Vec3 = [localN[0] - c[0] * dot, localN[1] - c[1] * dot, localN[2] - c[2] * dot];
  const len = Math.hypot(off[0], off[1], off[2]);
  const reach = (PIT_RADIUS_M - BODY_REACH_M) / EARTH_RADIUS;
  if (len <= reach) return null;
  const k = reach / len;
  const p: Vec3 = [c[0] + off[0] * k, c[1] + off[1] * k, c[2] + off[2] * k];
  const l = Math.hypot(p[0], p[1], p[2]);
  return [p[0] / l, p[1] / l, p[2] / l];
}

/**
 * A spot just outside a hole to climb out to: toward `prefer` (an
 * Earth-local direction) if that is not another hole, else the nearest turn
 * from it that is not.
 */
export function climbOutSpot(pits: PitSource, cellKey: string, prefer: Vec3): Vec3 | null {
  const cell = pits.get(cellKey);
  if (!cell) return null;
  const c = cell.normal;
  const flat = (v: Vec3): Vec3 | null => {
    const d = v[0] * c[0] + v[1] * c[1] + v[2] * c[2];
    const o: Vec3 = [v[0] - c[0] * d, v[1] - c[1] * d, v[2] - c[2] * d];
    const l = Math.hypot(o[0], o[1], o[2]);
    return l > 1e-6 ? [o[0] / l, o[1] / l, o[2] / l] : null;
  };
  const e1 = flat(prefer) ?? flat([0, 1, 0]) ?? flat([1, 0, 0])!;
  const e2: Vec3 = [c[1] * e1[2] - c[2] * e1[1], c[2] * e1[0] - c[0] * e1[2], c[0] * e1[1] - c[1] * e1[0]];
  const reach = (PIT_RADIUS_M + 0.6) / EARTH_RADIUS;
  let first: Vec3 | null = null;
  for (const turn of [0, 1, -1, 2, -2, 3, -3, 4]) {
    const a = (turn * Math.PI) / 4;
    const p: Vec3 = [0, 1, 2].map((i) => c[i] + (e1[i] * Math.cos(a) + e2[i] * Math.sin(a)) * reach) as Vec3;
    const l = Math.hypot(p[0], p[1], p[2]);
    const n: Vec3 = [p[0] / l, p[1] / l, p[2] / l];
    if (!pits.at(n)) return n;
    first ??= n;
  }
  return first;
}
