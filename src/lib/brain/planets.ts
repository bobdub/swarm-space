/**
 * planets — three small worlds far out round the Sun, each a place to stand.
 *
 * A planet is given only what it is: how large, how dense, how far from the
 * Sun and how long its day is. The rest follows from that by the same laws
 * for all of them:
 *
 * - Its mass is its volume times its density, and its pull is what that mass
 *   makes at its ground: G·M/r², weaker as you rise. G is set by the Earth,
 *   whose size, density and pull here are known (`WORLD_G`). The Moon's own
 *   figure comes out of the same sum to within one part in fifty.
 * - Its year follows from its distance as Kepler's third law has it.
 * - It turns about its own axis, and its frame turns with it, so the ground
 *   carries you, the stars wheel over and the Sun rises and sets. The spin
 *   lightens you a little at the equator (`pullAt`).
 *
 * Where it is and how it lies come from the shared clock, and its ground from
 * a fixed seed, so every player stands on the same hills and nothing is sent.
 */
import {
  EARTH_RADIUS, SOLAR_ORBIT_PERIOD, SUN_DISTANCE, getEarthPose, quatRotate, type EarthPose, type Vec3,
} from './earth';
import { registerFooting, type Frame } from './footing';
import { digPools } from './planetPools';
import { globeFooting, makeGlobe, seeded, type Globe } from './globe';

export type PlanetId = 'cindra' | 'verdane' | 'nivara';

interface Matter {
  id: PlanetId;
  name: string;
  /** Mean radius (m) and density (kg/m³). */
  radius: number;
  density: number;
  /** From the Sun (m), how far its orbit leans (rad), and where on it the planet was at the epoch (rad). */
  orbit: number;
  lean: number;
  phase: number;
  /** One turn against the stars (s), and its north (world, unit). */
  day: number;
  north: Vec3;
  /** Ground steeper than this (m down for each m along) is a cliff you fall from; without it feet follow any slope. */
  cliff?: number;
  /** Height (m) of its ground over `radius`, before it is cut into triangles. */
  shape(n: Vec3): number;
}

export interface Planet extends Matter {
  /** kg. */
  mass: number;
  /** Pull at `radius` (m/s²), not counting the spin. */
  gravity: number;
  /** One round of the Sun (s). */
  year: number;
  /** The fastest you walk there (m/s). */
  pace: number;
  globe: Globe;
}

// ── What a mass pulls ───────────────────────────────────────────────

/** The Earth's pull at its ground (m/s²; `GRAVITY` in uqrcPhysics.ts) and mean density (kg/m³). */
const EARTH_PULL = 9.81;
const EARTH_DENSITY = 5514;
export const massOf = (radius: number, density: number): number => (4 / 3) * Math.PI * radius ** 3 * density;
/** The constant of gravity that gives this small Earth its pull (m³/(kg·s²)). */
export const WORLD_G = (EARTH_PULL * EARTH_RADIUS ** 2) / massOf(EARTH_RADIUS, EARTH_DENSITY);
export const gravityOf = (mass: number, r: number): number => (WORLD_G * mass) / (r * r);

/** The pull (m/s², towards its middle) at a point of a planet's frame, less what its spin takes off. */
export function pullAt(p: Pick<Planet, 'mass' | 'day'>, c: Vec3): number {
  const r = Math.hypot(c[0], c[1], c[2]);
  const spin = (Math.PI * 2) / p.day;
  // The part of ω²·(distance from the axis) that points straight up.
  return gravityOf(p.mass, r) - (spin * spin * (c[0] * c[0] + c[2] * c[2])) / r;
}

/** Its pull holds a body this high over its ground (m). */
export const PLANET_REACH_M = 260;
/** The Moon's walking pace (m/s) and pull: the lighter you are, the slower you must go to keep your feet on the ground. */
const LIGHT_PACE = 7;
const LIGHT_PULL = 1.62;
const PACE_MAX = 13;

// ── Their ground ────────────────────────────────────────────────────

/** Smooth noise (0..1) that is the same on every device. Cindra's shader does the same sum (`cindraLava.ts`). */
export function noise(seed: number) {
  const at = (x: number, y: number, z: number) => {
    let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x9e3779b1) ^ seed;
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  return (n: Vec3, scale: number): number => {
    const [x, y, z] = [n[0] * scale, n[1] * scale, n[2] * scale];
    const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
    const [u, v, w] = [x - i, y - j, z - k].map((t) => t * t * (3 - 2 * t));
    return mix(
      mix(mix(at(i, j, k), at(i + 1, j, k), u), mix(at(i, j + 1, k), at(i + 1, j + 1, k), u), v),
      mix(mix(at(i, j, k + 1), at(i + 1, j, k + 1), u), mix(at(i, j + 1, k + 1), at(i + 1, j + 1, k + 1), u), v),
      w,
    );
  };
}
export const smooth = (low: number, high: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - low) / (high - low)));
  return t * t * (3 - 2 * t);
};
/** 1 along the line where noise crosses its middle, falling to 0 within `width`. */
const vein = (x: number, width: number) => 1 - smooth(0, width, Math.abs(x - 0.5));

interface Spot { n: Vec3; radius: number; height: number }
function spots(seed: number, count: number, radius: [number, number], height: [number, number]): Spot[] {
  const rnd = seeded(seed);
  return Array.from({ length: count }, () => {
    const y = rnd() * 2 - 1;
    const a = rnd() * Math.PI * 2;
    const s = Math.sqrt(1 - y * y);
    const k = rnd();
    return { n: [s * Math.cos(a), y, s * Math.sin(a)], radius: radius[0] + (radius[1] - radius[0]) * k, height: height[0] + (height[1] - height[0]) * k };
  });
}
/** How far (in its radii) a direction is from a spot's middle; beyond 1 it is out of it. */
const offSpot = (n: Vec3, s: Spot, world: number) =>
  (Math.acos(Math.min(1, n[0] * s.n[0] + n[1] * s.n[1] + n[2] * s.n[2])) * world) / s.radius;

/** Cindra: dark plains between broken ridges, and burnt-out cones with a bowl at the top, a few of them full of warm water. */
const CINDRA_R = 560;
export const CINDRA_CONES: readonly Spot[] = spots(0xc1d7a, 14, [58, 105], [18, 38]);
function cindraShape() {
  const a = noise(0x51);
  return (n: Vec3): number => {
    let h = 3 * a(n, 4) + 0.8 * a(n, 17);
    const ridge = 1 - Math.abs(2 * a(n, 7.3) - 1);
    h += 15 * ridge ** 5 * smooth(0.5, 0.68, a(n, 2.6));
    for (const c of CINDRA_CONES) {
      const x = offSpot(n, c, CINDRA_R);
      if (x < 1) h += c.height * (1 - x) ** 1.5 - c.height * 0.75 * (1 - smooth(0, 0.24, x));
    }
    return digPools('cindra', n, h, CINDRA_R);
  };
}

/** The steep sides of Verdane's tablelands, about 35 degrees and more. The gentler ones can be walked down. */
export const VERDANE_CLIFF = 0.7;
/** Verdane: copper-green tablelands in steps, with rippled flats between, and a few pools (`planetPools.ts`). */
const VERDANE_R = 640;
function verdaneShape() {
  const a = noise(0x92);
  const STEP = 9;
  return (n: Vec3): number => {
    const rise = (0.7 * a(n, 3.1) + 0.3 * a(n, 8.7)) * 5;
    const floor = Math.floor(rise);
    const h = (floor + smooth(0.72, 0.98, rise - floor)) * STEP - 2 * STEP + 0.7 * a(n, 26) + 0.35 * Math.sin(n[0] * 60 + 9 * a(n, 6));
    return digPools('verdane', n, h, VERDANE_R);
  };
}

/** Nivara: a smooth shell of ice, split by long sunken cracks with a little meltwater in them, and heaved up in low domes. */
const NIVARA_R = 700;
const NIVARA_DOMES = spots(0x1ce, 26, [50, 110], [5, 13]);
function nivaraShape() {
  const a = noise(0x2b);
  return (n: Vec3): number => {
    let h = 2.2 * a(n, 3) + 0.5 * a(n, 15);
    h -= 6 * vein(a(n, 3.7), 0.035) + 3 * vein(a([n[2], n[0], n[1]], 6.1), 0.04);
    for (const d of NIVARA_DOMES) {
      const x = offSpot(n, d, NIVARA_R);
      if (x < 1) h += d.height * (1 - x * x) ** 2;
    }
    return digPools('nivara', n, h, NIVARA_R);
  };
}

// ── The three of them ───────────────────────────────────────────────

const tilted = (lean: number, way: number): Vec3 => [Math.sin(lean) * Math.cos(way), Math.cos(lean), Math.sin(lean) * Math.sin(way)];
const MINUTE = 60;

const MATTER: readonly Matter[] = [
  // A small heart of iron: the heaviest going of the three.
  { id: 'cindra', name: 'Cindra', radius: CINDRA_R, density: 7900, orbit: 27_000, lean: 0.07, phase: 5.2, day: 45 * MINUTE, north: tilted(0.1, 0.4), shape: cindraShape() },
  // Rock, and the shortest day.
  { id: 'verdane', name: 'Verdane', radius: VERDANE_R, density: 4900, orbit: 35_000, lean: -0.11, phase: 1.3, day: 24 * MINUTE, north: tilted(0.42, 2.1), cliff: VERDANE_CLIFF, shape: verdaneShape() },
  // Ice over a little stone, and the lightest.
  { id: 'nivara', name: 'Nivara', radius: NIVARA_R, density: 2300, orbit: 44_000, lean: 0.16, phase: 3.4, day: 80 * MINUTE, north: tilted(0.65, 4.4), shape: nivaraShape() },
];

/** Cells round each: about 9 to 11 m. */
const ROUND = 400;

export const PLANETS: Readonly<Record<PlanetId, Planet>> = Object.fromEntries(MATTER.map((m) => {
  const mass = massOf(m.radius, m.density);
  const gravity = gravityOf(mass, m.radius);
  return [m.id, {
    ...m, mass, gravity,
    year: SOLAR_ORBIT_PERIOD * (m.orbit / SUN_DISTANCE) ** 1.5,
    pace: Math.min(PACE_MAX, LIGHT_PACE * Math.sqrt(gravity / LIGHT_PULL)),
    globe: makeGlobe(m.radius, ROUND, m.shape),
  }];
})) as Record<PlanetId, Planet>;
export const PLANET_IDS = MATTER.map((m) => m.id);
export const isPlanet = (x: unknown): x is PlanetId => PLANET_IDS.some((id) => id === x);

// ── Where they are ──────────────────────────────────────────────────

/** A planet's middle and axes, along the world's own axes. */
export interface PlanetPose { at: Vec3; x: Vec3; y: Vec3; z: Vec3 }
type When = Pick<EarthPose, 'sun' | 'seconds'>;

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function work(p: Planet, { sun, seconds }: When): PlanetPose {
  // Round the Sun the way the Earth goes.
  const a = p.phase + (seconds / p.year) * Math.PI * 2;
  const [c, s] = [Math.cos(a) * p.orbit, -Math.sin(a) * p.orbit];
  const at: Vec3 = [sun[0] + c, sun[1] - s * Math.sin(p.lean), sun[2] + s * Math.cos(p.lean)];
  // And about its own north, the same way round.
  const turn = (seconds / p.day) * Math.PI * 2;
  const y = p.north;
  const l = Math.hypot(y[1], y[0]);
  const e: Vec3 = [y[1] / l, -y[0] / l, 0];
  const f = cross(e, y);
  const [ct, st] = [Math.cos(turn), Math.sin(turn)];
  const x = e.map((v, i) => v * ct - f[i] * st) as Vec3;
  return { at, x, y, z: cross(x, y) };
}

/** One pose of the sky is asked after many times over: by each body, wall and eye. */
const known = new WeakMap<When, Partial<Record<PlanetId, PlanetPose>>>();
export function planetPose(id: PlanetId, pose: When = getEarthPose()): PlanetPose {
  let all = known.get(pose);
  if (!all) known.set(pose, all = {});
  return all[id] ??= work(PLANETS[id], pose);
}

const frames = new WeakMap<EarthPose, Partial<Record<PlanetId, Frame>>>();
/** A planet's frame, Earth-local. */
export function planetFrame(id: PlanetId, pose: EarthPose = getEarthPose()): Frame {
  let all = frames.get(pose);
  if (!all) frames.set(pose, all = {});
  return all[id] ??= (() => {
    const { at, x, y, z } = planetPose(id, pose);
    const spin = (v: Vec3) => quatRotate(pose.invSpinQuat, v);
    return { origin: spin([at[0] - pose.center[0], at[1] - pose.center[1], at[2] - pose.center[2]]), x: spin(x), y: spin(y), z: spin(z) };
  })();
}

for (const id of PLANET_IDS) {
  const p = PLANETS[id];
  registerFooting(globeFooting({
    id, globe: p.globe, gravity: p.gravity, pull: (c) => pullAt(p, c), pace: p.pace, reach: PLANET_REACH_M, cliff: p.cliff,
    frame: (pose) => planetFrame(id, pose),
  }));
}
