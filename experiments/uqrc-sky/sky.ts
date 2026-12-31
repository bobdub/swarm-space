/**
 * uqrc-sky — the Sun, Earth, Moon and planets carried by the field's own gravity.
 *
 * The live world places these bodies with clock formulas (`getEarthPoseAt`).
 * Here a formula gives only the first instant; after that nothing is placed.
 *
 *   ∇²Φ = ρ            the 𝒢_mass term of 𝒪_UQRC (`step3D` in field3D.ts)
 *   v += −∇Φ·dt        the body law of uqrcPhysics.ts, without its damping:
 *   x += v·dt          there is no air between worlds to slow them
 *
 * For separate round masses ∇²Φ = ρ has an exact solution, Φ = −Σ G·M/r, so
 * it is used directly. A grid that held the whole sky would need cells far
 * larger than the Earth. `run.ts` checks that solution against `step3D`.
 *
 * Only + − × ÷ and sqrt are used after the start, which every browser rounds
 * the same way, so every device gets the same sky to the last bit.
 */
import {
  EARTH_RADIUS, EARTH_SPIN_PERIOD, MOON_RADIUS, SOLAR_ORBIT_PERIOD, MOON_ORBIT_PERIOD, SUN_DISTANCE,
  getEarthPoseAt, getMoonOffsetAt, type Vec3,
} from '../../src/lib/brain/earth';
import { PLANETS, PLANET_IDS, WORLD_G, massOf, planetPose } from '../../src/lib/brain/planets';

export const NAMES = ['sun', 'earth', 'moon', ...PLANET_IDS];
export const SUN = 0, EARTH = 1, MOON = 2;
/** How many Earths the Sun weighs. A choice: it only has to dominate. */
export const SUN_EARTHS = 1000;

const GM_EARTH = 9.81 * EARTH_RADIUS ** 2;
const GM_MOON = WORLD_G * massOf(MOON_RADIUS, 3340);
const GM_SUN = GM_EARTH * SUN_EARTHS;
const TAU = Math.PI * 2;
/** Distance at which this much mass gives this period. */
const reach = (gm: number, period: number) => Math.cbrt((gm * period * period) / (TAU * TAU));
export const EARTH_AWAY = reach(GM_SUN + GM_EARTH + GM_MOON, SOLAR_ORBIT_PERIOD);
export const MOON_AWAY = reach(GM_EARTH + GM_MOON, MOON_ORBIT_PERIOD);

/** Spin about the axis, and how much the spin flattens the Earth: (C−A)/C of a turning ball of even density. */
const SPIN = TAU / EARTH_SPIN_PERIOD;
const FLAT = (1.25 * SPIN * SPIN * EARTH_RADIUS ** 3) / GM_EARTH;

export interface Sky { t: number; gm: number[]; x: number[]; v: number[]; axis: Vec3 }

const sub = (a: readonly number[], b: readonly number[]): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: readonly number[]) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
const scale = (a: readonly number[], k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** The start is rounded, so a last-digit difference in cos or sin cannot tell two devices apart. */
const tidy = (n: number) => Math.round(n * 1e6) / 1e6;

/** Position and circular-orbit velocity from two nearby looks at a direction. */
function launch(now: Vec3, soon: Vec3, away: number, gm: number): { x: Vec3; v: Vec3 } {
  const out = scale(now, 1 / len(now));
  const step = sub(soon, now);
  const along = sub(step, scale(out, dot(step, out)));
  return { x: scale(out, away), v: scale(along, Math.sqrt(gm / away) / len(along)) };
}

/**
 * The first instant: today's sky at the shared epoch, every body in the
 * direction it has there and heading the way it heads there. `packed` keeps
 * the live world's distances instead of those its masses ask for.
 */
export function firstSky(packed = false): Sky {
  const a = getEarthPoseAt(0), b = getEarthPoseAt(60);
  const earth = launch(sub(a.center, a.sun), sub(b.center, b.sun), packed ? SUN_DISTANCE : EARTH_AWAY, GM_SUN + GM_EARTH + GM_MOON);
  const moon = launch(getMoonOffsetAt(0), getMoonOffsetAt(60), packed ? len(getMoonOffsetAt(0)) : MOON_AWAY, GM_EARTH + GM_MOON);
  const share = GM_MOON / (GM_EARTH + GM_MOON);
  const add = (p: Vec3, q: Vec3, k: number): Vec3 => [p[0] + q[0] * k, p[1] + q[1] * k, p[2] + q[2] * k];
  const rows = [
    { gm: GM_SUN, x: [0, 0, 0], v: [0, 0, 0] },
    { gm: GM_EARTH, x: add(earth.x, moon.x, -share), v: add(earth.v, moon.v, -share) },
    { gm: GM_MOON, x: add(earth.x, moon.x, 1 - share), v: add(earth.v, moon.v, 1 - share) },
    ...PLANET_IDS.map((id) => {
      const gm = WORLD_G * PLANETS[id].mass;
      const away = (packed ? 1 : EARTH_AWAY / SUN_DISTANCE) * PLANETS[id].orbit;
      return { gm, ...launch(sub(planetPose(id, a).at, a.sun), sub(planetPose(id, b).at, b.sun), away, GM_SUN + gm) };
    }),
  ];
  // Let the whole family's middle stand still, so nothing is nailed down, the Sun included.
  const total = rows.reduce((s, r) => s + r.gm, 0);
  for (const k of ['x', 'v'] as const) for (let c = 0; c < 3; c++) {
    const mid = rows.reduce((s, r) => s + r.gm * r[k][c], 0) / total;
    for (const r of rows) r[k][c] -= mid;
  }
  return {
    t: 0, gm: rows.map((r) => tidy(r.gm)), x: rows.flatMap((r) => r.x.map(tidy)), v: rows.flatMap((r) => r.v.map(tidy)),
    axis: [0, 1, 0], // the live spin at the epoch; from here on only pulls may turn it
  };
}

/** −∇Φ at every body. */
function pull(s: Sky, a: number[]): void {
  a.fill(0);
  for (let i = 0; i < s.gm.length; i++) for (let j = i + 1; j < s.gm.length; j++) {
    const x = s.x[j * 3] - s.x[i * 3], y = s.x[j * 3 + 1] - s.x[i * 3 + 1], z = s.x[j * 3 + 2] - s.x[i * 3 + 2];
    const r2 = x * x + y * y + z * z, k = 1 / (r2 * Math.sqrt(r2));
    const p = s.gm[j] * k, q = s.gm[i] * k;
    a[i * 3] += x * p; a[i * 3 + 1] += y * p; a[i * 3 + 2] += z * p;
    a[j * 3] -= x * q; a[j * 3 + 1] -= y * q; a[j * 3 + 2] -= z * q;
  }
}

/** The Sun and Moon pull on the Earth's slight bulge and slowly turn its axis. */
function lean(s: Sky, dt: number): void {
  for (const i of [SUN, MOON]) {
    const d = sub(s.x.slice(i * 3, i * 3 + 3), s.x.slice(EARTH * 3, EARTH * 3 + 3)), r = len(d), u = scale(d, 1 / r), n = s.axis;
    const k = ((3 * s.gm[i] * FLAT) / (SPIN * r * r * r)) * dot(u, n) * dt;
    const m: Vec3 = [n[0] + k * (u[1] * n[2] - u[2] * n[1]), n[1] + k * (u[2] * n[0] - u[0] * n[2]), n[2] + k * (u[0] * n[1] - u[1] * n[0])];
    s.axis = scale(m, 1 / len(m));
  }
}

const CBRT2 = 1.2599210498948732;
const W1 = 1 / (2 - CBRT2), W0 = -CBRT2 * W1;
const scratch: number[] = [];

/** One step (s), fourth order, and the kind whose energy error does not pile up. */
export function step(s: Sky, dt: number): void {
  scratch.length = s.x.length;
  for (const w of [W1, W0, W1]) {
    const h = w * dt;
    for (let i = 0; i < s.x.length; i++) s.x[i] += s.v[i] * h * 0.5;
    pull(s, scratch);
    for (let i = 0; i < s.x.length; i++) { s.v[i] += scratch[i] * h; s.x[i] += s.v[i] * h * 0.5; }
  }
  lean(s, dt);
  s.t += dt;
}

/** Kinetic plus potential (in units of G·kg). */
export function energy(s: Sky): number {
  let e = 0;
  for (let i = 0; i < s.gm.length; i++) {
    e += 0.5 * s.gm[i] * dot(s.v.slice(i * 3, i * 3 + 3), s.v.slice(i * 3, i * 3 + 3));
    for (let j = 0; j < i; j++) e -= (s.gm[i] * s.gm[j]) / apart(s, i, j);
  }
  return e;
}
export const apart = (s: Sky, i: number, j: number) => len(sub(s.x.slice(i * 3, i * 3 + 3), s.x.slice(j * 3, j * 3 + 3)));
/** Sine of the Sun's height over the Earth's equator, by the axis as it is now. */
export function sunSine(s: Sky): number {
  const d = sub(s.x.slice(0, 3), s.x.slice(3, 6));
  return dot(d, s.axis) / len(d);
}
