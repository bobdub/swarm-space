/**
 * pondFish — where a pond fish swims, on the shared Earth clock.
 *
 * Each fish keeps to a home spot (its block, which the bucket and every
 * other rule reads) and wanders round it on a slow closed-form path, so
 * every peer sees it in the same place and nothing is sent. It stays in
 * the water by construction: its path never leaves `FISH_RANGE_M` of the
 * pond's centre, and its height is a share of the water between a margin
 * under the surface and a margin over the bed below it.
 */
import { POND_CENTRE } from './pond';
import { getPondCarve, pondDepthAt, pondNormal } from './pondCarve';

/** How far from its home spot a fish strays (m). */
export const FISH_WANDER_M = 0.9;
/** No fish swims further than this from the pond's centre (m). */
export const FISH_RANGE_M = 4.7;
/** Clear water kept over a fish's back and under its belly (m). */
export const FISH_MARGIN_M = 0.16;

export interface FishPose {
  /** Metres right and forward in the village frame. */
  x: number;
  z: number;
  /** Metres below the water's surface (positive down). */
  depth: number;
}

function phase(id: string, salt: number): number {
  let h = (2166136261 ^ salt) >>> 0;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619) >>> 0;
  return (h / 0x100000000) * Math.PI * 2;
}

/** Where the fish `id`, at home at (`homeX`, `homeZ`) in the village frame, is at shared time `t` (s). */
export function pondFishAt(id: string, homeX: number, homeZ: number, t: number): FishPose {
  const a = phase(id, 1), b = phase(id, 2), c = phase(id, 3);
  // Two slow turns per axis: a loop that never quite repeats. Their
  // amplitudes keep the whole path within FISH_WANDER_M of home.
  const k = FISH_WANDER_M / Math.SQRT2;
  let x = homeX - POND_CENTRE.right + k * (0.7 * Math.sin(0.23 * t + a) + 0.3 * Math.sin(0.61 * t + b));
  let z = homeZ - POND_CENTRE.forward + k * (0.7 * Math.sin(0.19 * t + b) + 0.3 * Math.sin(0.53 * t + c));
  const s = Math.hypot(x, z);
  if (s > FISH_RANGE_M) { x *= FISH_RANGE_M / s; z *= FISH_RANGE_M / s; }
  const water = pondDepthAt(pondNormal(getPondCarve(), x, z));
  const share = 0.5 + 0.4 * Math.sin(0.11 * t + c);
  const depth = FISH_MARGIN_M + Math.max(0, water - 2 * FISH_MARGIN_M) * share;
  return { x: x + POND_CENTRE.right, z: z + POND_CENTRE.forward, depth };
}

/** How far the body swings to either side as it swims (rad). */
const SWAY_RAD = 0.16;

/** How grown a fish is at pose time `t` (s), 0–1, from its block's meta. */
export function fishGrowth(meta: Record<string, unknown> | undefined, t: number): number {
  const born = meta?.bornAtS, grow = meta?.growS;
  if (typeof born !== 'number' || typeof grow !== 'number' || !(grow > 0)) return 1;
  return Math.min(1, Math.max(0, (t - born) / grow));
}

/** Size it is drawn at: a fry starts at a quarter, a heavier line grows bigger. */
export function fishScale(meta: Record<string, unknown> | undefined, t: number): number {
  const mass = typeof meta?.bodyMass === 'number' ? meta.bodyMass : 0.35;
  return (0.8 + 0.6 * mass) * (0.25 + 0.75 * fishGrowth(meta, t));
}

/** What a fish's block tells about it. */
export interface FishHome {
  id: string;
  rightOffset: number;
  forwardOffset: number;
  upOffset: number;
}

/**
 * The same swim in the frame the fish's block is drawn in
 * (`blockFrame.ts`): x is up × forward there, which need not be the way the
 * village frame's `right` points. `yaw` turns a fish modelled nose along +x
 * the way it is going.
 */
export function pondFishInBlock(fish: FishHome, t: number): { x: number; y: number; z: number; yaw: number } {
  const { center: u, right: r, forward: f } = getPondCarve();
  const side = Math.sign(
    (u[1] * f[2] - u[2] * f[1]) * r[0] + (u[2] * f[0] - u[0] * f[2]) * r[1] + (u[0] * f[1] - u[1] * f[0]) * r[2],
  );
  const { rightOffset, forwardOffset } = fish;
  const here = pondFishAt(fish.id, rightOffset, forwardOffset, t);
  const next = pondFishAt(fish.id, rightOffset, forwardOffset, t + 0.2);
  // The block sits `upOffset` over the bed; the fish's depth counts from the surface.
  const water = pondDepthAt(pondNormal(getPondCarve(), rightOffset - POND_CENTRE.right, forwardOffset - POND_CENTRE.forward));
  return {
    x: side * (here.x - rightOffset),
    y: water - here.depth - fish.upOffset,
    z: here.z - forwardOffset,
    yaw: Math.atan2(here.z - next.z, side * (next.x - here.x)) + SWAY_RAD * Math.sin(5 * t + rightOffset * 7),
  };
}
