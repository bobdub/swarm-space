/**
 * emberIsleSite — where the island of Ember's Brew lies: in the open sea off
 * the dragons' mountain.
 *
 * Its centre is `FROM_POLE_M` from the South Pole: far enough north for a real
 * sunrise (nearer than about 1 km the Sun never clears the horizon; it is so
 * close that it stands lower than its direction from the Earth's centre says),
 * and near enough to see the mountain and Ember's Throne over the horizon.
 * The Earth shader fades to polar ice from here southwards, so it thaws a
 * circle round the island (`EMBER_THAW_GLSL`); no rule of the ice reaches it.
 *
 * Constants only, so `earth.ts` can register the island without a cycle.
 */
import type { Vec3 } from '../earth';

/** Kept here as a number: `earth.ts` imports this file. Checked in the tests. */
const PLANET_RADIUS_M = 1700;
const FROM_POLE_M = 1200;
/** Bearing round the pole with the most open water: no other land within 500 m of its middle. */
const BEARING = (175 * Math.PI) / 180;

/** Waterline radius (m) before the coast wobbles. */
export const EMBER_ISLE_RADIUS_M = 190;
export const EMBER_ISLE_NAME = "Ember's Brew";

const a = FROM_POLE_M / PLANET_RADIUS_M;

/** Earth-local unit normal at the island's middle. */
export const EMBER_ISLE_CENTRE: Vec3 = [Math.sin(a) * Math.cos(BEARING), -Math.cos(a), Math.sin(a) * Math.sin(BEARING)];

/** The ice has gone completely this far from the middle, and is whole again from the outer distance (m). */
export const EMBER_THAW_INNER_M = EMBER_ISLE_RADIUS_M * 1.25;
export const EMBER_THAW_OUTER_M = EMBER_ISLE_RADIUS_M * 1.6;
const NEAR = Math.cos(EMBER_THAW_OUTER_M / PLANET_RADIUS_M);

/** Is this Earth-local unit normal on the island, or in the water round it? */
export function isByEmberIsle(n: Vec3): boolean {
  const c = EMBER_ISLE_CENTRE;
  return n[0] * c[0] + n[1] * c[1] + n[2] * c[2] > NEAR;
}

/** `emberThaw(n)`: 1 where the ice has gone, 0 where it is whole. */
export const EMBER_THAW_GLSL = /* glsl */ `
  float emberThaw(vec3 n) {
    float m = distance(n, vec3(${EMBER_ISLE_CENTRE.map((v) => v.toFixed(7)).join(', ')})) * ${PLANET_RADIUS_M.toFixed(1)};
    return 1.0 - smoothstep(${EMBER_THAW_INNER_M.toFixed(1)}, ${EMBER_THAW_OUTER_M.toFixed(1)}, m);
  }
`;
