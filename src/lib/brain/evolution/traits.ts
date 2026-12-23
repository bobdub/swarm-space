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

const HUES: ReadonlyArray<readonly [number, string]> = [
  [0.04, 'red'], [0.11, 'orange'], [0.19, 'yellow'], [0.43, 'green'], [0.54, 'teal'], [0.7, 'blue'], [0.82, 'purple'], [0.94, 'pink'], [1.01, 'red'],
];

/** The look in a few words, for the readout: "blue, spotted · 2 large eyes · horns". */
export function describeTraits(t: ArrayLike<number>, off = 0): string {
  const at = (k: number) => t[off + k];
  const tone = at(T_LIGHTNESS) < 0.25 ? 'dark ' : at(T_LIGHTNESS) > 0.75 ? 'pale ' : '';
  const hue = HUES.find(([h]) => at(T_HUE) < h)![1];
  const colour = at(T_SATURATION) < 0.12 ? 'grey' : hue;
  const parts = [`${tone}${colour}${at(T_PATTERN) > 0.35 ? ', spotted' : ''}`];
  const n = eyeCount(t, off);
  const size = at(T_EYE_SIZE) > 0.65 ? 'large ' : at(T_EYE_SIZE) < 0.25 ? 'tiny ' : '';
  parts.push(n === 0 ? 'no eyes' : `${n} ${size}${n === 1 ? 'eye' : 'eyes'}`);
  if (at(T_HORNS) > 0.45) parts.push('horns');
  if (at(T_EARS) > 0.4) parts.push('ears');
  if (at(T_SPINES) > 0.4) parts.push('spines');
  return parts.join(' · ');
}
