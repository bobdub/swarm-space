/**
 * seaLife — schools of fish and the odd shark in the open sea.
 *
 * Nothing here is sent over the wire. Every creature's home is picked from
 * terrain every peer already shares (the same `groundElevationAt` the Earth
 * mesh draws), and its path is a smooth loop on the shared clock
 * (`getEarthPoseTime()`), so every peer sees the same fish in the same place
 * at the same moment.
 *
 * Homes come from two sources:
 *   - a Fibonacci lattice over the whole planet, keeping the points that
 *     fall in water deep enough for the creature's whole loop, and
 *   - a few extra spots near the village jetty, so there is something to
 *     see (and fish for) a short row from the boat.
 *
 * A home is only kept if the water is deep enough everywhere on a ring at
 * the creature's roam radius, so a creature can never swim into the
 * shallows or onto a beach without any per-frame terrain checks.
 *
 * Sharks keep a day, as real ones do. From dusk (`SHARK_IN_FROM_H`, solar
 * time where they live) they leave deep water for the nearest shore, prowl a
 * smaller loop there through the night, and are back out by the morning.
 * Those within reach of the villagers' night beach come there for the bait
 * (`npc/nightFishing.ts`). The way in is picked once from the same terrain:
 * a straight run with at least SHARK_INSHORE_DEPTH of water under the whole
 * loop all the way, so no shark is ever stranded.
 *
 * Everything is in Earth-local coordinates (the frame that spins with the
 * planet), like the jetty and the boats.
 */

import { EARTH_RADIUS, type Vec3 } from '../earth';
import { groundElevationAt } from '../groundHeight';
import { hoursSince, solarHourAt } from '../nature/wildClock';
import { villageNormal } from '../npc/homeIsland';
import { VILLAGE_CENTRE } from '../npc/villageSite';
import { getVillageDockSite, starboardOf, travel, travelTangent } from './dockSite';

export type SeaCreatureKind = 'school' | 'shark';

export interface SeaCreature {
  id: string;
  kind: SeaCreatureKind;
  /** Earth-local unit normal at the centre of its loop. */
  home: Vec3;
  /** Unit tangents at `home` (east-ish, north-ish) spanning its loop. */
  e1: Vec3;
  e2: Vec3;
  /** Loop half-widths along e1 and e2 (m). */
  ax: number;
  az: number;
  /** Angular rates (rad/s) and phases of the loop. */
  w1: number;
  w2: number;
  p1: number;
  p2: number;
  /** Fish per school (sharks: 1). */
  size: number;
  /** Body-centre depth below sea level (m). */
  depth: number;
  /** Seed for per-fish colour and offsets. */
  seed: number;
  /** Sharks near a shore: the way in at night, a unit tangent at `home` and how far (m). */
  inshore?: { way: Vec3; metres: number };
}

export interface SeaPose {
  /** Earth-local unit normal under the creature. */
  n: Vec3;
  /** Unit tangent it is swimming along. */
  heading: Vec3;
  /** Speed (m/s). */
  speed: number;
}

/** Fish: roam radius (m), water depth they need on the whole loop (m). */
export const SCHOOL_ROAM_M = 22;
export const SCHOOL_MIN_DEPTH = 3;
/** Sharks: roam radius (m), water depth they need on the whole loop (m). */
export const SHARK_ROAM_M = 55;
export const SHARK_MIN_DEPTH = 12;
/** Fish swim this far under the surface (body centre, m). */
export const SCHOOL_DEPTH = 0.9;
/** Shark body centre (m under): the dorsal fin breaks the surface. */
export const SHARK_DEPTH = 0.45;
/** Water (m, at mean sea level) a shark keeps under its whole loop at night. */
export const SHARK_INSHORE_DEPTH = 1.6;
/** Farthest a shark comes in for the night (m). */
export const SHARK_INSHORE_REACH_M = 700;
/** Its loop inshore, as a share of the one out in deep water. */
const SHARK_INSHORE_SCALE = 0.4;
/** Solar hours a shark leaves deep water, is inshore, turns back, and is out again. */
export const SHARK_IN_FROM_H = 18;
export const SHARK_IN_H = 20.5;
export const SHARK_OUT_FROM_H = 4;
export const SHARK_OUT_H = 6.5;
/**
 * The villagers' night beach: the way to it from the village circle (degrees
 * from east towards north), and how far out along it the sharks gather (m).
 */
export const NIGHT_BEACH_DEG = 65;
const NIGHT_BEACH_SHARKS_M = 146;
/** Lattice sizes over the planet. */
const SCHOOL_LATTICE = 450;
const SHARK_LATTICE = 140;
/** A school this close to the boat (m) makes the fish bite sooner. */
export const SCHOOL_NEAR_BOAT_M = 25;
/** A swimmer this close to a shark (m) is warned. */
export const SHARK_WARN_M = 12;

/** Small deterministic PRNG (mulberry32). */
function rand(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** Two unit tangents at `n`, rotated by `angle` about `n`. */
function tangents(n: Vec3, angle: number): [Vec3, Vec3] {
  const ref: Vec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const d = ref[0] * n[0] + ref[1] * n[1] + ref[2] * n[2];
  const a = normalize([ref[0] - n[0] * d, ref[1] - n[1] * d, ref[2] - n[2] * d]);
  const b = starboardOf(n, a);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [
    normalize([a[0] * c + b[0] * s, a[1] * c + b[1] * s, a[2] * c + b[2] * s]),
    normalize([b[0] * c - a[0] * s, b[1] * c - a[1] * s, b[2] * c - a[2] * s]),
  ];
}

/** Point on the loop plane at tangent offset (x, z) metres from `home`. */
function offsetPoint(home: Vec3, e1: Vec3, e2: Vec3, x: number, z: number): Vec3 {
  const d = Math.hypot(x, z);
  if (d < 1e-9) return home;
  const t = normalize([
    (e1[0] * x + e2[0] * z) / d,
    (e1[1] * x + e2[1] * z) / d,
    (e1[2] * x + e2[2] * z) / d,
  ]);
  return travel(home, t, d);
}

/** True when the water is at least `minDepth` deep at home and all round its loop. */
function loopIsWet(home: Vec3, e1: Vec3, e2: Vec3, ax: number, az: number, minDepth: number): boolean {
  if (-groundElevationAt(home) < minDepth) return false;
  // The loop stays inside the box ±ax × ±az. Check a grid over that box,
  // a little oversized for the spread of a school.
  const N = 8;
  for (let a = 0; a <= N; a++) {
    for (let b = 0; b <= N; b++) {
      const x = ((2 * a) / N - 1) * ax * 1.2;
      const z = ((2 * b) / N - 1) * az * 1.2;
      if (-groundElevationAt(offsetPoint(home, e1, e2, x, z)) < minDepth) return false;
    }
  }
  return true;
}

function fibonacci(i: number, count: number): Vec3 {
  const y = 1 - (2 * (i + 0.5)) / count;
  const r = Math.sqrt(Math.max(0, 1 - y * y));
  const th = i * 2.399963229728653; // golden angle
  return [r * Math.cos(th), y, r * Math.sin(th)];
}

function make(
  kind: SeaCreatureKind,
  id: string,
  home: Vec3,
  seed: number,
  roam: number,
  minDepth: number,
): SeaCreature | null {
  const r = rand(seed);
  const [e1, e2] = tangents(home, r() * Math.PI * 2);
  const ax = roam * (0.7 + 0.3 * r());
  const az = roam * (0.5 + 0.5 * r());
  if (!loopIsWet(home, e1, e2, ax, az, minDepth)) return null;
  // Speeds: fish about 0.6–1.2 m/s, sharks about 1–1.8 m/s. A loop with
  // half-width a and rate w moves at most a·w along that axis.
  const target = kind === 'school' ? 0.6 + 0.6 * r() : 1 + 0.8 * r();
  const w1 = target / ax;
  // A slightly different rate on the other axis makes the loop wander
  // (a slow Lissajous) instead of tracing the same ellipse forever.
  const w2 = (target / az) * (0.85 + 0.3 * r()) * (r() < 0.5 ? -1 : 1);
  return {
    id,
    kind,
    home,
    e1,
    e2,
    ax,
    az,
    w1,
    w2,
    p1: r() * Math.PI * 2,
    p2: r() * Math.PI * 2,
    size: kind === 'school' ? 6 + Math.floor(r() * 6) : 1,
    depth: kind === 'school' ? SCHOOL_DEPTH : SHARK_DEPTH,
    seed: Math.floor(r() * 2 ** 31),
  };
}

/** The unit tangent at the shark's home `angle` round from e1. */
function wayAt(c: SeaCreature, angle: number): Vec3 {
  const co = Math.cos(angle);
  const si = Math.sin(angle);
  return normalize([c.e1[0] * co + c.e2[0] * si, c.e1[1] * co + c.e2[1] * si, c.e1[2] * co + c.e2[2] * si]);
}

/** The loop's centre and tangents once the shark has come `share` of its way in. */
function loopFrame(c: SeaCreature, share: number): { home: Vec3; e1: Vec3; e2: Vec3; scale: number } {
  const { inshore } = c;
  if (!inshore || share <= 0) return { home: c.home, e1: c.e1, e2: c.e2, scale: 1 };
  const { way } = inshore;
  const m = inshore.metres * share;
  // The part of a tangent along the way turns with the ground; the part across it stays.
  const ahead = travelTangent(c.home, way, m);
  const carry = (e: Vec3): Vec3 => {
    const along = e[0] * way[0] + e[1] * way[1] + e[2] * way[2];
    return normalize([
      e[0] + (ahead[0] - way[0]) * along,
      e[1] + (ahead[1] - way[1]) * along,
      e[2] + (ahead[2] - way[2]) * along,
    ]);
  };
  return { home: travel(c.home, way, m), e1: carry(c.e1), e2: carry(c.e2), scale: 1 - (1 - SHARK_INSHORE_SCALE) * share };
}

/** Is there water enough under the loop all the way in? */
function wayIsWet(c: SeaCreature): boolean {
  const steps = Math.ceil(c.inshore!.metres / 40);
  for (let i = steps; i > 0; i--) {
    const f = loopFrame(c, i / steps);
    if (!loopIsWet(f.home, f.e1, f.e2, c.ax * f.scale, c.az * f.scale, SHARK_INSHORE_DEPTH)) return false;
  }
  return true;
}

/** How far the search for a shore steps (m), and the ways it looks. */
const SHORE_STEP_M = 15;
const SHORE_WAYS = 16;
/** A shore this near (m) is no trip worth making. */
const MIN_TRIP_M = 40;

/** Where shark `c` spends its nights: by the villagers' beach if it can get there, else the nearest shore. */
function findInshore(c: SeaCreature): SeaCreature['inshore'] {
  const a = (NIGHT_BEACH_DEG * Math.PI) / 180;
  const beach = villageNormal(
    VILLAGE_CENTRE.tx + Math.cos(a) * NIGHT_BEACH_SHARKS_M,
    VILLAGE_CENTRE.tz + Math.sin(a) * NIGHT_BEACH_SHARKS_M,
  );
  const metres = arcMetres(c.home, beach);
  if (metres <= SHARK_INSHORE_REACH_M && metres > MIN_TRIP_M) {
    const up = beach[0] * c.home[0] + beach[1] * c.home[1] + beach[2] * c.home[2];
    const way = normalize([beach[0] - c.home[0] * up, beach[1] - c.home[1] * up, beach[2] - c.home[2] * up]);
    const inshore = { way, metres };
    if (wayIsWet({ ...c, inshore })) return inshore;
  }
  for (let m = SHORE_STEP_M; m <= SHARK_INSHORE_REACH_M; m += SHORE_STEP_M) {
    for (let k = 0; k < SHORE_WAYS; k++) {
      const way = wayAt(c, (k / SHORE_WAYS) * Math.PI * 2);
      if (-groundElevationAt(travel(c.home, way, m)) >= SHARK_INSHORE_DEPTH) continue;
      // Back off from the shallows until the whole loop floats.
      for (let to = m - SHORE_STEP_M; to > MIN_TRIP_M; to -= SHORE_STEP_M) {
        const inshore = { way, metres: to };
        if (wayIsWet({ ...c, inshore })) return inshore;
      }
      return undefined;
    }
  }
  return undefined;
}

const smooth = (x: number) => { const k = Math.min(1, Math.max(0, x)); return k * k * (3 - 2 * k); };

/** How much of its way in shark `c` has come at shared time `t`: 0 by day, 1 through the night. */
export function inshoreShare(c: SeaCreature, t: number): number {
  if (!c.inshore) return 0;
  const hour = solarHourAt(c.home, t);
  const since = hoursSince(hour, SHARK_IN_FROM_H);
  if (since >= hoursSince(SHARK_OUT_H, SHARK_IN_FROM_H)) return 0;
  const out = hoursSince(SHARK_OUT_FROM_H, SHARK_IN_FROM_H);
  return since < out
    ? smooth(since / (SHARK_IN_H - SHARK_IN_FROM_H))
    : 1 - smooth((since - out) / (SHARK_OUT_H - SHARK_OUT_FROM_H));
}

function nearVillage(
  kind: SeaCreatureKind,
  count: number,
  fromM: number,
  toM: number,
  roam: number,
  minDepth: number,
  seed: number,
): SeaCreature[] {
  const site = getVillageDockSite();
  if (!site) return [];
  const out: SeaCreature[] = [];
  const r = rand(seed);
  const side = starboardOf(site.boatCenter, site.boatHeading);
  // Try spots fanning out to sea from the berth until enough are wet.
  for (let tries = 0; tries < count * 40 && out.length < count; tries++) {
    const bearing = (r() - 0.5) * Math.PI * 1.4;
    const dist = fromM + (toM - fromM) * r();
    const dir = normalize([
      site.boatHeading[0] * Math.cos(bearing) + side[0] * Math.sin(bearing),
      site.boatHeading[1] * Math.cos(bearing) + side[1] * Math.sin(bearing),
      site.boatHeading[2] * Math.cos(bearing) + side[2] * Math.sin(bearing),
    ]);
    const home = travel(site.boatCenter, dir, dist);
    const c = make(kind, `${kind}-v${out.length}`, home, seed + 101 * tries + 7, roam, minDepth);
    if (c) out.push(c);
  }
  return out;
}

/**
 * Homes of the same kind keep at least this many loop widths apart, so the
 * lattice never stacks schools or sharks on one patch of sea.
 */
export const HOME_SPACING_ROAMS = 1.5;

function spacedApart(kept: SeaCreature[], c: SeaCreature): boolean {
  const minM = HOME_SPACING_ROAMS * (c.kind === 'school' ? SCHOOL_ROAM_M : SHARK_ROAM_M);
  for (const o of kept) if (o.kind === c.kind && arcMetres(o.home, c.home) < minM) return false;
  return true;
}

let cached: SeaCreature[] | null = null;

/** Every school and shark in the world. Deterministic and cached. */
export function getSeaLife(): SeaCreature[] {
  if (cached) return cached;
  const all: SeaCreature[] = [];
  // Near the jetty: smaller loops so fish can live in the shelf water a
  // short row out, and two sharks well out past the shelf.
  all.push(...nearVillage('school', 4, 30, 220, SCHOOL_ROAM_M * 0.6, SCHOOL_MIN_DEPTH, 0x5ea1));
  all.push(...nearVillage('shark', 2, 260, 520, SHARK_ROAM_M, SHARK_MIN_DEPTH, 0x54a2c));
  for (let i = 0; i < SCHOOL_LATTICE; i++) {
    const c = make('school', `school-${i}`, fibonacci(i, SCHOOL_LATTICE), 0x1000 + i * 2654435761, SCHOOL_ROAM_M, SCHOOL_MIN_DEPTH);
    if (c && spacedApart(all, c)) all.push(c);
  }
  for (let i = 0; i < SHARK_LATTICE; i++) {
    // Offset the lattice so sharks don't sit on top of schools.
    const n = fibonacci(i + 0.37, SHARK_LATTICE);
    const c = make('shark', `shark-${i}`, normalize(n), 0x9000 + i * 40503, SHARK_ROAM_M, SHARK_MIN_DEPTH);
    if (c && spacedApart(all, c)) all.push(c);
  }
  for (const c of all) if (c.kind === 'shark') c.inshore = findInshore(c);
  cached = all;
  return all;
}

/** Seconds over which a shark's pace towards the shore is read. */
const PACE_S = 1;

/** Where a creature is at shared time `t` (seconds). */
export function seaPoseAt(c: SeaCreature, t: number): SeaPose {
  const a1 = c.w1 * t + c.p1;
  const a2 = c.w2 * t + c.p2;
  const share = inshoreShare(c, t);
  const { home, e1, e2, scale } = loopFrame(c, share);
  const ax = c.ax * scale;
  const az = c.az * scale;
  const n = offsetPoint(home, e1, e2, ax * Math.sin(a1), az * Math.sin(a2));
  let v = add(e1, ax * c.w1 * Math.cos(a1), e2, az * c.w2 * Math.cos(a2));
  if (c.inshore) {
    // On the way in or out, the whole loop moves along with it and shrinks or grows.
    const gain = (inshoreShare(c, t + PACE_S / 2) - inshoreShare(c, t - PACE_S / 2)) / PACE_S;
    if (gain !== 0) {
      const pace = travelTangent(c.home, c.inshore.way, c.inshore.metres * share);
      v = add(v, 1, pace, c.inshore.metres * gain);
      const shrink = -(1 - SHARK_INSHORE_SCALE) * gain;
      v = add(v, 1, add(e1, c.ax * shrink * Math.sin(a1), e2, c.az * shrink * Math.sin(a2)), 1);
    }
  }
  const speed = Math.hypot(v[0], v[1], v[2]);
  // Heading: the velocity, carried to `n` (the loop is a few tens of
  // metres on a 1.7 km planet, so projecting onto n's tangent plane is
  // plenty). A momentary stop keeps the last good direction via e1.
  const raw: Vec3 = speed > 1e-6 ? [v[0] / speed, v[1] / speed, v[2] / speed] : e1;
  const d = raw[0] * n[0] + raw[1] * n[1] + raw[2] * n[2];
  const heading = normalize([raw[0] - n[0] * d, raw[1] - n[1] * d, raw[2] - n[2] * d]);
  return { n, heading, speed };
}

/** `a`·x + `b`·z. */
function add(a: Vec3, x: number, b: Vec3, z: number): Vec3 {
  return [a[0] * x + b[0] * z, a[1] * x + b[1] * z, a[2] * x + b[2] * z];
}

/** Surface distance (m) between two Earth-local unit normals. */
export function arcMetres(a: Vec3, b: Vec3): number {
  const cx = a[1] * b[2] - a[2] * b[1];
  const cy = a[2] * b[0] - a[0] * b[2];
  const cz = a[0] * b[1] - a[1] * b[0];
  return Math.atan2(Math.hypot(cx, cy, cz), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) * EARTH_RADIUS;
}

/** Creatures whose loop, by day or by night, comes within `radiusM` of `n` (cheap broad phase). */
export function seaLifeNear(n: Vec3, radiusM: number, kind?: SeaCreatureKind): SeaCreature[] {
  const out: SeaCreature[] = [];
  for (const c of getSeaLife()) {
    if (kind && c.kind !== kind) continue;
    // The loop stays in the box ±ax × ±az, so its corners are the farthest out.
    const reach = radiusM + Math.hypot(c.ax, c.az) * 1.02;
    // Halfway in, and half the way more, covers a shark's whole night.
    const half = (c.inshore?.metres ?? 0) / 2;
    const middle = c.inshore ? travel(c.home, c.inshore.way, half) : c.home;
    if (arcMetres(n, middle) <= reach + half) out.push(c);
  }
  return out;
}

/** Distance (m) from `n` to the nearest creature of `kind` at time `t`. */
export function nearestDistance(n: Vec3, t: number, kind: SeaCreatureKind, withinM: number): number {
  let best = Infinity;
  for (const c of seaLifeNear(n, withinM, kind)) {
    const d = arcMetres(n, seaPoseAt(c, t).n);
    if (d < best) best = d;
  }
  return best;
}

/** True when a school of fish is swimming within SCHOOL_NEAR_BOAT_M of `n`. */
export function schoolNear(n: Vec3, t: number): boolean {
  return nearestDistance(n, t, 'school', SCHOOL_NEAR_BOAT_M) <= SCHOOL_NEAR_BOAT_M;
}

export function _resetSeaLifeForTest(): void {
  cached = null;
}
