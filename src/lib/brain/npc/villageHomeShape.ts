/**
 * villageHomeShape — the size of a villager's round home, in one place.
 *
 * The renderer (`VillageHomesLayer`), the wall colliders
 * (`villageHomeBlocks`) and the villagers' routes (`villagePaths`) all
 * read these numbers, so the drawn wall, the wall a player bumps into
 * and the wall a villager walks round are the same wall. Local frame:
 * the door is on +z, which the block's yaw turns to the village centre.
 */

/** Wall ring radius (m). */
export const HUT_R = 2.6;
/** Wall height (m). */
export const HUT_WALL_H = 2.4;
/** Doorway clear width (m) and height (m). */
export const HUT_DOOR_W = 1.5;
export const HUT_DOOR_H = 2.1;
/** Roof cone base radius (the eaves overhang the wall) and height (m). */
export const HUT_ROOF_R = 3.3;
export const HUT_ROOF_H = 1.9;
/** Metres from the door step to the hut's centre, outward. */
export const HUT_SETBACK_M = 3.6;
/** How far behind the hut's centre its owner rests (m). */
export const HUT_BED_BACK_M = 0.7;

/** Radius of one wall collider (m). An avatar adds its own 0.45 m. */
export const WALL_COLLIDER_R = 0.35;
/** Doorway, as an angle of the wall ring (radians), as drawn. */
export const HUT_DOOR_ANGLE = 2 * Math.asin(HUT_DOOR_W / 2 / HUT_R);
/** Angle between the two colliders that flank the doorway. */
const DOOR_COLLIDER_ANGLE = 2 * Math.asin((HUT_DOOR_W / 2 + WALL_COLLIDER_R) / HUT_R);
/** Largest gap between neighbouring collider centres (m): too narrow to squeeze through. */
const COLLIDER_SPACING_M = 1.05;

let _angles: number[] | null = null;

/**
 * Angles (radians from the door, local +z towards +x) of the wall
 * colliders: a ring of posts that leaves only the doorway open.
 */
export function wallColliderAngles(): number[] {
  if (_angles) return _angles;
  const span = Math.PI * 2 - DOOR_COLLIDER_ANGLE;
  const n = Math.ceil((span * HUT_R) / COLLIDER_SPACING_M);
  _angles = [];
  for (let i = 0; i <= n; i++) _angles.push(DOOR_COLLIDER_ANGLE / 2 + (i / n) * span);
  return _angles;
}

/**
 * Tangent-plane offsets (right, forward) of the wall colliders of a hut
 * turned by `yaw`. Local (x, z) maps to (x·cos + z·sin, −x·sin + z·cos).
 */
export function wallColliderOffsets(yaw: number): Array<{ dx: number; dz: number }> {
  return wallColliderAngles().map((a) => ({ dx: Math.sin(a + yaw) * HUT_R, dz: Math.cos(a + yaw) * HUT_R }));
}

/**
 * Turn (about local up) to draw a home or the workshop with so its +z faces
 * where `yaw` says. A drawn block's x runs against the tangent plane's
 * `right` (`blockWorldBasis`), which turns angles the other way round.
 */
export const drawnTurn = (yaw: number): number => -yaw;

/** Tangent-plane offset (right, forward) of the point drawn at local (x, z) with `drawnTurn(yaw)`. */
export function drawnOffset(x: number, z: number, yaw: number): { dx: number; dz: number } {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { dx: z * s - x * c, dz: z * c + x * s };
}

// ── Garden: angles are radians from the door, distances metres from the hut's centre ──

/** Vegetable bed: a half ring behind the home, just past the eaves. */
export const VEG_BED = { inner: 3.55, outer: 4.3, from: Math.PI * 0.56, to: Math.PI * 1.44 } as const;
/** Flower bed on each side of the doorway (mirrored on the other side). */
export const FLOWER_BED = { inner: 2.95, outer: 3.5, from: 0.46, to: 1.2 } as const;
/** The harvest crate: against the wall under the eaves, in the gap between flowers and vegetables. */
export const HARVEST_CRATE = { r: 3.2, angle: 1.48, width: 1, depth: 0.5, height: 0.4 } as const;
/** Where the owner tends the vegetables: on the strip between wall and bed. */
export const GARDEN_STAND = { r: 3.2, angle: Math.PI * 0.68 } as const;
/** The open end of that strip, where the owner steps in and out. */
export const GARDEN_GATE = { r: 3.3, angle: Math.PI * 0.51 } as const;
