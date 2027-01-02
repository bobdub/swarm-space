/**
 * skyBodies — what the Moon and the planets are: how large, how dense, and
 * where each stood at the shared epoch. Everything about how they move follows
 * from this by gravity (`gravitySky.ts`). It imports nothing, so both that and
 * `earth.ts` can read it.
 */
export type PlanetId = 'cindra' | 'verdane' | 'nivara';

export interface PlanetStart {
  id: PlanetId;
  /** Mean radius (m) and density (kg/m³). */
  radius: number;
  density: number;
  /** How far out it is, in Earth's own distance from the Sun. */
  out: number;
  /** How far its path leans (rad), and where on it the planet was at the epoch (rad). */
  lean: number;
  phase: number;
}

/** How far off the Sun stood (m) while the sky went by formula, and which way it was from the Earth at the epoch. */
export const FIRST_SUN_M = Math.hypot(20, 40, 15) * 212.5;
const SUN_HIGH = (23 * Math.PI) / 180;
const SUN_AZIMUTH = Math.atan2(15, 20);
export const FIRST_TO_SUN: [number, number, number] = [
  Math.cos(SUN_HIGH) * Math.cos(SUN_AZIMUTH) * FIRST_SUN_M,
  Math.sin(SUN_HIGH) * FIRST_SUN_M,
  Math.cos(SUN_HIGH) * Math.sin(SUN_AZIMUTH) * FIRST_SUN_M,
];
export const PLANET_STARTS: readonly PlanetStart[] = [
  { id: 'cindra', radius: 560, density: 7900, out: 27_000 / FIRST_SUN_M, lean: 0.07, phase: 5.2 },
  { id: 'verdane', radius: 640, density: 4900, out: 35_000 / FIRST_SUN_M, lean: -0.11, phase: 1.3 },
  { id: 'nivara', radius: 700, density: 2300, out: 44_000 / FIRST_SUN_M, lean: 0.16, phase: 3.4 },
];

export const EARTH_DENSITY = 5514;
export const MOON_DENSITY = 3340;
/** How many Earths the Sun weighs. A choice: it only has to outweigh all the rest together. */
export const SUN_EARTHS = 1000;
/** The Moon's distance in its own radii, so that it looks as wide as the real one (half a degree). */
export const MOON_RADII_AWAY = 230;
