/**
 * Looks: a second set of sixteen inherited values beside the genome, for
 * eyes, colour, pattern and the parts a body grows.
 *
 * They are carried by every lineage from the base cell on and mutate by the
 * same UQRC operator, on their own seeds. In the sea they only drift. On
 * land they matter (`applyTraits`): eyes find food and see danger but cost
 * energy, a colour close to the sand hides a body while a bright one breeds
 * sooner, horns and spines protect but are heavy, long legs cover ground.
 *
 * On a meadow the same values shape a rooted body: neck is its stem, ears the
 * spread of its leaves or cap, spines its thorns; eyes and legs only drift.
 *
 * Kernel rules apply: exact arithmetic, no clock, no chance.
 */
import { GENOME_LENGTH } from './constants';
import type { NurseryEnv } from './environment';
import { D_EFIS, D_GAMMA, D_HET, D_INTAKE, D_MOTILITY, D_RISK } from './model';
import { clamp01 } from './operators';

export const T_EYES = 0;
export const T_EYE_SIZE = 1;
export const T_HUE = 2;
export const T_SATURATION = 3;
export const T_LIGHTNESS = 4;
export const T_PATTERN = 5;
export const T_PATTERN_HUE = 6;
export const T_EARS = 7;
export const T_SNOUT = 8;
export const T_LEG_LENGTH = 9;
export const T_LEG_PAIRS = 10;
export const T_TAIL = 11;
export const T_HORNS = 12;
export const T_SPINES = 13;
export const T_NECK = 14;
export const T_EYE_HUE = 15;
/** As many as the genome has genes, so the same mutation operator serves both. */
export const TRAITS = GENOME_LENGTH;

/** The base cell: pale, eyeless and plain. */
export const BASE_TRAITS: readonly number[] = [
  0.05, 0.2, 0.4, 0.3, 0.6, 0.1, 0.5, 0.05, 0.1, 0.4, 0.35, 0.2, 0.05, 0.05, 0.1, 0.5,
];

/** Colour of dry sand, as [hue, saturation, lightness] traits. */
const SAND = [0.12, 0.4, 0.6];

/** Eyes drawn and used: none, one, two, four or six. */
export function eyeCount(t: ArrayLike<number>, off = 0): number {
  const e = t[off + T_EYES];
  return e < 0.15 ? 0 : e < 0.25 ? 1 : e < 0.75 ? 2 : e < 0.9 ? 4 : 6;
}

export function legPairs(t: ArrayLike<number>, off = 0): number {
  const l = t[off + T_LEG_PAIRS];
  return l < 0.2 ? 1 : l < 0.65 ? 2 : l < 0.85 ? 3 : 4;
}

/** How well it sees, in [0, 1]. */
export function sightOf(t: ArrayLike<number>, off = 0): number {
  const n = eyeCount(t, off);
  return n === 0 ? 0 : clamp01((0.35 + 0.65 * t[off + T_EYE_SIZE]) * (n === 1 ? 0.6 : n === 2 ? 0.9 : 1));
}

/** How far its colour stands out from sand, in [0, 1]. Hue counts only as far as it is saturated. */
export function showinessOf(t: ArrayLike<number>, off = 0): number {
  let dh = Math.abs(t[off + T_HUE] - SAND[0]);
  if (dh > 0.5) dh = 1 - dh;
  const s = t[off + T_SATURATION];
  const pattern = 0.2 * t[off + T_PATTERN];
  return clamp01(2 * dh * s + 0.5 * Math.abs(s - SAND[1]) + Math.abs(t[off + T_LIGHTNESS] - SAND[2]) + pattern);
}

/** Lets looks count in the derived row at `d[o…]`. Only on land. */
export function applyTraits(t: ArrayLike<number>, off: number, env: NurseryEnv, d: Float64Array, o: number): void {
  if (!env.land) return;
  const sight = sightOf(t, off);
  const show = showinessOf(t, off);
  if (env.rooted) {
    // A rooted body has no use for eyes or legs. Height and spread gather more
    // but cost upkeep, thorns protect, and a showy one is found sooner by what
    // carries its spores, and by grazers.
    const stem = t[off + T_NECK];
    const spread = t[off + T_EARS];
    const thorns = t[off + T_SPINES];
    d[o + D_INTAKE] *= 1 + 0.15 * stem + 0.2 * spread;
    d[o + D_GAMMA] *= 1 + 0.12 * stem + 0.12 * spread + 0.1 * thorns;
    d[o + D_RISK] *= (0.7 + 0.6 * show) / (1 + 0.6 * thorns);
    d[o + D_EFIS] *= 1 - 0.2 * show;
    return;
  }
  const horns = t[off + T_HORNS];
  const spines = t[off + T_SPINES];
  const legs = t[off + T_LEG_LENGTH];
  d[o + D_INTAKE] *= 1 + 0.2 * sight + 0.08 * t[off + T_SNOUT];
  d[o + D_HET] *= 1 + 0.4 * sight;
  d[o + D_GAMMA] *= 1 + 0.12 * sight + 0.12 * horns + 0.1 * spines + 0.1 * legs + 0.05 * t[off + T_NECK];
  d[o + D_RISK] *= ((0.7 + 0.9 * show) * (1 - 0.25 * sight)) / (1 + 0.5 * horns + 0.4 * spines + 0.2 * t[off + T_EARS]);
  d[o + D_EFIS] *= 1 - 0.2 * show;
  d[o + D_MOTILITY] = clamp01(d[o + D_MOTILITY] * (0.75 + 0.5 * legs));
}
