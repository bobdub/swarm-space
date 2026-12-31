/**
 * verdanePools — the only water on Verdane: five shallow pools, waist-deep,
 * on level ground, two on the low flats, one in the middle and two up on the
 * tablelands, with cliffs between them. Each is a hollow in the planet's own
 * shape (`planets.ts`), so what is drawn and what you stand on both have it.
 *
 * The places are written down, not searched for, because life there is seeded
 * from them. Never move one: it would be another history.
 */
import type { Vec3 } from './earth';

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

export const VERDANE_POOLS: readonly Pool[] = [
  { id: 'verdane-pool-1', n: unit([-0.9766, -0.2145, -0.0134]), level: 0.17 },
  { id: 'verdane-pool-2', n: unit([0.691, -0.7228, 0.0015]), level: -9.05 },
  { id: 'verdane-pool-3', n: unit([0.9138, 0.4012, 0.063]), level: 9.05 },
  { id: 'verdane-pool-4', n: unit([-0.7357, 0.6765, -0.0325]), level: -9.5 },
  { id: 'verdane-pool-5', n: unit([0.5454, 0.1968, 0.8148]), level: 9.05 },
];

/** Water over the level bed (m). */
export const POOL_DEPTH_M = 1.4;
/** The bed is level this far from the middle, and the ground is as it was from here on (m). The ground is cut about every 10 m. */
export const POOL_BED_M = 24;
export const POOL_RIM_M = 34;
/** The water is laid this wide, and ends where the ground comes up through it. */
export const POOL_WATER_M = 44;

/** The ground (m) at `n` once the pools are dug out of it, from its height `h` before. */
export function digPools(n: Vec3, h: number, radius: number): number {
  for (const p of VERDANE_POOLS) {
    const off = Math.hypot(n[0] - p.n[0], n[1] - p.n[1], n[2] - p.n[2]) * radius;
    if (off >= POOL_RIM_M) continue;
    const t = Math.max(0, (off - POOL_BED_M) / (POOL_RIM_M - POOL_BED_M));
    const bed = p.level - POOL_DEPTH_M;
    return bed + (h - bed) * t * t * (3 - 2 * t);
  }
  return h;
}
