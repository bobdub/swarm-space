/**
 * What a nursery offers its cells. Every field is quantised when the
 * nursery is seeded, so the kernel reads only exact numbers.
 */
import { hash32 } from './operators';
import { CHEM_COUNT, EPOCH_SECONDS, LITTER, POND_LEFTOVERS, TICK_SECONDS } from './constants';
import { EARTH_LIFE, type LifeWorld } from './lifeWorld';

/** The lineage a shore or meadow descends from: the sea's first walker or first plant, not a landmark. */
export interface Founder {
  epoch: number;
  lineageId: number;
  speciesId: number;
  generation: number;
  /** Branchings between it and the base cell. */
  depth: number;
  genome: readonly number[];
  /** Its looks (`traits.ts`). */
  traits: readonly number[];
}

export interface NurseryEnv {
  /** The world it is on. Left out, the Earth. */
  world?: LifeWorld;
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
  /** True on a shore: no water to hold a body up or keep it wet. */
  land?: boolean;
  /** True on a meadow: land where only bodies that stay in one place live, on light, soil and litter. */
  rooted?: boolean;
  /** True on the bed of the village pond: rooted life under water, which holds a body up and keeps it wet. */
  wet?: boolean;
  /** Who first settled here. Without one, the base cell did. */
  founder?: Founder;
  /** Chemical availability [H, C, N, O, P, S], each in [0, 1]. */
  chem: number[];
}

/**
 * The shore beside a nursery: the same light and warmth, no water, and half
 * the dissolved food, as the tide leaves it on the sand.
 */
export function shoreEnvOf(sea: NurseryEnv, founder?: Founder): NurseryEnv {
  return { ...sea, seed: hash32(sea.seed, 0x5402e), depthM: 0, land: true, founder, chem: sea.chem.map((c) => c / 2) };
}

/** The meadow behind that shore: the same air and food, for bodies that stay where they are. */
export function meadowEnvOf(sea: NurseryEnv, founder?: Founder): NurseryEnv {
  return { ...shoreEnvOf(sea, founder), seed: hash32(sea.seed, 0x6a55), rooted: true };
}

/** The bed of a pond: a meadow's rules with the pond's own water, light and food over them. */
export function pondBedEnvOf(pond: NurseryEnv, founder?: Founder): NurseryEnv {
  return { ...pond, seed: hash32(pond.seed, 0x11f7), land: true, rooted: true, wet: true, founder };
}

/** What there is to absorb where `occupancy` of the place is lived in: rooted absorbers have litter in the soil too. */
export function remainsAt(env: NurseryEnv, occupancy: number): number {
  return env.wet ? POND_LEFTOVERS * occupancy : occupancy + (env.rooted ? LITTER : 0);
}

/** Mean over a day of the daylight curve below. */
export const MEAN_DAYLIGHT = 1 / 3;

/** Solar hour in [0, 24) at a nursery, from the life clock alone. */
export function solarHourOf(env: NurseryEnv, epoch: number, tick: number): number {
  const { genesisS, dayS } = env.world ?? EARTH_LIFE;
  const t = genesisS + epoch * EPOCH_SECONDS + tick * TICK_SECONDS;
  const u = t / dayS + env.solarPhase;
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
