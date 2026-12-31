/**
 * emberIsleSite — where the land of Ember's Brew lies: a continent of its own
 * with the dragons' mountain at its far south.
 *
 * On 1 January 2027 the owner asked for five times the land, growing towards
 * the roost, and then for a full continent with the roost at its extreme south,
 * as on the story's map: so it is discs run together (`EMBER_ISLE_LANDS`),
 * from the far shore to the mountain's foot. The village's
 * middle is `FROM_POLE_M` from the South Pole. The land is as wide as the map
 * from the book, which is laid over all of it (`emberIslePlan.ts`).
 * The Earth is polar ice from here southwards, so it thaws a circle round each,
 * for the eye (`EMBER_THAW_GLSL`) and for every rule of the ice (`isPolarIce`).
 * The top of the mountain keeps its snow.
 *
 * Constants only, so `earth.ts` can register the island without a cycle.
 */
import type { Vec3 } from '../earth';

/** Kept here as a number: `earth.ts` imports this file. Checked in the tests. */
const PLANET_RADIUS_M = 1700;
const FROM_POLE_M = 1100;
/** Bearing round the pole with the most open water. */
const BEARING = (175 * Math.PI) / 180;
/** `m` metres from the South Pole, and `aside` metres to the plan's right of the line from there to the village. */
const offPole = (m: number, aside = 0): Vec3 => {
  const a = m / PLANET_RADIUS_M, b = BEARING + aside / (PLANET_RADIUS_M * Math.sin(a));
  return [Math.sin(a) * Math.cos(b), -Math.cos(a), Math.sin(a) * Math.sin(b)];
};

export const EMBER_ISLE_NAME = "Ember's Brew";

/** Earth-local unit normal at the village's middle. */
export const EMBER_ISLE_CENTRE: Vec3 = offPole(FROM_POLE_M);

/** The land: each disc's middle and its waterline radius (m) before the coast wobbles. */
export const EMBER_ISLE_LANDS: readonly { center: Vec3; radiusM: number }[] = [
  { center: EMBER_ISLE_CENTRE, radiusM: 366 },
  // The far shore, left and right.
  { center: offPole(1230, -270), radiusM: 330 },
  { center: offPole(1230, 230), radiusM: 330 },
  { center: offPole(1270, -20), radiusM: 320 },
  // Coast to coast past the scarecrow's and the lake.
  { center: offPole(900, -260), radiusM: 330 },
  { center: offPole(900, 230), radiusM: 330 },
  // Where those would leave a dip: down the river behind the bar, and above the pumpkins.
  { center: offPole(1050, 380), radiusM: 260 },
  { center: offPole(740, 20), radiusM: 330 },
  // The gate's country, and on to the mountain's foot.
  { center: offPole(600, -170), radiusM: 320 },
  { center: offPole(600, 220), radiusM: 320 },
  { center: offPole(430, 50), radiusM: 280 },
];

/** The ice has gone completely this far past a disc's waterline, and is whole again from the second distance (m). */
export const EMBER_THAW_M = [30, 110] as const;
const NEAR = EMBER_ISLE_LANDS.map((l) => Math.cos((l.radiusM + EMBER_THAW_M[1]) / PLANET_RADIUS_M));

/** Is this Earth-local unit normal on the island, or in the water round it? */
export function isByEmberIsle(n: Vec3): boolean {
  return EMBER_ISLE_LANDS.some(({ center: c }, i) => n[0] * c[0] + n[1] * c[1] + n[2] * c[2] > NEAR[i]);
}

/** |n.y| at and above which dry ground is polar ice. */
const ICE_LATITUDE_ABS = 0.92;
const HALF_THAWED = EMBER_ISLE_LANDS.map((l) => Math.cos((l.radiusM + (EMBER_THAW_M[0] + EMBER_THAW_M[1]) / 2) / PLANET_RADIUS_M));

/** Is this Earth-local unit normal on the polar ice (from latitude |n.y| = `from`)? Not where Ember's Brew has thawed it. */
export function isPolarIce(n: Vec3, from = ICE_LATITUDE_ABS): boolean {
  if (Math.abs(n[1]) < from) return false;
  return !EMBER_ISLE_LANDS.some(({ center: c }, i) => n[0] * c[0] + n[1] * c[1] + n[2] * c[2] > HALF_THAWED[i]);
}

/** `emberThaw(n)`: 1 where the ice has gone, 0 where it is whole. */
export const EMBER_THAW_GLSL = /* glsl */ `
  float emberThaw(vec3 n) {
    float past = 1e6;
    ${EMBER_ISLE_LANDS.map((l) => `past = min(past, distance(n, vec3(${l.center.map((v) => v.toFixed(7)).join(', ')})) * ${PLANET_RADIUS_M.toFixed(1)} - ${l.radiusM.toFixed(1)});`).join('\n    ')}
    return 1.0 - smoothstep(${EMBER_THAW_M[0].toFixed(1)}, ${EMBER_THAW_M[1].toFixed(1)}, past);
  }
`;
