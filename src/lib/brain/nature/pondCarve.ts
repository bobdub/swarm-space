/**
 * pondCarve — the village pond as a real hollow in the ground, holding
 * real water.
 *
 * The baked Earth mesh (`terrainMesh.ts`) has ~40 m cells, far wider than
 * the pond, so the pond used to be blue discs lying on the grass. Like the
 * summit crater (`craterCarve.ts`), it is carved here once for everyone:
 *
 *   e(s) = baked + (floor − baked)·w(s),  w = smoothstep(R → floor radius)
 *
 * with s the distance from the pond's centre. It meets the meadow at the
 * rim with no step, shelves down through wadeable shallows, and is deep
 * enough in the middle to swim. The water stands level, a little below the
 * lowest point of the rim, so it can never spill.
 *
 * The renderer cuts the hollow out of the Earth mesh and draws
 * `buildPondPatchGeometry` (terrainGeometry.ts) from these heights; physics
 * stands on them through `groundElevationAt`, and floats on `pondLevelAt`
 * (groundHeight.ts). Pure functions of the shared village frame and the
 * baked terrain: every peer has the same pond and nothing is sent.
 */
import { EARTH_RADIUS, SHARED_VILLAGE_ISLAND_ANCHOR, getEarthLocalSiteFrame, type Vec3 } from '../earth';
import { sampleTerrainLift } from '../terrainMesh';
import { POND_CENTRE, POND_RIM_M } from './pond';

/** Depth of the water in the middle (m): over a swimmer's head and feet. */
export const POND_DEPTH_M = 2.1;
/** Radius of the level floor in the middle (m). */
export const POND_FLOOR_R = 1.4;
/** How far the water stands below the lowest point of the rim (m). */
export const POND_FREEBOARD_M = 0.1;

const RIM_SAMPLES = 48;

export interface PondCarve {
  /** Earth-local unit normal at the centre. */
  center: Vec3;
  /** Earth-local unit tangents: the village's right and forward here. */
  right: Vec3;
  forward: Vec3;
  /** Elevation (m above mean sea level) of the water's surface. */
  level: number;
  /** Elevation of the floor in the middle. */
  floor: number;
}

let _carve: PondCarve | null = null;

const unit = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const flat = (v: Vec3, n: Vec3): Vec3 => {
  const d = dot(v, n);
  return unit([v[0] - n[0] * d, v[1] - n[1] * d, v[2] - n[2] * d]);
};

export function getPondCarve(): PondCarve {
  if (_carve) return _carve;
  const f = getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR);
  // The same tangent-plane offset the pond's fish and water are placed by.
  const center = unit([0, 1, 2].map((i) => f.normal[i] * EARTH_RADIUS
    + f.right[i] * POND_CENTRE.right + f.forward[i] * POND_CENTRE.forward) as Vec3);
  const carve: PondCarve = { center, right: flat(f.right, center), forward: flat(f.forward, center), level: 0, floor: 0 };
  let lowest = Infinity;
  for (let i = 0; i < RIM_SAMPLES; i++) {
    const a = (i / RIM_SAMPLES) * Math.PI * 2;
    lowest = Math.min(lowest, sampleTerrainLift(pondNormal(carve, Math.cos(a) * POND_RIM_M, Math.sin(a) * POND_RIM_M)));
  }
  carve.level = lowest - POND_FREEBOARD_M;
  carve.floor = carve.level - POND_DEPTH_M;
  _carve = carve;
  return carve;
}

/** Earth-local unit normal `x` metres right and `z` metres forward of the pond's centre. */
export function pondNormal(k: PondCarve, x: number, z: number): Vec3 {
  return unit([0, 1, 2].map((i) => k.center[i] * EARTH_RADIUS + k.right[i] * x + k.forward[i] * z) as Vec3);
}

/** Distance (m) from the pond's centre. Exact enough far away to say "not the pond". */
export function pondDistance(localN: Vec3): number {
  const k = getPondCarve();
  const l = Math.hypot(localN[0], localN[1], localN[2]) || 1;
  return EARTH_RADIUS * Math.hypot(localN[0] / l - k.center[0], localN[1] / l - k.center[1], localN[2] / l - k.center[2]);
}

/** Share of the way down to the floor: 0 at the rim and beyond, 1 in the middle. */
export function pondBowlWeight(s: number): number {
  const t = Math.max(0, Math.min(1, (POND_RIM_M - s) / (POND_RIM_M - POND_FLOOR_R)));
  return t * t * (3 - 2 * t);
}

/** The pond's bed or bank (m above mean sea level), or null outside its rim. */
export function pondGroundAt(localN: Vec3): number | null {
  const s = pondDistance(localN);
  if (s >= POND_RIM_M) return null;
  const baked = sampleTerrainLift(localN);
  return baked + (getPondCarve().floor - baked) * pondBowlWeight(s);
}

/** The pond's water level (m above mean sea level), or null outside its rim. */
export function pondLevelAt(localN: Vec3): number | null {
  return pondDistance(localN) < POND_RIM_M ? getPondCarve().level : null;
}

/** Depth of water (m) at a point of the pond; 0 on the bank and outside. */
export function pondDepthAt(localN: Vec3): number {
  const ground = pondGroundAt(localN);
  return ground === null ? 0 : Math.max(0, getPondCarve().level - ground);
}

/** Test hook: forget the cached pond (e.g. after a terrain reset). */
export function resetPondCarve(): void {
  _carve = null;
}
