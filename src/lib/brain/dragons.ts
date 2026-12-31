/** Polar wildlife. Constant-cost shared-clock reconstruction, never networked or saved. */
import { EARTH_RADIUS, GAME_DAY_SECONDS, GAME_YEAR_DAYS, getEarthLocalSiteFrame, SHARED_VILLAGE_ISLAND_ANCHOR, type Vec3 } from './earth';

export const DRAGON_GENESIS_S = 353 * 86400; // December 20, 2026, UTC
export const DRAGON_MAX = 2;
export const DRAGON_YEAR_S = GAME_DAY_SECONDS * GAME_YEAR_DAYS;
export const DRAGON_FERTILITY_S = 100 * DRAGON_YEAR_S;
export const DRAGON_LIFESPAN_S = 160 * DRAGON_YEAR_S;
export const DRAGON_LAY_DELAY_S = GAME_DAY_SECONDS;
export const DRAGON_INCUBATION_S = 30 * GAME_DAY_SECONDS;
export const DRAGON_REPLACEMENT_S = DRAGON_LAY_DELAY_S + DRAGON_INCUBATION_S;
export const DRAGON_PERIOD_S = DRAGON_LIFESPAN_S + DRAGON_REPLACEMENT_S;
export const DRAGON_WINGSPAN_M = 36;
import { DRAGON_NEST_XZ, DRAGON_ROOST_RADIUS_M, DRAGON_ROOST_TOP_M, dragonRoostElevation } from './dragonRoost';
export { DRAGON_ROOST_RADIUS_M, DRAGON_ROOST_TOP_M, dragonRoostElevation } from './dragonRoost';
/** The mountain under the roost meets the sea about this far from the pole (m). */
export const DRAGON_MOUNTAIN_BASE_M = 270;

export function farthestPole(village: Vec3): Vec3 {
  // Dot products suffice: smaller dot means larger great-circle distance.
  return village[1] >= 0 ? [0, -1, 0] : [0, 1, 0];
}
export function dragonHabitat(): Vec3 {
  return farthestPole(getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR).normal);
}
let roostPole: Vec3 | null = null;
/** The roost mountain's rock (m above sea level) at an Earth-local normal, or
 *  −Infinity away from it. It crowns the baked mountain (`dragonMountainLift`). */
export function roostRockAt(n: Vec3): number {
  roostPole ??= dragonHabitat();
  return dragonRoostElevation(n, roostPole) ?? -Infinity;
}
/**
 * How far the dragons' mountain lifts the ground at `n` (m), 0 off it. Baked into
 * the terrain (`terrainMesh.ts`), so it is drawn, walked and mapped like any
 * other ground. The roost's own rock (`dragonRoost.ts`) stands on its shoulders, foot buried, to the summit.
 */
export function dragonMountainLift(n: Vec3, pole: Vec3): number {
  const dot = n[0] * pole[0] + n[1] * pole[1] + n[2] * pole[2];
  const m = Math.acos(Math.max(-1, Math.min(1, dot))) * EARTH_RADIUS;
  const top = DRAGON_ROOST_TOP_M - 1, shoulder = DRAGON_ROOST_TOP_M - 30;
  if (m <= DRAGON_ROOST_RADIUS_M) return shoulder;
  if (m >= DRAGON_MOUNTAIN_BASE_M) return 0;
  const down = (m - DRAGON_ROOST_RADIUS_M) / (DRAGON_MOUNTAIN_BASE_M - DRAGON_ROOST_RADIUS_M);
  const a = Math.atan2(n[2], n[0]);
  const ridges = 1 + Math.min(1, down * 3) * (0.2 * Math.sin(a * 3 + 1) + 0.12 * Math.sin(a * 7));
  return Math.min(shoulder, top * Math.pow(1 - down, 1.5) * ridges);
}
export function canLayDragonEgg(living: number, storedForS: number, hasEgg: boolean): boolean {
  return living === 1 && !hasEgg && storedForS >= 0 && storedForS <= DRAGON_FERTILITY_S;
}
export interface DragonLife {
  slot: number;
  generation: number;
  ageS: number;
  alive: boolean;
  egg: boolean;
  /** Time since this slot died; zero while alive. */
  gapS: number;
}
export function dragonLivesAt(t: number): DragonLife[] {
  if (!Number.isFinite(t) || t < DRAGON_GENESIS_S) return [];
  const elapsed = t - DRAGON_GENESIS_S;
  // Initial adults aged 80 and 1 years; deaths remain staggered forever.
  const lives = [80, 1].map((ageYears, slot) => {
    const firstDeath = DRAGON_LIFESPAN_S - ageYears * DRAGON_YEAR_S;
    if (elapsed < firstDeath) return { slot, generation: 0, ageS: elapsed + ageYears * DRAGON_YEAR_S, alive: true, egg: false, gapS: 0 };
    const after = elapsed - firstDeath;
    const cycle = Math.floor(after / DRAGON_PERIOD_S);
    const phase = after - cycle * DRAGON_PERIOD_S;
    const alive = phase >= DRAGON_REPLACEMENT_S;
    const ageS = alive ? phase - DRAGON_REPLACEMENT_S : 0;
    return { slot, generation: cycle + 1, ageS: ageS < 1e-6 ? 0 : ageS,
      alive, egg: !alive && phase >= DRAGON_LAY_DELAY_S, gapS: alive ? 0 : phase };
  });
  const living = lives.filter(l => l.alive).length;
  for (const life of lives) {
    // The sole survivor's stored fertilization was renewed while both lived.
    if (life.egg && !canLayDragonEgg(living, life.gapS, false)) life.egg = false;
  }
  return lives;
}
export interface DragonFlight {
  x: number; y: number; z: number; heading: number; bank: number; wing: number; scale: number;
  /** Wings: 0 spread, 1 folded along the back. */
  fold: number;
  /** Down on the nest, asleep. */
  resting: boolean;
}

/** One radian of patrol takes this long (s). */
const PATROL_S = 42;
/** Three rounds of the patrol; in each of them a dragon comes down to roost once. */
const ROOST_CYCLE = 6 * Math.PI;
/** Where on its round a dragon leaves for the nest, and where it joins the round again. */
const LEAVE_AT = Math.PI / 18, REJOIN_AT = LEAVE_AT + 2 * Math.PI + (100 * Math.PI) / 180;
/** Coming down, and climbing away again (s). */
const LANDING_S = 34, TAKEOFF_S = 34;
/** Lying down and folding the wings, and getting up again (s). */
const SETTLE_S = 6;
/** From leaving the round to being back on it (s). */
export const DRAGON_ROOST_VISIT_S = (REJOIN_AT - LEAVE_AT) * PATROL_S;
/** Height of the body's middle over the rock, standing and lying (m, at full size). */
const STAND_M = 3.9, LIE_M = 2.3;
/** The way a roosting dragon faces: out over the open side of the summit. */
const FACING = [-0.8, 0.6] as const;
/** It lies this far behind the middle of the nest, and an egg this far before it (m): between its feet and its chin. */
const LIE_BACK_M = 3;
export const DRAGON_EGG_XZ = [DRAGON_NEST_XZ[0] + FACING[0] * 3.7, DRAGON_NEST_XZ[1] + FACING[1] * 3.7] as const;

const smooth = (v: number) => { const c = Math.max(0, Math.min(1, v)); return c * c * (3 - 2 * c); };
type Point = readonly [number, number, number];

function patrolAt(slot: number, t: number): Point {
  const phase = t / PATROL_S + slot * Math.PI;
  const radius = 115 + slot * 55;
  return [Math.cos(phase) * radius, DRAGON_ROOST_TOP_M + 57 + slot * 30 + Math.sin(t / 23 + slot) * 8, Math.sin(phase) * radius];
}
const patrolSpeed = (slot: number, t: number): Point => {
  const a = patrolAt(slot, t - 0.05), b = patrolAt(slot, t + 0.05);
  return [(b[0] - a[0]) * 10, (b[1] - a[1]) * 10, (b[2] - a[2]) * 10];
};
/** A smooth way from one place and speed to another in `s` seconds; `k` runs 0 to 1. Place and velocity. */
function glide(a: Point, va: Point, b: Point, vb: Point, s: number, k: number): { p: Point; v: Point } {
  const k2 = k * k, k3 = k2 * k;
  const p = [0, 1, 2].map(i => (2 * k3 - 3 * k2 + 1) * a[i] + (k3 - 2 * k2 + k) * s * va[i] + (3 * k2 - 2 * k3) * b[i] + (k3 - k2) * s * vb[i]);
  const v = [0, 1, 2].map(i => ((6 * k2 - 6 * k) * (a[i] - b[i])) / s + (3 * k2 - 4 * k + 1) * va[i] + (3 * k2 - 2 * k) * vb[i]);
  return { p: p as unknown as Point, v: v as unknown as Point };
}

/**
 * Two rounds of the sky, then down to the nest to sleep, turn about, so that one of the
 * pair is always on the wing. Absolute-time beats (no skipped-frame drift): every device
 * sees the same dragon land.
 */
export function dragonFlightAt(life: DragonLife, t: number): DragonFlight {
  const { slot } = life;
  const scale = life.generation === 0 ? 1 : Math.min(1, 0.2 + life.ageS / (3 * DRAGON_YEAR_S) * 0.8);
  const phase = t / PATROL_S + slot * Math.PI;
  // The second dragon's turn is half a cycle after the first's.
  const turn = phase - LEAVE_AT - slot * 4 * Math.PI;
  const at = (turn - Math.floor(turn / ROOST_CYCLE) * ROOST_CYCLE) * PATROL_S;
  const beat = Math.sin(t * 1.7 + slot);
  if (at >= DRAGON_ROOST_VISIT_S) {
    const [x, y, z] = patrolAt(slot, t);
    return { x, y, z, heading: Math.PI - phase, bank: -0.15, wing: beat * 0.32, scale, fold: 0, resting: false };
  }
  const rest = DRAGON_ROOST_VISIT_S - LANDING_S - TAKEOFF_S;
  const back = LIE_BACK_M * scale;
  const perch: Point = [DRAGON_NEST_XZ[0] - FACING[0] * back, DRAGON_ROOST_TOP_M + STAND_M * scale, DRAGON_NEST_XZ[1] - FACING[1] * back];
  const down = at - LANDING_S;
  if (down >= 0 && down <= rest) {
    const lying = smooth(Math.min(down, rest - down) / SETTLE_S);
    const breath = Math.sin(t * 0.9) * 0.06 * lying;
    return { x: perch[0], y: perch[1] - ((STAND_M - LIE_M) * lying - breath) * scale, z: perch[2],
      heading: Math.atan2(-FACING[0], -FACING[1]), bank: 0, wing: 0, scale, fold: lying, resting: true };
  }
  const landing = down < 0;
  const away = landing ? t - at : t - at + DRAGON_ROOST_VISIT_S;
  const near = 1.5; // the speed it touches down and springs up with (m/s)
  const k = landing ? at / LANDING_S : (down - rest) / TAKEOFF_S;
  const { p, v } = landing
    ? glide(patrolAt(slot, away), patrolSpeed(slot, away), perch, [FACING[0] * near, -0.6, FACING[1] * near], LANDING_S, k)
    : glide(perch, [FACING[0] * near, 1.2, FACING[1] * near], patrolAt(slot, away), patrolSpeed(slot, away), TAKEOFF_S, k);
  const low = smooth(landing ? k : 1 - k);
  // Hard strokes near the rock; still at the very moment the feet are down.
  const effort = (0.32 + 0.3 * low) * smooth((landing ? 1 - k : k) * LANDING_S / 2);
  return { x: p[0], y: p[1], z: p[2], heading: Math.atan2(-v[0], -v[2]), bank: -0.15 * (1 - low), wing: beat * effort, scale, fold: 0, resting: false };
}
