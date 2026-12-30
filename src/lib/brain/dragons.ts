/** Polar wildlife. Constant-cost shared-clock reconstruction, never networked or saved. */
import { GAME_DAY_SECONDS, GAME_YEAR_DAYS, getEarthLocalSiteFrame, SHARED_VILLAGE_ISLAND_ANCHOR, type Vec3 } from './earth';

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
import { dragonRoostElevation } from './dragonRoost';
export { DRAGON_ROOST_RADIUS_M, DRAGON_ROOST_TOP_M, dragonRoostElevation } from './dragonRoost';

export function farthestPole(village: Vec3): Vec3 {
  // Dot products suffice: smaller dot means larger great-circle distance.
  return village[1] >= 0 ? [0, -1, 0] : [0, 1, 0];
}
export function dragonHabitat(): Vec3 {
  return farthestPole(getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR).normal);
}
let roostPole: Vec3 | null = null;
/** The roost mountain's rock (m above sea level) at an Earth-local normal, or
 *  −Infinity away from it. It stands on the ocean bed, so hulls strike it. */
export function roostRockAt(n: Vec3): number {
  roostPole ??= dragonHabitat();
  return dragonRoostElevation(n, roostPole) ?? -Infinity;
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
export interface DragonFlight { x: number; y: number; z: number; heading: number; bank: number; wing: number; scale: number }
/** Patrol in a small tangent-space territory, with absolute-time beats (no skipped-frame drift). */
export function dragonFlightAt(life: DragonLife, t: number): DragonFlight {
  const hatchScale = life.generation === 0 ? 1 : Math.min(1, 0.2 + life.ageS / (3 * DRAGON_YEAR_S) * 0.8);
  const phase = t / 42 + life.slot * Math.PI;
  const radius = 115 + life.slot * 55;
  return { x: Math.cos(phase) * radius, z: Math.sin(phase) * radius,
    y: 65 + life.slot * 30 + Math.sin(t / 23 + life.slot) * 8,
    heading: Math.PI - phase, bank: -0.15, wing: Math.sin(t * 1.7 + life.slot) * 0.32, scale: hatchScale };
}