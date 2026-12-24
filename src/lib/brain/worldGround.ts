/**
 * worldGround — the worlds there is ground on, one table for all that stands
 * or is owned there: land (`landGrid.ts`), and what players build.
 *
 * Directions and points of a world are those of its own frame, which turns
 * with its ground; `dirToScene` and `groundToScene` take them out into the scene.
 */
import { EARTH_RADIUS, MOON_RADIUS, getEarthPose, quatRotate, type EarthPose, type Vec3 } from './earth';
import { EARTH_FRAME, dirFromFrame, dirToFrame, earthLocalPointToWorld, fromFrame, toFrame, worldToEarthLocal, type Frame } from './footing';
import { groundElevationAt } from './groundHeight';
import { MOON_REACH_M, moonFrame, moonGroundAt } from './moon';
import { PLANETS, PLANET_REACH_M, planetFrame, type PlanetId } from './planets';

export type LandWorldId = 'earth' | 'moon' | PlanetId;
/** Land is numbered in this order. Never change it: every signed claim depends on it. */
export const LAND_WORLDS: readonly LandWorldId[] = ['earth', 'moon', 'cindra', 'verdane', 'nivara'];
export const isLandWorld = (x: unknown): x is LandWorldId => LAND_WORLDS.some((w) => w === x);

interface Ground {
  /** As said in the middle of a sentence. */
  called: string;
  radius: number;
  /** Its land goes this far up (m over `radius`): a point above it is over no land of it. */
  reach: number;
  /** Height (m over `radius`) of the drawn ground. */
  drawn(n: Vec3): number;
  /** Its frame, Earth-local. */
  frame(pose: EarthPose): Frame;
}
const planet = (id: PlanetId): Ground => ({
  called: PLANETS[id].name, radius: PLANETS[id].radius, reach: PLANET_REACH_M,
  drawn: PLANETS[id].globe.groundAt, frame: (pose) => planetFrame(id, pose),
});
const GROUND: Record<LandWorldId, Ground> = {
  earth: { called: 'the Earth', radius: EARTH_RADIUS, reach: Infinity, drawn: (n) => groundElevationAt(n), frame: () => EARTH_FRAME },
  moon: { called: 'the Moon', radius: MOON_RADIUS, reach: MOON_REACH_M, drawn: moonGroundAt, frame: moonFrame },
  cindra: planet('cindra'),
  verdane: planet('verdane'),
  nivara: planet('nivara'),
};
export const landWorldName = (id: LandWorldId): string => GROUND[id].called;
export const worldRadius = (id: LandWorldId): number => GROUND[id].radius;
export const landWorldFrame = (id: LandWorldId, pose: EarthPose = getEarthPose()): Frame => GROUND[id].frame(pose);

/** Height (m) of the drawn ground over the world's radius, in a direction of that world's frame. */
export const groundOver = (n: Vec3, world: LandWorldId): number => GROUND[world].drawn(n);
/** Metres from the middle of its world to the drawn ground, in a direction of that world's frame. */
export const drawnGroundRadius = (n: Vec3, world: LandWorldId): number => GROUND[world].radius + GROUND[world].drawn(n);

/** The world whose land is under a point of the scene, which way it lies there in that world's frame, and how far (m) from its middle. */
export function landUnder(point: Vec3, pose: EarthPose = getEarthPose()): { world: LandWorldId; n: Vec3; r: number } {
  const p = worldToEarthLocal(point, pose);
  const at = (world: LandWorldId, c: Vec3) => {
    const r = Math.hypot(c[0], c[1], c[2]);
    const l = r || 1;
    return { world, n: [c[0] / l, c[1] / l, c[2] / l] as Vec3, r };
  };
  for (const world of LAND_WORLDS) {
    if (world === 'earth') continue;
    const { radius, reach, frame } = GROUND[world];
    const found = at(world, toFrame(frame(pose), p));
    if (found.r < radius + reach) return found;
  }
  return at('earth', p);
}

/** A direction of a world's frame, in the scene. */
export function dirToScene(v: Vec3, world: LandWorldId, pose: EarthPose = getEarthPose()): Vec3 {
  return quatRotate(pose.spinQuat, dirFromFrame(GROUND[world].frame(pose), v));
}
/** A direction of the scene, in a world's frame. */
export function dirToWorld(v: Vec3, world: LandWorldId, pose: EarthPose = getEarthPose()): Vec3 {
  return dirToFrame(GROUND[world].frame(pose), quatRotate(pose.invSpinQuat, v));
}
/** Which way a point of the scene lies from the middle of a world, in that world's frame. */
export function dirOverWorld(point: Vec3, world: LandWorldId, pose: EarthPose = getEarthPose()): Vec3 {
  const c = toFrame(GROUND[world].frame(pose), worldToEarthLocal(point, pose));
  const l = Math.hypot(c[0], c[1], c[2]) || 1;
  return [c[0] / l, c[1] / l, c[2] / l];
}
/** A point of a world's frame, in the scene. */
export function pointToScene(c: Vec3, world: LandWorldId, pose: EarthPose = getEarthPose()): Vec3 {
  return earthLocalPointToWorld(fromFrame(GROUND[world].frame(pose), c), pose);
}
/** The point `lift` m over the drawn ground in a direction of a world's frame, in the scene. */
export function groundToScene(n: Vec3, world: LandWorldId, lift = 0, pose: EarthPose = getEarthPose()): Vec3 {
  const r = drawnGroundRadius(n, world) + lift;
  return pointToScene([n[0] * r, n[1] * r, n[2] * r], world, pose);
}
/** Which way is up (scene) at a point of the scene. */
export function upAt(point: Vec3, pose: EarthPose = getEarthPose()): Vec3 {
  const { world, n } = landUnder(point, pose);
  return dirToScene(n, world, pose);
}
