/**
 * What a rooted body of the village pond grows into. Drawing and clicking
 * only: the kernel never reads this.
 *
 * Water shapes a plant by where it stands, as it does real ones. In the
 * shallows it stands up out of the water as a cattail. In deeper water it lies
 * on the surface as a water lily, or stays under it as ribbons of waterweed.
 * A body that absorbs its food rather than making it needs no light, so it is
 * always waterweed. Every device works this out from the same body.
 */
import { SPROUT_TICKS } from './constants';
import { clamp01 } from './operators';

export type PondHabit = 'cattail' | 'lily' | 'weed';

/** Water no deeper than this (m) is wadeable for a cattail. */
export const CATTAIL_MAX_WATER_M = 1.25;
/** Share of the plants in deeper water that spread pads on it. */
export const LILY_SHARE = 0.65;
/** No pad's middle lies farther than this (m) from the pond's: the bank begins beyond. */
export const PAD_REACH_M = 4.9;

/** An evenly spread number in [0, 1) for a rooted body's place: it never moves, so it keeps it. */
export function placeShare(x: number, z: number, salt = 0): number {
  const v = Math.sin(x * 127.1 + z * 311.7 + salt * 74.7) * 43758.5453;
  return v - Math.floor(v);
}

/** `makes` is the body's trophic axis: 1 makes all its food, 0 absorbs it all. */
export function pondHabit(water: number, makes: number, x: number, z: number): PondHabit {
  if (makes < 0.5) return 'weed';
  if (water <= CATTAIL_MAX_WATER_M) return 'cattail';
  return placeShare(x, z) < LILY_SHARE ? 'lily' : 'weed';
}

/** How far it has grown, in [0, 1], from its age in ticks. */
export function pondGrowth(age: number): number {
  const u = clamp01(age / SPROUT_TICKS);
  return u * u * (3 - 2 * u);
}

/** Height (m) of its top over the bed. `neck` is its inherited stem, in [0, 1]. */
export function pondPlantHeight(habit: PondHabit, water: number, neck: number, grown: number): number {
  if (habit === 'cattail') return (water + 0.75 + 0.7 * neck) * (0.15 + 0.85 * grown);
  if (habit === 'lily') return water * (0.2 + 0.8 * grown);
  return water * (0.5 + 0.4 * neck) * (0.2 + 0.8 * grown);
}

/** Radius (m) of a grown lily's pads, from the inherited spread of its leaves. */
export function padRadius(spread: number): number {
  return 0.2 + 0.16 * spread;
}

/** How far (m) a plant reaches sideways at its top. */
export function pondPlantReach(habit: PondHabit, spread: number): number {
  return habit === 'lily' ? padRadius(spread) * 3 : 0.25;
}
