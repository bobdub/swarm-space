/**
 * Nurseries: the few places in the open ocean where primordial cells live.
 *
 * Sites are picked from terrain every peer already shares (the baked
 * ground the Earth mesh draws), so everyone has the same nurseries without
 * sending anything: one a short sail from the village jetty, the rest
 * from a lattice over the wider ocean.
 *
 * The village pond is never a nursery, nor is any water on the village
 * island or any enclosed water: those can be harvested, and a harvest
 * must not be able to reset the history of life. `isNurseryWater` is the
 * single rule, used when seeding and by the tests.
 */
import {
  EARTH_RADIUS, SHARED_VILLAGE_ISLAND_ANCHOR, VILLAGE_ISLAND_RADIUS_M, getEarthLocalSiteFrame, type Vec3,
} from '../earth';
import { groundElevationAt } from '../groundHeight';
import type { PlanetId } from '../planets';
import { POND_RADIUS } from '../nature/pond';
import { getPondCarve } from '../nature/pondCarve';
import { solarHourAt } from '../nature/wildClock';
import { getVillageDockSite, starboardOf, travel } from '../sea/dockSite';
import { sampleSurfaceClass } from '../surfaceClass';
import { SHARED_VOLCANO_ANCHOR_ID, getVolcanoOrgan } from '../volcanoOrgan';
import {
  LIFE_WORLD_SEED, MAX_NURSERIES, NURSERY_MIN_DEPTH_M, NURSERY_RADIUS_M, NURSERY_SPACING_M,
} from './constants';
import type { NurseryEnv } from './environment';
import { clamp01, hash32, u01 } from './operators';

/** The ground of a planet with life, as its sites need it. */
export interface SiteGround {
  id: PlanetId;
  /** Mean radius (m); heights are over it. */
  radius: number;
  groundAt(n: Vec3): number;
  /** Height of the water by this site (m). */
  water: number;
}

export interface Nursery {
  id: string;
  /** Earth-local unit normal at its centre. */
  home: Vec3;
  /** Tangents at `home` spanning the colony's plane: unit ones, but shorter in the pond, so the colony fits its bed. */
  e1: Vec3;
  e2: Vec3;
  env: NurseryEnv;
  /** The one a short sail from the village jetty. */
  nearVillage: boolean;
  /** The planet it is on. Left out, the Earth. */
  on?: SiteGround;
}

/** Water clear of the pond by at least this much (m). */
export const POND_CLEAR_M = POND_RADIUS + 15;
/** No nursery this close to the village island's centre (m). */
export const ISLAND_CLEAR_M = VILLAGE_ISLAND_RADIUS_M + 20;
/** Open sea must run this far (m) on most bearings. */
const OPEN_REACH_M = 480;
const OPEN_BEARINGS = 8;
const OPEN_NEEDED = 5;
const LATTICE = 120;
const MAX_ABS_LAT = 0.8;

function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

export function arcM(a: Vec3, b: Vec3): number {
  const cx = a[1] * b[2] - a[2] * b[1];
  const cy = a[2] * b[0] - a[0] * b[2];
  const cz = a[0] * b[1] - a[1] * b[0];
  return Math.atan2(Math.hypot(cx, cy, cz), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) * EARTH_RADIUS;
}

export function tangents(n: Vec3): [Vec3, Vec3] {
  const ref: Vec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const d = ref[0] * n[0] + ref[1] * n[1] + ref[2] * n[2];
  const a = normalize([ref[0] - n[0] * d, ref[1] - n[1] * d, ref[2] - n[2] * d]);
  return [a, starboardOf(n, a)];
}

export function bearing(e1: Vec3, e2: Vec3, k: number, of: number): Vec3 {
  const a = (k / of) * Math.PI * 2;
  const c = Math.cos(a), s = Math.sin(a);
  return normalize([e1[0] * c + e2[0] * s, e1[1] * c + e2[1] * s, e1[2] * c + e2[2] * s]);
}

/** Centre of the village pond as an Earth-local unit normal. */
export function pondCentre(): Vec3 {
  return getPondCarve().center;
}

/** True for the pond, any water on the village island, ice and non-ocean surface. */
export function isExcludedWater(n: Vec3): boolean {
  if (Math.abs(n[1]) > MAX_ABS_LAT) return true;
  if (arcM(n, pondCentre()) < POND_CLEAR_M) return true;
  if (arcM(n, getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR).normal) < ISLAND_CLEAR_M) return true;
  return sampleSurfaceClass(n, getVolcanoOrgan(SHARED_VOLCANO_ANCHOR_ID)) !== 'ocean';
}

/** Deep enough over the whole disc of a nursery centred on `n`. */
export function discIsDeep(n: Vec3, e1: Vec3, e2: Vec3, minDepth = NURSERY_MIN_DEPTH_M): boolean {
  if (-groundElevationAt(n) < minDepth) return false;
  for (let ring = 1; ring <= 2; ring++) {
    for (let k = 0; k < 8; k++) {
      const p = travel(n, bearing(e1, e2, k + ring * 0.5, 8), (NURSERY_RADIUS_M * 1.3 * ring) / 2);
      if (-groundElevationAt(p) < minDepth) return false;
    }
  }
  return true;
}

/** Not a lake or lagoon: water runs OPEN_REACH_M out on most bearings. */
export function reachesOpenSea(n: Vec3, e1: Vec3, e2: Vec3): boolean {
  let open = 0;
  for (let k = 0; k < OPEN_BEARINGS; k++) {
    const dir = bearing(e1, e2, k, OPEN_BEARINGS);
    let wet = true;
    for (let s = 60; s <= OPEN_REACH_M && wet; s += 60) wet = groundElevationAt(travel(n, dir, s)) < -1;
    if (wet) open++;
  }
  return open >= OPEN_NEEDED;
}

/** The whole rule: may a colony live (or a lineage ever arrive) at `n`? */
export function isNurseryWater(n: Vec3): boolean {
  if (isExcludedWater(n)) return false;
  const [e1, e2] = tangents(n);
  return discIsDeep(n, e1, e2) && reachesOpenSea(n, e1, e2);
}

function q16(v: number): number {
  return Math.round(clamp01(v) * 16) / 16;
}

/** What a place offers life, by where it lies; on dry ground as in the shallows. */
export function envFor(home: Vec3, volcano: Vec3 | null): NurseryEnv {
  // The seed comes from the place itself, so it survives any change to the lattice.
  const seed = hash32(LIFE_WORLD_SEED, Math.round(home[0] * 4096), Math.round(home[1] * 4096), Math.round(home[2] * 4096));
  const depthM = Math.max(0, Math.min(30, Math.round(-groundElevationAt(home) * 2) / 2));
  const d = depthM / 30;
  const warm = 1 - Math.abs(home[1]);
  const vent = volcano ? clamp01(1 - arcM(home, volcano) / 900) : 0;
  const j = (k: number) => (u01(hash32(seed, k, 0xc4)) - 0.5) * 0.2;
  return {
    seed,
    depthM,
    temperature: q16(0.2 + 0.6 * warm),
    latLight: q16(0.5 + 0.5 * warm),
    solarPhase: Math.round((solarHourAt(home, 0) / 24) * 1024) / 1024 % 1,
    // [H, C, N, O, P, S]: shallow water is rich in oxygen and carbon, deep
    // water and volcanic ground in phosphorus and sulphur.
    chem: [
      q16(0.5 + 0.3 * vent + j(0)),
      q16(0.6 - 0.3 * d + j(1)),
      q16(0.4 + j(2)),
      q16(0.8 - 0.5 * d + j(3)),
      q16(0.2 + 0.4 * d + j(4)),
      q16(0.15 + 0.5 * d + 0.3 * vent + j(5)),
    ],
  };
}

function fibonacci(i: number, count: number): Vec3 {
  const y = 1 - (2 * (i + 0.5)) / count;
  const r = Math.sqrt(Math.max(0, 1 - y * y));
  const th = i * 2.399963229728653;
  return [r * Math.cos(th), y, r * Math.sin(th)];
}

let cached: Nursery[] | null = null;

/** Every nursery in the world. Deterministic and cached. */
export function getNurseries(): Nursery[] {
  if (cached) return cached;
  const out: Nursery[] = [];
  let volcano: Vec3 | null = null;
  try { volcano = getVolcanoOrgan(SHARED_VOLCANO_ANCHOR_ID).centerNormal; } catch { volcano = null; }
  const add = (id: string, home: Vec3, nearVillage: boolean): boolean => {
    if (!isNurseryWater(home)) return false;
    for (const o of out) if (arcM(o.home, home) < NURSERY_SPACING_M) return false;
    const [e1, e2] = tangents(home);
    out.push({ id, home, e1, e2, env: envFor(home, volcano), nearVillage });
    return true;
  };

  // One a short sail from the jetty: fan out to sea from the berth.
  const site = getVillageDockSite();
  if (site) {
    const side = starboardOf(site.boatCenter, site.boatHeading);
    let placed = false;
    for (let dist = 120; dist <= 600 && !placed; dist += 40) {
      for (const b of [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05]) {
        const dir = normalize([
          site.boatHeading[0] * Math.cos(b) + side[0] * Math.sin(b),
          site.boatHeading[1] * Math.cos(b) + side[1] * Math.sin(b),
          site.boatHeading[2] * Math.cos(b) + side[2] * Math.sin(b),
        ]);
        if (add('nursery-village', travel(site.boatCenter, dir, dist), true)) { placed = true; break; }
      }
    }
  }
  // The wider ocean.
  for (let i = 0; i < LATTICE && out.length < MAX_NURSERIES; i++) {
    // Visit the lattice in a scattered order so the nurseries spread over the globe.
    const k = (i * 37 + 5) % LATTICE;
    add(`nursery-${k}`, normalize(fibonacci(k + 0.61, LATTICE)), false);
  }
  cached = out;
  return out;
}

/** Nurseries within `radiusM` of `n`, nearest first. */
export function nurseriesNear(n: Vec3, radiusM: number): Nursery[] {
  const found: Array<{ d: number; s: Nursery }> = [];
  for (const s of getNurseries()) {
    const d = arcM(n, s.home);
    if (d <= radiusM) found.push({ d, s });
  }
  found.sort((a, b) => a.d - b.d);
  return found.map((f) => f.s);
}

export function _resetNurseriesForTest(): void {
  cached = null;
}
