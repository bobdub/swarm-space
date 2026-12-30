/**
 * emberIsleSite — where the island of Ember's Brew lies: in the open sea a
 * short flight from the polar dragons' roost.
 *
 * Its centre is `EMBER_ISLE_FROM_POLE_M` from the South Pole, so its nearest
 * shore stays outside the dragons' patrol (`dragons.ts`) while they fly in
 * plain view. That far south everything is ice, so the island and the water
 * round it are thawed: every reader of the ice asks `polarIce.ts`, and the
 * Earth shader thaws the same circle (`EMBER_THAW_GLSL`).
 *
 * Constants only, so `earth.ts` can register the island without a cycle.
 */
import type { Vec3 } from '../earth';

/** Kept here as a number: `earth.ts` imports this file. Checked in the tests. */
const PLANET_RADIUS_M = 1700;
const FROM_POLE_M = 450;
/** Bearing round the pole with the most open water: no other land for over 250 m from its shore. */
const BEARING = (40 * Math.PI) / 180;

/** Waterline radius (m) before the coast wobbles. */
export const EMBER_ISLE_RADIUS_M = 190;
export const EMBER_ISLE_NAME = "Ember's Brew";

const a = FROM_POLE_M / PLANET_RADIUS_M;

/** Earth-local unit normal at the island's middle. */
export const EMBER_ISLE_CENTRE: Vec3 = [Math.sin(a) * Math.cos(BEARING), -Math.cos(a), Math.sin(a) * Math.sin(BEARING)];

/** The ice has gone completely this far from the middle, and is whole again from the outer distance (m). */
export const EMBER_THAW_INNER_M = EMBER_ISLE_RADIUS_M * 1.25;
export const EMBER_THAW_OUTER_M = EMBER_ISLE_RADIUS_M * 1.6;
const THAW_EDGE = Math.cos((EMBER_THAW_INNER_M + EMBER_THAW_OUTER_M) / 2 / PLANET_RADIUS_M);

/** Is this Earth-local unit normal inside the thaw round the island? */
export function isEmberThaw(n: Vec3): boolean {
  const c = EMBER_ISLE_CENTRE;
  return n[0] * c[0] + n[1] * c[1] + n[2] * c[2] > THAW_EDGE;
}

/** `emberThaw(n)`: 1 where the ice has gone, 0 where it is whole. */
export const EMBER_THAW_GLSL = /* glsl */ `
  float emberThaw(vec3 n) {
    float m = distance(n, vec3(${EMBER_ISLE_CENTRE.map((v) => v.toFixed(7)).join(', ')})) * ${PLANET_RADIUS_M.toFixed(1)};
    return 1.0 - smoothstep(${EMBER_THAW_INNER_M.toFixed(1)}, ${EMBER_THAW_OUTER_M.toFixed(1)}, m);
  }
`;
