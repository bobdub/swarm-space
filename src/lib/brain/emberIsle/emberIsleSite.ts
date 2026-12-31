/**
 * emberIsleSite — where the island of Ember's Brew lies: in the open sea off
 * the dragons' mountain.
 *
 * On 1 January 2027 the owner asked for five times the land, growing towards
 * the roost, with the village at that end: so it is two discs run together,
 * the village's and a wild one behind it (`EMBER_ISLE_LANDS`). The village's
 * middle is `FROM_POLE_M` from the South Pole, as near as leaves it a real
 * sunrise, which the owner asked for too. Nearer than about 1 km the Sun never
 * clears the horizon; it is so close that it stands lower than its direction
 * from the Earth's centre says.
 * The Earth shader fades to polar ice from here southwards, so it thaws a
 * circle round each (`EMBER_THAW_GLSL`); no rule of the ice reaches them.
 *
 * Constants only, so `earth.ts` can register the island without a cycle.
 */
import type { Vec3 } from '../earth';

/** Kept here as a number: `earth.ts` imports this file. Checked in the tests. */
const PLANET_RADIUS_M = 1700;
const FROM_POLE_M = 1100;
/** Bearing round the pole with the most open water. */
const BEARING = (175 * Math.PI) / 180;
const offPole = (m: number): Vec3 => {
  const a = m / PLANET_RADIUS_M;
  return [Math.sin(a) * Math.cos(BEARING), -Math.cos(a), Math.sin(a) * Math.sin(BEARING)];
};

export const EMBER_ISLE_NAME = "Ember's Brew";

/** Earth-local unit normal at the village's middle. */
export const EMBER_ISLE_CENTRE: Vec3 = offPole(FROM_POLE_M);

/** The land: each disc's middle and its waterline radius (m) before the coast wobbles. */
export const EMBER_ISLE_LANDS: readonly { center: Vec3; radiusM: number }[] = [
  { center: EMBER_ISLE_CENTRE, radiusM: 366 },
  { center: offPole(1290), radiusM: 313 },
];

/** The ice has gone completely this far past a disc's waterline, and is whole again from the second distance (m). */
export const EMBER_THAW_M = [30, 110] as const;
const NEAR = EMBER_ISLE_LANDS.map((l) => Math.cos((l.radiusM + EMBER_THAW_M[1]) / PLANET_RADIUS_M));

/** Is this Earth-local unit normal on the island, or in the water round it? */
export function isByEmberIsle(n: Vec3): boolean {
  return EMBER_ISLE_LANDS.some(({ center: c }, i) => n[0] * c[0] + n[1] * c[1] + n[2] * c[2] > NEAR[i]);
}

/** `emberThaw(n)`: 1 where the ice has gone, 0 where it is whole. */
export const EMBER_THAW_GLSL = /* glsl */ `
  float emberThaw(vec3 n) {
    float past = 1e6;
    ${EMBER_ISLE_LANDS.map((l) => `past = min(past, distance(n, vec3(${l.center.map((v) => v.toFixed(7)).join(', ')})) * ${PLANET_RADIUS_M.toFixed(1)} - ${l.radiusM.toFixed(1)});`).join('\n    ')}
    return 1.0 - smoothstep(${EMBER_THAW_M[0].toFixed(1)}, ${EMBER_THAW_M[1].toFixed(1)}, past);
  }
`;
