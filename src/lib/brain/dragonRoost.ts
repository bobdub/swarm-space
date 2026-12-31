/** The chosen Magical Eye landmark, in the pole's existing local frame.
 * The same polygonal profile and solid boxes drive its mesh and support. */
import { EARTH_RADIUS, type Vec3 } from './earth';

export const DRAGON_ROOST_RADIUS_M = 45;
/** As high as the volcano's crest (`volcanoOrgan.ts`), as bobdub asked. The planet's radius is only 1,700 m,
 *  so anything much taller stands out as a spike from space. */
export const DRAGON_ROOST_TOP_M = 90;
export const DRAGON_ROOST_SEGMENTS = 48;
// The rock crowns the mountain baked into the terrain (`dragonMountainLift`),
// whose slope it follows; its foot is buried in that at every bearing.
// Radius is a circumradius on the tangent plane; y is above mean sea level.
export const DRAGON_ROOST_PROFILE = [
  { r: DRAGON_ROOST_RADIUS_M, y: DRAGON_ROOST_TOP_M },
  { r: 54, y: DRAGON_ROOST_TOP_M - 10 },
  { r: 70, y: DRAGON_ROOST_TOP_M - 28 },
  { r: 86, y: DRAGON_ROOST_TOP_M - 44 },
  { r: 104, y: DRAGON_ROOST_TOP_M - 66 },
] as const;

export const DRAGON_NEST_XZ = [23, 11] as const;

export interface RoostBlock {
  x: number; z: number; halfX: number; halfZ: number;
  bottom: number; top: number; color: string; taper?: number;
}

// All heights are relative to the summit. Both enormous walls stop short
// of the centre, leaving a wide open approach and unobstructed sky.
export const DRAGON_ROOST_BLOCKS: readonly RoostBlock[] = [
  ...[-1, 1].flatMap(side => [
    { x: side * 19.5, z: -14, halfX: 6.5, halfZ: 7, bottom: 0, top: 23, color: '#202333', taper: 0.66 },
    { x: side * 27.5, z: -15, halfX: 2.5, halfZ: 5.5, bottom: 0, top: 15.5, color: '#303343', taper: 0.76 },
    { x: side * 32, z: -15, halfX: 2, halfZ: 4, bottom: 0, top: 8.5, color: '#414653', taper: 0.83 },
    { x: side * 19.5, z: -8.0, halfX: 5.8, halfZ: 0.8, bottom: 0, top: 5.8, color: '#414653' },
  ]),
  // The white throne is a modest, human-scale piece of carved stone.
  { x: 0, z: -8, halfX: 2.2, halfZ: 1.65, bottom: 0, top: 0.35, color: '#e1e3de' },
  { x: 0, z: -8, halfX: 1.5, halfZ: 1.25, bottom: 0.35, top: 1.15, color: '#fff8df' },
  { x: 0, z: -9.1, halfX: 1.5, halfZ: 0.25, bottom: 1.15, top: 4.1, color: '#f6f2e6' },
  ...[-1, 1].map(side => ({ x: side * 1.4, z: -8, halfX: 0.3, halfZ: 1.1, bottom: 1.15, top: 1.9, color: '#eeeee8' })),
];

const poleDot = (n: Vec3, pole: Vec3) => n[0] * pole[0] + n[1] * pole[1] + n[2] * pole[2];
const sector = 2 * Math.PI / DRAGON_ROOST_SEGMENTS;

/** A deterministic uneven polygon: jagged rock ridges rather than a disk.
 * The same outline is scaled at every profile ring. */
export function roostVertexScale(i: number): number {
  const t = i * sector;
  return 1 + 0.10 * Math.sin(t * 5) + 0.05 * Math.sin(t * 9);
}
/** Radius of the unit outline in a direction, intersecting an actual edge. */
export function roostOutlineRadius(theta: number): number {
  const t = ((theta % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const i = Math.floor(t / sector), phi = t - i * sector;
  const a = roostVertexScale(i), b = roostVertexScale((i + 1) % DRAGON_ROOST_SEGMENTS);
  return a * b * Math.sin(sector) / (b * Math.sin(sector - phi) + a * Math.sin(phi));
}
function polygonFactor(n: Vec3, pole: Vec3): number {
  return 1 / roostOutlineRadius(Math.atan2(n[0] * pole[1], n[2]));
}

/** The great walls narrow toward their summit; feet and roof support use the
 * identical cross-section to the drawn mesh. */
export function roostBlockScale(b: RoostBlock, y: number): number {
  const taper = b.taper ?? 1;
  const f = Math.max(0, Math.min(1, (y - b.bottom) / (b.top - b.bottom)));
  return 1 + (taper - 1) * f;
}

/** Exact elevation at a direction intersecting the closed summit or slopes.
 * The submerged part is drawn too; the layer only offers walkable support
 * above the current swim floor, so the seabed is never a swimming deck. */
export function dragonRoostElevation(n: Vec3, pole: Vec3): number | null {
  const dot = poleDot(n, pole);
  if (dot < 0.99) return null;
  const radialRate = Math.hypot(n[0], n[2]) * polygonFactor(n, pole);
  const topDist = (EARTH_RADIUS + DRAGON_ROOST_TOP_M) / dot;
  if (topDist * radialRate <= DRAGON_ROOST_RADIUS_M + 1e-8) return topDist - EARTH_RADIUS;
  for (let i = 1; i < DRAGON_ROOST_PROFILE.length; i++) {
    const a = DRAGON_ROOST_PROFILE[i - 1], b = DRAGON_ROOST_PROFILE[i];
    const slope = (b.y - a.y) / (b.r - a.r);
    const intercept = a.y - slope * a.r;
    const dist = (EARTH_RADIUS + intercept) / (dot - slope * radialRate);
    const r = dist * radialRate;
    if (r >= a.r - 1e-8 && r <= b.r + 1e-8) return dist - EARTH_RADIUS;
  }
  return null;
}

/** The monument blocks' upper faces are separate decks: a player landing on
 * a wall is supported, but a person at its foot still stands on the mountain. */
export function dragonMonumentTop(n: Vec3, pole: Vec3): number | null {
  const dot = poleDot(n, pole);
  if (dot < 0.9995) return null;
  let best: number | null = null;
  for (const block of DRAGON_ROOST_BLOCKS) {
    const dist = (EARTH_RADIUS + DRAGON_ROOST_TOP_M + block.top) / dot;
    const x = n[0] * pole[1] * dist, z = n[2] * dist;
    if (Math.abs(x - block.x) <= block.halfX * (block.taper ?? 1) && Math.abs(z - block.z) <= block.halfZ * (block.taper ?? 1)) {
      const h = dist - EARTH_RADIUS;
      if (best === null || h > best) best = h;
    }
  }
  return best;
}

/** Push a walker out of the drawn blocks at their actual height. The local
 * normal conversion is the same polar rotation used for the meshes. */
export function confineDragonMonument(n: Vec3, pole: Vec3, feet: number, radius: number): Vec3 | null {
  const dot = poleDot(n, pole);
  if (dot < 0.9995) return null;
  const dist = EARTH_RADIUS + feet;
  const y = dist * dot - EARTH_RADIUS - DRAGON_ROOST_TOP_M;
  let x = dist * n[0] * pole[1], z = dist * n[2];
  const ox = x, oz = z;
  for (let pass = 0; pass < 2; pass++) {
    for (const b of DRAGON_ROOST_BLOCKS) {
      // A low plinth is a step, not a barrier.
      if (b.top - b.bottom <= 0.45 || y > b.top - 0.05 || y < b.bottom - 1.6) continue;
      const scale = roostBlockScale(b, y);
      const l = x - (b.x - b.halfX * scale - radius), r = b.x + b.halfX * scale + radius - x;
      const s = z - (b.z - b.halfZ * scale - radius), t = b.z + b.halfZ * scale + radius - z;
      if (Math.min(l, r, s, t) <= 0) continue;
      const m = Math.min(l, r, s, t);
      if (m === l) x -= l; else if (m === r) x += r; else if (m === s) z -= s; else z += t;
    }
  }
  if (x === ox && z === oz) return null;
  const length = Math.hypot(x, dist * dot, z);
  return [x * pole[1] / length, dist * dot * pole[1] / length, z / length];
}

/** Height of the eye over the feet, near enough to tell which stone it is behind (m). */
const CAMERA_OVER_FEET_M = 2;
const CAMERA_GAP_M = 0.4;
const CAMERA_STEPS = 12;

/** How far (0..1) the camera may pull back from `from` towards `to` before
 * it would be inside one of the monument's stones. */
export function monumentCameraReach(from: Vec3, to: Vec3, pole: Vec3, feet: number): number {
  if (poleDot(from, pole) < 0.9995) return 1;
  const inStone = (k: number) => {
    const n = [0, 1, 2].map(i => from[i] + (to[i] - from[i]) * k) as unknown as Vec3;
    const dist = (EARTH_RADIUS + feet + CAMERA_OVER_FEET_M) / Math.hypot(...n);
    const x = dist * n[0] * pole[1], z = dist * n[2];
    const y = dist * poleDot(n, pole) - EARTH_RADIUS - DRAGON_ROOST_TOP_M;
    return DRAGON_ROOST_BLOCKS.some(b => {
      if (y < b.bottom - CAMERA_GAP_M || y > b.top + CAMERA_GAP_M) return false;
      const scale = roostBlockScale(b, y);
      return Math.abs(x - b.x) < b.halfX * scale + CAMERA_GAP_M && Math.abs(z - b.z) < b.halfZ * scale + CAMERA_GAP_M;
    });
  };
  for (let i = 1; i <= CAMERA_STEPS; i++) if (inStone(i / CAMERA_STEPS)) return (i - 1) / CAMERA_STEPS;
  return 1;
}
