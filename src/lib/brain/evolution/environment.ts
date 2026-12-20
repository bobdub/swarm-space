/**
 * What a nursery offers its cells. Every field is quantised when the
 * nursery is seeded, so the kernel reads only exact numbers.
 */
import { CHEM_COUNT, EPOCH_SECONDS, GAME_DAY_S, LIFE_GENESIS_S, TICK_SECONDS } from './constants';

export interface NurseryEnv {
  /** Seed of this nursery's lineages. */
  seed: number;
  /** Water depth (m). */
  depthM: number;
  /** Temperature band in [0, 1] (0 polar, 1 equatorial). */
  temperature: number;
  /** Peak light at noon in [0, 1], from latitude. */
  latLight: number;
  /** Solar day fraction at pose time 0, in [0, 1). */
  solarPhase: number;
  /** Chemical availability [H, C, N, O, P, S], each in [0, 1]. */
  chem: number[];
}

/** Mean over a day of the daylight curve below. */
export const MEAN_DAYLIGHT = 1 / 3;

/** Solar hour in [0, 24) at a nursery, from the life clock alone. */
export function solarHourOf(env: NurseryEnv, epoch: number, tick: number): number {
  const t = LIFE_GENESIS_S + epoch * EPOCH_SECONDS + tick * TICK_SECONDS;
  const u = t / GAME_DAY_S + env.solarPhase;
  return (u - Math.floor(u)) * 24;
}

/** Light reaching the colony at a tick, in [0, 1]: a parabola from 06:00 to 18:00. */
export function lightAt(env: NurseryEnv, epoch: number, tick: number): number {
  const d = (solarHourOf(env, epoch, tick) - 12) / 6;
  const day = 1 - d * d;
  return day > 0 ? env.latLight * day : 0;
}

/** A plain mid-ocean environment, for tests and defaults. */
export function defaultEnv(seed = 1): NurseryEnv {
  return { seed, depthM: 12, temperature: 0.5, latLight: 0.75, solarPhase: 0, chem: [0.5, 0.5, 0.4, 0.6, 0.3, 0.3] };
}

export function chemTotal(env: NurseryEnv): number {
  let s = 0;
  for (let k = 0; k < CHEM_COUNT; k++) s += env.chem[k];
  return s;
}
