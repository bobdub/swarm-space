/**
 * berth — where The Raven stands when she is home: on her legs on the open ground beside the
 * village jetty, lying along the shore with one side to the sea and the
 * other to the village, her stern ramp coming down beside the path between
 * the two. Worked out from terrain every peer shares, so nothing is sent.
 *
 * Also the conversions between the ship's frame (`shipLayout.ts`) and
 * Earth-local space. They only read `ShipPose`, so `flight.ts` moves her by
 * giving a new pose and nothing else. Over the Moon the same sums are done
 * in the Moon's frame (`worlds.ts`).
 */
import { EARTH_RADIUS, type Vec3 } from '@/lib/brain/earth';
import { JETTY_TOP, getVillageDockSite, starboardOf, travel, travelTangent } from '@/lib/brain/sea/dockSite';
import { WORLDS, type World } from './worlds';
import { BOW_Z, RAMP_HALF, RAMP_SLOPE, STERN_Z, hullHalfWidthAt } from './shipLayout';

export interface ShipPose {
  /** Earth-local unit normal under the ship's origin. */
  up: Vec3;
  /** Earth-local unit tangents: towards the beak, and to starboard. */
  heading: Vec3;
  starboard: Vec3;
  /** The deck's distance from the Earth's centre at the origin (m). */
  deckRadius: number;
  /**
   * Where the middle of her deck is (Earth-local, m), given only while she
   * carries her own gravity: in space, tilted, or at the Moon. Then `up` is
   * hers alone and need not point away from the Earth.
   */
  origin?: Vec3;
}

/** The middle of her deck (Earth-local, m). */
export const originOf = (pose: ShipPose): Vec3 => pose.origin ?? (pose.up.map((v) => v * pose.deckRadius) as Vec3);

export interface Berth {
  pose: ShipPose;
  /** Length of the ramp along the ground (m), from the stern to where it lands. 0: drawn up and the stern shut, in the air. */
  rampLength: number;
  /** What she stands on, when it is not the Earth: `pose` is then in that world's frame. */
  world?: World;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Ship frame → Earth-local position (m from the Earth's centre). */
export function shipToEarth(pose: ShipPose, x: number, y: number, z: number): Vec3 {
  const { up, heading, starboard, deckRadius, origin: o } = pose;
  if (o) return [0, 1, 2].map((i) => o[i] + up[i] * y + starboard[i] * x - heading[i] * z) as Vec3;
  const r = deckRadius + y;
  return [0, 1, 2].map((i) => up[i] * r + starboard[i] * x - heading[i] * z) as Vec3;
}

/** Earth-local position → ship frame. */
export function earthToShip(pose: ShipPose, p: Vec3): { x: number; y: number; z: number } {
  if (pose.origin) {
    const q: Vec3 = [p[0] - pose.origin[0], p[1] - pose.origin[1], p[2] - pose.origin[2]];
    return { x: dot(q, pose.starboard), y: dot(q, pose.up), z: -dot(q, pose.heading) };
  }
  return { x: dot(p, pose.starboard), y: dot(p, pose.up) - pose.deckRadius, z: -dot(p, pose.heading) };
}

const unit = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

/** Height of the ground (m, ship frame) under a point of the ship standing level on `world`, `pose` in that world's frame. */
export function groundUnderShip(pose: ShipPose, x: number, z: number, world: World = WORLDS.earth): number {
  const n = unit(shipToEarth(pose, x, 0, z));
  return dot(n, pose.up) * (world.radius + world.ground(n)) - pose.deckRadius;
}

/** How she would stand with her legs on the ground at a spot, facing a way. */
export interface Stand extends Berth {
  /** Lowest and highest ground under her (m above sea level, or over the Moon's mean radius). */
  low: number;
  high: number;
}

export function standAt(up: Vec3, heading: Vec3, world: World = WORLDS.earth): Stand {
  const pose: ShipPose = { up, heading, starboard: starboardOf(up, heading), deckRadius: world.radius };
  let low = Infinity;
  let high = -Infinity;
  for (let z = BOW_Z - 6; z <= STERN_Z; z += 2) {
    const half = hullHalfWidthAt(z) + 1;
    for (const x of [-half, 0, half]) {
      const g = groundUnderShip(pose, x, z, world);
      low = Math.min(low, g);
      high = Math.max(high, g);
    }
  }
  pose.deckRadius = world.radius + high + CLEARANCE_M + BELLY_T;
  return { pose, rampLength: rampLengthFor(pose, world), low, high };
}

/** Clear height under the belly at the highest ground (m), and the belly's thickness. */
const CLEARANCE_M = 2.1;
export const BELLY_T = 0.4;
/** The ramp's foot stays this far (m) from the middle of the path to the jetty. */
const PATH_CLEAR_M = 5;
const RAMP_ALLOWANCE_M = 11;
/** The outline kept clear of growth and off the beach: wings, beak and engines. */
const FOOTPRINT = { half: 13, bow: -25, stern: STERN_Z + RAMP_ALLOWANCE_M };

let cached: Berth | null | undefined;

/** The Raven's berth, or null when the island has no jetty to stand beside. */
export function getRavenBerth(): Berth | null {
  if (cached === undefined) cached = findBerth();
  return cached;
}

function findBerth(): Berth | null {
  const site = getVillageDockSite();
  if (!site) return null;
  const inland = site.jettyDir.map((v) => -v) as Vec3;
  let best: Stand | null = null;
  for (const back of [26, 30, 34, 38, 42]) {
    const onPath = travel(site.jettyStart, inland, back);
    const right = starboardOf(onPath, travelTangent(site.jettyStart, inland, back));
    for (const side of [1, -1]) {
      const away = right.map((v) => v * side) as Vec3;
      const off = PATH_CLEAR_M + RAMP_ALLOWANCE_M + STERN_Z;
      const up = travel(onPath, away, off);
      const heading = travelTangent(onPath, away, off);
      const stand = standAt(up, heading);
      if (stand.low < JETTY_TOP + 0.3) continue; // in the wash
      // The flattest ground wins: shorter legs and a shorter ramp.
      if (best && stand.high - stand.low >= best.high - best.low - 0.05) continue;
      best = stand;
    }
  }
  return best && { pose: best.pose, rampLength: best.rampLength };
}

/** Where the ramp, falling at its fixed slope, meets the ground right across its width. */
function rampLengthFor(pose: ShipPose, world: World): number {
  const landed = (l: number) => [-RAMP_HALF, 0, RAMP_HALF].every((x) => groundUnderShip(pose, x, STERN_Z + l, world) >= -l * RAMP_SLOPE);
  let l = 1;
  while (l < 25 && !landed(l)) l += 0.1;
  return l;
}

/** Circles (Earth-local middle, radius in m) that together cover where the ship stands, for walkers to go round. */
export function ravenFootprintCircles(): Array<{ n: Vec3; r: number }> {
  const berth = getRavenBerth();
  if (!berth) return [];
  const count = 4;
  const step = (FOOTPRINT.stern - FOOTPRINT.bow) / count;
  return Array.from({ length: count }, (_, i) => {
    const p = shipToEarth(berth.pose, 0, 0, FOOTPRINT.bow + (i + 0.5) * step);
    const l = Math.hypot(p[0], p[1], p[2]);
    return { n: [p[0] / l, p[1] / l, p[2] / l] as Vec3, r: Math.hypot(FOOTPRINT.half, step / 2) };
  });
}

/** True when an Earth-local unit normal lies where the ship stands, so nothing grows up through her. */
export function isUnderRaven(n: Vec3): boolean {
  const berth = getRavenBerth();
  if (!berth || dot(n, berth.pose.up) < 0.999) return false;
  const { x, z } = earthToShip(berth.pose, n.map((v) => v * EARTH_RADIUS) as Vec3);
  return Math.abs(x) < FOOTPRINT.half && z > FOOTPRINT.bow && z < FOOTPRINT.stern;
}
