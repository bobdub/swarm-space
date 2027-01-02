/**
 * recordSky — the sky as the clock used to place it, kept for ever as the
 * frame saved things are written in.
 *
 * Until gravity moved the sky (`gravitySky.ts`), the Earth went round the
 * middle of the galaxy every six hours and the Sun, Moon and planets went
 * round by formula. Every building saved so far keeps the scene point it was
 * put down at and the time (`hitPoint`, `placedAtPoseTime`), and only this
 * sky turns the two back into a place on the ground. So buildings are still
 * written in it, and older versions go on reading them rightly.
 *
 * What was worked out from the first day on also counts from it: the noon
 * village hours start at (`villageSchedule.ts`) and the hour life began at on
 * the planets (`planetSites.ts`). Never change a number here, and never use
 * it for what is overhead now: that is `getEarthPose()`.
 */
import { EARTH_SPIN_PERIOD, GAME_DAY_SECONDS, GAME_YEAR_DAYS, earthSpin, quatRotate, type EarthPose, type Vec3 } from './earth';
import { FIRST_SUN_M, FIRST_TO_SUN, PLANET_STARTS } from './skyBodies';

const SCALE = 212.5;
const TAU = Math.PI * 2;
const YEAR = GAME_YEAR_DAYS * GAME_DAY_SECONDS;
const EARTH_0: Vec3 = [40 * SCALE, 0, 15 * SCALE];
const EARTH_ROUND_M = Math.hypot(EARTH_0[0], EARTH_0[2]);
const EARTH_ROUND_S = 21600;
const EARTH_PHASE = Math.atan2(EARTH_0[2], EARTH_0[0]);
const SUN_M = FIRST_SUN_M;
const MOON_M = 1700 * 4.5;
const MOON_LEAN = Math.asin(0.18);
const MOON_S = 1 / (1 / (28 * GAME_DAY_SECONDS) + 1 / YEAR);

export function recordPoseAt(seconds: number): EarthPose {
  const round = EARTH_PHASE + (seconds / EARTH_ROUND_S) * TAU;
  const center: Vec3 = [Math.cos(round) * EARTH_ROUND_M, 0, Math.sin(round) * EARTH_ROUND_M];
  const half = ((seconds / YEAR) * TAU) / 2;
  const off = quatRotate([0, Math.sin(half), 0, Math.cos(half)], FIRST_TO_SUN);
  const sun: Vec3 = [center[0] + off[0], center[1] + off[1], center[2] + off[2]];
  const a = (seconds / MOON_S) * TAU;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return {
    center, sun, seconds,
    ...earthSpin((seconds / EARTH_SPIN_PERIOD) * TAU),
    moon: [center[0] + c * MOON_M, center[1] + s * Math.sin(MOON_LEAN) * MOON_M, center[2] - s * Math.cos(MOON_LEAN) * MOON_M],
    moonNorth: [0, Math.cos(MOON_LEAN), Math.sin(MOON_LEAN)],
    planets: PLANET_STARTS.map((p) => {
      const orbit = p.out * SUN_M;
      const b = p.phase + (seconds / (YEAR * p.out ** 1.5)) * TAU;
      const [x, z] = [Math.cos(b) * orbit, -Math.sin(b) * orbit];
      return [sun[0] + x, sun[1] - z * Math.sin(p.lean), sun[2] + z * Math.cos(p.lean)] as Vec3;
    }),
  };
}
