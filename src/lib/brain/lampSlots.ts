/**
 * Which lamps light the world this frame.
 *
 * Every point light in the scene is worked out for every lit pixel in it,
 * near the lamp or not, and one more or one fewer makes the graphics card
 * rebuild every lit material, which freezes the picture. So the scene holds
 * a fixed number of lights, and they stand in for the lamps that matter
 * most from where the viewer is.
 */
export const LAMP_SLOTS = 8;

export interface LampReach {
  /** Brightness; a lamp that is off has none. */
  intensity: number;
  /** How far its light goes (m). */
  distance: number;
  /** How far it is from the viewer (m). */
  away: number;
}

/** How much of the view a lamp lights: its strength, over the size its lit circle looks from here. */
export function lampWeight(l: LampReach): number {
  return Math.max(0, l.intensity) * (l.distance / Math.max(1, l.away)) ** 2;
}

/** The lamps to light, strongest first; never one that is off. */
export function chooseLamps<T extends LampReach>(lamps: readonly T[], slots = LAMP_SLOTS): T[] {
  return lamps
    .filter((l) => lampWeight(l) > 0)
    .sort((a, b) => lampWeight(b) - lampWeight(a))
    .slice(0, slots);
}
