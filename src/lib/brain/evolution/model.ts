/**
 * The cell and its genome.
 *
 * Every lineage starts from one minimal cell u = (r, ρ, c, E, φ): radius,
 * density relative to water, chemical composition [H,C,N,O,P,S], free
 * energy and UQRC phase. A fixed-length genome of continuous values in
 * [0, 1] controls membrane, metabolism, growth, locomotion and
 * reproduction through the functions below; there is no list of named
 * traits to switch on.
 *
 * Gene ring (index: what the functions read it as):
 *   0 permeability · 1 wall · 2 adhesion · 3 light harvest · 4 chemical
 *   harvest · 5 absorption of others · 6 efficiency · 7 growth · 8 size ·
 *   9 storage · 10 motility · 11 buoyancy · 12 sensing · 13 fission
 *   threshold · 14 mutability · 15 cooperation
 */
import {
  AXES, CHEM_COUNT, GAMMA0, GENOME_LENGTH, LAND_MAX_LOSS, LAND_MIN_MASS, LAND_MIN_STRIDE, LAND_STAND, LAND_STAND_PER_MASS,
} from './constants';
import { MEAN_DAYLIGHT, type NurseryEnv } from './environment';
import { EARTH_LIFE } from './lifeWorld';
import { clamp01 } from './operators';

export const BASE_GENOME: readonly number[] = [
  0.55, 0.15, 0.1, 0.15, 0.5, 0.1, 0.3, 0.5, 0.1, 0.2, 0.1, 0.4, 0.1, 0.5, 0.5, 0.1,
];

export function baseGenome(): Float64Array {
  return Float64Array.from(BASE_GENOME);
}

/** Derived row layout: everything a cell needs each tick, computed once at birth. */
export const D_PHENO = 0; // 6 morphospace axes
export const D_LIGHT = 6; // share of the harvest budget spent on light
export const D_CHEM = 7; // … on chemicals
export const D_HET = 8; // … on absorbing others
export const D_CHEMFLUX = 9;
export const D_INTAKE = 10;
export const D_GAMMA = 11;
export const D_EFIS = 12;
export const D_EMIN = 13;
export const D_LIFESPAN = 14;
export const D_VIABLE = 15; // viability margin; ≤ 0 cannot live in this medium
export const D_RADIUS = 16; // metres
export const D_DENSITY = 17; // relative to water
export const D_MOTILITY = 18;
export const D_MUTABILITY = 19;
export const D_RISK = 20; // how exposed it is to being eaten or broken
export const DERIVED = 21;

/** Membrane selectivity for chemical k: a blend of two genes across the ring. */
export function selectivity(g: Float64Array, off: number, k: number): number {
  return 0.5 * (g[off + k] + g[off + GENOME_LENGTH - 1 - k]);
}

/**
 * F(genome, environment): the phenotype and every metabolic parameter.
 * Writes DERIVED numbers at `out[outOff…]`.
 */
export function derive(g: Float64Array, off: number, env: NurseryEnv, out: Float64Array, outOff: number): void {
  const perm = g[off], wall = g[off + 1], adh = g[off + 2], photo = g[off + 3], chemo = g[off + 4];
  const het = g[off + 5], eff = g[off + 6], grow = g[off + 7], size = g[off + 8], store = g[off + 9];
  const mot = g[off + 10], buoy = g[off + 11], sense = g[off + 12], fisT = g[off + 13];
  const mutab = g[off + 14], coop = g[off + 15];
  const T = env.temperature;

  const mass = clamp01(size * size * (0.3 + 0.7 * adh));
  const loc = clamp01(mot * (0.6 + 0.4 * sense) * (1 - 0.5 * wall));
  const budget = photo + chemo + het + 0.25;
  const sP = photo / budget, sC = chemo / budget, sH = het / budget;
  let flux = 0;
  for (let k = 0; k < CHEM_COUNT; k++) flux += env.chem[k] * selectivity(g, off, k);
  flux = (flux / CHEM_COUNT) * 2;

  const madeFromLight = sP * env.latLight * MEAN_DAYLIGHT * 3;
  const madeFromChem = sC * flux;
  out[outOff + D_PHENO] = loc;
  out[outOff + D_PHENO + 1] = (madeFromLight + madeFromChem) / (madeFromLight + madeFromChem + sH + 1e-9);
  out[outOff + D_PHENO + 2] = clamp01(0.75 * wall + 0.25 * store);
  out[outOff + D_PHENO + 3] = clamp01(1 - 0.85 * wall * (0.4 + 0.6 * store));
  out[outOff + D_PHENO + 4] = clamp01(0.5 * adh + 0.5 * coop);
  out[outOff + D_PHENO + 5] = mass;

  out[outOff + D_LIGHT] = sP;
  out[outOff + D_CHEM] = sC;
  out[outOff + D_HET] = sH * (0.5 + 0.5 * loc);
  out[outOff + D_CHEMFLUX] = flux;
  // Surface feeds, volume costs: a bigger body takes in less per unit of itself.
  out[outOff + D_INTAKE] = (perm * (1 - 0.35 * eff) * (0.6 + 0.8 * grow) * (0.7 + 0.6 * T)) / (1 + 0.8 * mass);
  out[outOff + D_GAMMA] = GAMMA0
    * (1 + 1.2 * mot + 0.5 * wall + 0.8 * mass + 0.3 * sense + 0.4 * grow + 0.3 * perm)
    * (1 - 0.5 * eff) * (0.75 + 0.5 * T)
    // Cells that hold together and share spend less each.
    * (1 - 0.3 * adh * coop);
  out[outOff + D_EFIS] = (0.6 + 0.8 * fisT) * (1 + 1.2 * mass);
  out[outOff + D_EMIN] = 0.12 * (1 + mass);
  out[outOff + D_LIFESPAN] = Math.floor(50 + 150 * eff + 100 * wall + 150 * mass);
  const density = 0.92 + 0.22 * store + 0.12 * wall - 0.18 * buoy;
  const lysis = 0.9 - (perm - wall);
  const station = 0.14 + 0.3 * mot + 0.3 * buoy - Math.abs(density - 1);
  const thermal = 0.3 + 0.5 * wall - Math.abs(T - 0.5);
  if (env.wet) {
    // Rooted under water: nothing to dry it out or weigh it down, and what floats up gets more light.
    out[outOff + D_VIABLE] = Math.min(lysis, thermal, LAND_MIN_STRIDE - loc, mass - LAND_MIN_MASS);
    out[outOff + D_INTAKE] *= 0.9 + 0.3 * liftOf(density);
  } else if (env.land) {
    // In air a body must keep its water in, hold its weight up and carry itself, or else stay rooted.
    const { pull } = env.world ?? EARTH_LIFE;
    const skin = LAND_MAX_LOSS - perm * (1 - 0.8 * wall);
    const stand = out[outOff + D_PHENO + 2] - (LAND_STAND + LAND_STAND_PER_MASS * mass * pull);
    const stride = env.rooted ? LAND_MIN_STRIDE - loc : loc - LAND_MIN_STRIDE;
    out[outOff + D_VIABLE] = Math.min(skin, stand, thermal, stride, mass - LAND_MIN_MASS);
  } else {
    out[outOff + D_VIABLE] = Math.min(lysis, station, thermal);
  }
  out[outOff + D_RADIUS] = 1e-6 * (1 + 999 * mass);
  out[outOff + D_DENSITY] = density;
  out[outOff + D_MOTILITY] = loc;
  out[outOff + D_MUTABILITY] = mutab;
  // A wall, a larger body and speed all make a cell harder to take.
  out[outOff + D_RISK] = 1 / (1 + 3 * mass + 1.5 * wall + loc);
}

/** How far water carries a rooted body up from the bed: 0 stays on it, 1 floats at the surface. */
export function liftOf(density: number): number {
  return clamp01((1.04 - density) / 0.16);
}

/** Just the six morphospace coordinates of a genome in an environment. */
export function phenotypeOf(g: Float64Array, env: NurseryEnv, off = 0): number[] {
  const row = new Float64Array(DERIVED);
  derive(g, off, env, row, 0);
  return Array.from(row.subarray(0, AXES));
}

/** Composition the membrane settles to: availability times selectivity, normalised. */
export function compositionTarget(g: Float64Array, off: number, env: NurseryEnv, out: Float64Array, outOff: number): void {
  let s = 0;
  for (let k = 0; k < CHEM_COUNT; k++) {
    const v = env.chem[k] * selectivity(g, off, k) + 1e-6;
    out[outOff + k] = v;
    s += v;
  }
  for (let k = 0; k < CHEM_COUNT; k++) out[outOff + k] /= s;
}
