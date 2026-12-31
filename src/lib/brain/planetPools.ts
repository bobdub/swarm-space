/**
 * planetPools — the only water on the planets: five shallow pools on each,
 * waist-deep. Verdane's lie on level ground, two on the low flats, one in the
 * middle and two up on the tablelands, with cliffs between them. Cindra's fill
 * the bowls of old volcanoes, kept warm from below, the five whose tops no lava
 * vein crosses. Nivara's are meltwater at the bottom of its deepest cracks, none
 * so near a pole that the Sun stays down for part of the year.
 * Each is a hollow in the planet's own shape (`planets.ts`), so what is drawn
 * and what you stand on both have it.
 *
 * The places are written down, not searched for, because life there is seeded
 * from them. Never move one: it would be another history.
 */
import type { Vec3 } from './earth';
import type { PlanetId } from './planets';

export interface Pool {
  id: string;
  /** Its middle, in the planet's frame (unit). */
  n: Vec3;
  /** Its water stands this high over the planet's mean radius (m), just under the lowest ground round it. */
  level: number;
}

const unit = ([x, y, z]: Vec3): Vec3 => {
  const l = Math.sqrt(x * x + y * y + z * z);
  return [x / l, y / l, z / l];
};

export const PLANET_POOLS: Readonly<Record<PlanetId, readonly Pool[]>> = {
  cindra: [
    { id: 'cindra-pool-1', n: unit([0.4642, 0.8768, -0.1252]), level: 10.15 },
    { id: 'cindra-pool-2', n: unit([-0.6364, 0.5587, 0.5319]), level: 5.4 },
    { id: 'cindra-pool-3', n: unit([-0.0061, -0.8865, -0.4627]), level: 6.1 },
    { id: 'cindra-pool-4', n: unit([0.9718, -0.1153, 0.2056]), level: 4.15 },
    { id: 'cindra-pool-5', n: unit([-0.5089, 0.0156, 0.8607]), level: 16 },
  ],
  verdane: [
    { id: 'verdane-pool-1', n: unit([-0.9766, -0.2145, -0.0134]), level: 0.17 },
    { id: 'verdane-pool-2', n: unit([0.691, -0.7228, 0.0015]), level: -9.05 },
    { id: 'verdane-pool-3', n: unit([0.9138, 0.4012, 0.063]), level: 9.05 },
    { id: 'verdane-pool-4', n: unit([-0.7357, 0.6765, -0.0325]), level: -9.5 },
    { id: 'verdane-pool-5', n: unit([0.5454, 0.1968, 0.8148]), level: 9.05 },
  ],
  nivara: [
    { id: 'nivara-pool-1', n: unit([-0.8297, 0.3841, 0.4051]), level: -7.35 },
    { id: 'nivara-pool-2', n: unit([0.8665, -0.4686, 0.1719]), level: -7.65 },
    { id: 'nivara-pool-3', n: unit([-0.4665, -0.6223, 0.6286]), level: -7.55 },
    { id: 'nivara-pool-4', n: unit([0.932, 0.3372, 0.1329]), level: -7.5 },
    { id: 'nivara-pool-5', n: unit([-0.8816, 0.1641, -0.4425]), level: -7.2 },
  ],
};

/** Water over the level bed (m). */
export const POOL_DEPTH_M = 1.4;
/** The bed is level this far from the middle, and the ground is as it was from here on (m). The ground is cut about every 10 m. */
export const POOL_BED_M = 24;
export const POOL_RIM_M = 34;
/** The water is laid this wide, and ends where the ground comes up through it. */
export const POOL_WATER_M = 44;

/** The ground (m) at `n` once the pools are dug out of it, from its height `h` before. */
export function digPools(id: PlanetId, n: Vec3, h: number, radius: number): number {
  for (const p of PLANET_POOLS[id]) {
    const off = Math.hypot(n[0] - p.n[0], n[1] - p.n[1], n[2] - p.n[2]) * radius;
    if (off >= POOL_RIM_M) continue;
    const t = Math.max(0, (off - POOL_BED_M) / (POOL_RIM_M - POOL_BED_M));
    const bed = p.level - POOL_DEPTH_M;
    return bed + (h - bed) * t * t * (3 - 2 * t);
  }
  return h;
}
