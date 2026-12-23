/**
 * daylight — the hours of light over the village, 6:00 to 18:00, counted on
 * without a break. The ship uses her air, power and heat only in these hours,
 * so nobody has a reason to get up in the night.
 */
import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { worldSecondsAt } from '@/lib/time/worldClock';

/** Hours of the village sun at which the day and the night begin. */
export const DAWN_H = 6;
export const NIGHT_H = 18;
const HOUR_S = GAME_DAY_SECONDS / 24;
const LIGHT_S = (NIGHT_H - DAWN_H) * HOUR_S;

/** Seconds of daylight there have been by shared time `now`. It stands still all night. */
export function daylightAt(now: number): number {
  const t = worldSecondsAt(now) - DAWN_H * HOUR_S;
  const days = Math.floor(t / GAME_DAY_SECONDS);
  return days * LIGHT_S + Math.min(LIGHT_S, t - days * GAME_DAY_SECONDS);
}

/** How much of the last `seconds` was daylight: a page out of view looks in rarely, and may sleep across dawn. */
export const daylightIn = (seconds: number, now: number): number => Math.max(0, daylightAt(now) - daylightAt(now - seconds));

/** The first shared time by which there have been `light` seconds of daylight. */
export function timeOfDaylight(light: number): number {
  const days = Math.ceil(light / LIGHT_S) - 1;
  return days * GAME_DAY_SECONDS + (light - days * LIGHT_S) + DAWN_H * HOUR_S - worldSecondsAt(0);
}

/** Which day it is, dawn to dawn, and the shared time its dawn broke. */
export function dayOf(now: number): { n: number; dawn: number } {
  const t = worldSecondsAt(now) - DAWN_H * HOUR_S;
  const n = Math.floor(t / GAME_DAY_SECONDS);
  return { n, dawn: now - (t - n * GAME_DAY_SECONDS) };
}

/** Is the sun down over the village? */
export const isNight = (now: number): boolean => {
  const hour = (((worldSecondsAt(now) / HOUR_S) % 24) + 24) % 24;
  return hour < DAWN_H || hour >= NIGHT_H;
};
