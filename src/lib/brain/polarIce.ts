/**
 * polarIce — where the ground is polar ice. The one rule for the surface
 * class, the beach and the map; the Earth shader draws the same cap.
 */
import type { Vec3 } from './earth';
import { isEmberThaw } from './emberIsle/emberIsleSite';

/** |n.y| at and above which the ground counts as the polar cap. */
const ICE_LATITUDE_ABS = 0.92;

/** True on the polar caps, except in the thaw round Ember's Brew. */
export function isPolarIce(n: Vec3): boolean {
  return Math.abs(n[1]) >= ICE_LATITUDE_ABS && !isEmberThaw(n);
}
