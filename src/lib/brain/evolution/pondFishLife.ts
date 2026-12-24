/**
 * The fish stage of evolution: a small breeding population in the village
 * pond.
 *
 * Cells divide; fish breed. Their genome, phenotype and mutation are the
 * same ones the ocean's cells use (`model.ts`, `operators.ts`), and the
 * pond's first fish descend from the same base cell: `FISH_DESCENT` is that
 * line, one mutation after another, replayed by `founderGenome`. That line
 * was chosen: of the mutations the operator can make, the ones that led to
 * a fish. From the founders on nothing is chosen. Two parents each give a
 * fry about half its genes, a mutation follows, and food, danger and age
 * decide who is there to breed next. No landmark pulls on a genome.
 *
 * Time is cut into spawnings (`SPAWN_SECONDS`) on the shared Earth clock.
 * The population at a spawning is a pure function of the one before, so
 * every device has the same fish with the same parents and nothing is sent.
 * People fishing change who is in the pond (`presentFish`, from the shared
 * catches of the last hours alone) but not this bloodline, so the pond
 * cannot be fished out and nobody has to keep every catch ever made.
 *
 * Kernel rules apply: exact arithmetic only (see `operators.ts`), no clock,
 * no chance, no imports from outside.
 */
import { CHEM_GAIN, GENOME_LENGTH, HET_GAIN, SPECIES_DIVERGENCE, STABLE_EPOCHS } from './constants';
import { MEAN_DAYLIGHT, type NurseryEnv } from './environment';
import { BASE_CELL_ID } from './lineage';
import {
  D_CHEM, D_CHEMFLUX, D_EFIS, D_GAMMA, D_HET, D_INTAKE, D_LIFESPAN, D_LIGHT, D_PHENO, D_RISK, D_VIABLE, DERIVED,
  baseGenome, derive,
} from './model';
import { genomeDistance, genomeHash, hash32, mutateGenome, sigmaFor, u01 } from './operators';

/** The pond's first fish are put here on the shared pose clock (s): 23 December 2026, 00:00 UTC. */
export const POND_GENESIS_S = 356 * 86400;
/** The fish spawn this often (s). */
export const SPAWN_SECONDS = 600;
/** Most fish the pond feeds, and how many it starts with. */
export const POND_FISH_CAP = 14;
export const POND_FOUNDERS = 10;
/** Fry that live to be seen from one spawning, at most. */
export const FRY_PER_SPAWN = 2;
/** Spawnings before a fry can breed. */
export const ADULT_SPAWNS = 2;
/** No fish lives longer than this many spawnings (4 h). */
export const MAX_FISH_SPAWNS = 24;
/** Chance of an accident per spawning, before size, armour and speed count. */
const POND_HAZARD = 0.16;
/** How rich the pond is, against what a fish spends. */
const POND_FOOD = 2.5;
/** Spawnings a changed population must hold together before it is a new species. */
const SPECIES_MIN_SPAWNS = 20;
/** A species that has held the pond this many spawnings is stable; its fry then differ from their parents by only this share as much. */
export const STABLE_SPAWNS = STABLE_EPOCHS;
const STABLE_SIGMA = 0.1;
/** Curvature the mutation operator reads here: calm water, quiet drift. */
const POND_CURVATURE = 0;

/** What the pond offers: shallow, sunlit, still fresh water over silt. */
export const POND_ENV: NurseryEnv = {
  seed: 0x90d0f15b, depthM: 2, temperature: 0.5, latLight: 0.75, solarPhase: 0, chem: [0.5, 0.625, 0.5, 0.75, 0.375, 0.25],
};

/** The mutations between the base cell and the first fish, in order. */
export const FISH_DESCENT: readonly number[] = [211, 86, 148, 167, 57, 76, 90, 255, 172, 137, 19, 29, 241, 22];
const DESCENT_SIGMA = 0.05;

export type FishSex = 'female' | 'male';

export interface PondFish {
  id: number;
  /** Both BASE_CELL_ID for a founder. */
  motherId: number;
  fatherId: number;
  sex: FishSex;
  /** Spawning it was born at (founders: before the first). */
  born: number;
  /** Fish generations since the founders. */
  generation: number;
  genome: Float64Array;
  /** The kernel's derived row for this genome in the pond. */
  derived: Float64Array;
  /** Food it gets against what it needs. */
  vigour: number;
}

export interface PondPopulation {
  /** Spawnings since the first fish. */
  spawn: number;
  fish: PondFish[];
  speciesId: number;
  /** Mean genome the present species is measured from. */
  ancestor: Float64Array;
  /** Spawning the present species was named at. */
  speciesSince: number;
  births: number;
  deaths: number;
  /** New species named so far. */
  speciations: number;
}

/** The first fish's genome, replayed from the base cell. */
export function founderGenome(): Float64Array {
  let g = baseGenome();
  FISH_DESCENT.forEach((s, i) => {
    const next = new Float64Array(GENOME_LENGTH);
    mutateGenome(g, 0, next, 0, DESCENT_SIGMA, hash32(0xf15b, i, s));
    g = next;
  });
  return g;
}

/**
 * Food found against energy spent. Food in the pond has to be reached, and
 * a stiff body swims poorly, so speed and suppleness both count.
 */
function vigourOf(d: Float64Array): number {
  const food = d[D_LIGHT] * POND_ENV.latLight * MEAN_DAYLIGHT + d[D_CHEM] * d[D_CHEMFLUX] * CHEM_GAIN + d[D_HET] * HET_GAIN;
  const reach = 0.1 + 0.9 * d[D_PHENO] * d[D_PHENO + 3];
  return (POND_FOOD * d[D_INTAKE] * food * reach) / (d[D_GAMMA] * d[D_EFIS]);
}

function makeFish(id: number, m: number, f: number, sex: FishSex, born: number, generation: number, genome: Float64Array): PondFish {
  const derived = new Float64Array(DERIVED);
  derive(genome, 0, POND_ENV, derived, 0);
  return { id, motherId: m, fatherId: f, sex, born, generation, genome, derived, vigour: vigourOf(derived) };
}

/** The pond when its first fish are put in. */
export function pondGenesis(): PondPopulation {
  const root = founderGenome();
  const speciesId = hash32(genomeHash(root), 0xf15b);
  const fish: PondFish[] = [];
  for (let i = 0; i < POND_FOUNDERS; i++) {
    const id = hash32(POND_ENV.seed, i, 0xf0) || 1;
    const g = new Float64Array(GENOME_LENGTH);
    mutateGenome(root, 0, g, 0, sigmaFor(0, root[14]), hash32(id, 0x6d));
    fish.push(makeFish(id, BASE_CELL_ID, BASE_CELL_ID, i % 2 ? 'male' : 'female', -ADULT_SPAWNS - i, 0, g));
  }
  return { spawn: 0, fish, speciesId, ancestor: root, speciesSince: 0, births: 0, deaths: 0, speciations: 0 };
}

export const isAdult = (f: PondFish, spawn: number) => spawn - f.born >= ADULT_SPAWNS;

/** One of `list`, the well-fed more often. */
function pick(list: readonly PondFish[], h: number): PondFish {
  let total = 0;
  for (const f of list) total += f.vigour;
  let x = u01(h) * total;
  for (const f of list) { x -= f.vigour; if (x < 0) return f; }
  return list[list.length - 1];
}

/** A fry: each gene from one parent or the other, then a mutation. */
export function breed(mother: PondFish, father: PondFish, id: number, sex: FishSex, born: number, stable = false): PondFish {
  const mixed = new Float64Array(GENOME_LENGTH);
  for (let i = 0; i < GENOME_LENGTH; i++) mixed[i] = (hash32(id, i, 0x9e7e) & 1 ? mother : father).genome[i];
  const g = new Float64Array(GENOME_LENGTH);
  mutateGenome(mixed, 0, g, 0, sigmaFor(POND_CURVATURE, mixed[14]) * (stable ? STABLE_SIGMA : 1), hash32(id, 0x6d));
  return makeFish(id, mother.id, father.id, sex, born, (mother.generation > father.generation ? mother : father).generation + 1, g);
}

/** Has the pond's present species held long enough to be stable? */
export const isPondStable = (p: Pick<PondPopulation, 'spawn' | 'speciesSince'>) => p.spawn - p.speciesSince >= STABLE_SPAWNS;

/** The next spawning: some die, then the grown fish breed. */
export function stepPond(p: PondPopulation): PondPopulation {
  const spawn = p.spawn + 1;
  const left = { female: 0, male: 0 };
  for (const f of p.fish) if (isAdult(f, spawn)) left[f.sex]++;
  const alive: PondFish[] = [];
  for (const f of p.fish) {
    const age = spawn - f.born;
    const life = Math.min(MAX_FISH_SPAWNS, 8 + f.derived[D_LIFESPAN] * 0.05);
    const starving = f.vigour < 1 ? 1 - f.vigour : 0;
    const dies = age >= life || f.derived[D_VIABLE] <= 0
      || u01(hash32(f.id, spawn, 0xdead)) < POND_HAZARD * (f.derived[D_RISK] + starving);
    // The last grown fish of its sex holds on until another grows up.
    const last = isAdult(f, spawn) && left[f.sex] <= 1;
    if (dies && !last) { if (isAdult(f, spawn)) left[f.sex]--; continue; }
    alive.push(f);
  }
  const deaths = p.deaths + p.fish.length - alive.length;
  const mothers = alive.filter((f) => f.sex === 'female' && isAdult(f, spawn));
  const fathers = alive.filter((f) => f.sex === 'male' && isAdult(f, spawn));
  let births = p.births;
  for (let k = 0; k < FRY_PER_SPAWN && alive.length < POND_FISH_CAP && mothers.length && fathers.length; k++) {
    const id = hash32(POND_ENV.seed, spawn, k, 0xb1) || 1;
    const females = alive.filter((f) => f.sex === 'female').length;
    const share = females / alive.length;
    const sex: FishSex = share < 0.35 ? 'female' : share > 0.65 ? 'male' : hash32(id, 0x5e) & 1 ? 'female' : 'male';
    alive.push(breed(pick(mothers, hash32(id, 1)), pick(fathers, hash32(id, 2)), id, sex, spawn, isPondStable(p)));
    births++;
  }
  return nameSpecies({ ...p, spawn, fish: alive, births, deaths });
}

/** One breeding pond is one species; it takes a new name once its mean genome has moved far enough, until it is stable. */
function nameSpecies(p: PondPopulation): PondPopulation {
  if (p.spawn - p.speciesSince < SPECIES_MIN_SPAWNS || isPondStable(p)) return p;
  const mean = new Float64Array(GENOME_LENGTH);
  for (const f of p.fish) for (let i = 0; i < GENOME_LENGTH; i++) mean[i] += f.genome[i];
  for (let i = 0; i < GENOME_LENGTH; i++) mean[i] /= p.fish.length;
  if (genomeDistance(mean, 0, p.ancestor, 0) < SPECIES_DIVERGENCE) return p;
  return { ...p, ancestor: mean, speciesId: hash32(genomeHash(mean), p.spawn), speciesSince: p.spawn, speciations: p.speciations + 1 };
}

/** Which spawning the shared pose time (s) falls in. */
export function spawnAt(poseTime: number): number {
  const s = Math.floor((poseTime - POND_GENESIS_S) / SPAWN_SECONDS);
  return s > 0 ? s : 0;
}

/** Populations kept behind the present one: enough to look up any catch that still counts. */
export const HISTORY_SPAWNS = 32;

/** Replays the pond's history to the present, a budget of spawnings at a time. */
export class PondLife {
  private past: PondPopulation[] = [pondGenesis()];

  get now(): PondPopulation { return this.past[this.past.length - 1]; }

  /** The population at a recent spawning. */
  at(spawn: number): PondPopulation {
    const i = spawn - this.past[0].spawn;
    return this.past[i < 0 ? 0 : i >= this.past.length ? this.past.length - 1 : i];
  }

  /** Steps toward `spawn`; true once there. A clock set back starts over. */
  advanceTo(spawn: number, budget: number): boolean {
    if (spawn < this.past[0].spawn) this.past = [pondGenesis()];
    while (this.now.spawn > spawn) this.past.pop();
    for (; budget > 0 && this.now.spawn < spawn; budget--) {
      this.past.push(stepPond(this.now));
      if (this.past.length > HISTORY_SPAWNS) this.past.shift();
    }
    return this.now.spawn === spawn;
  }
}

/** The id of the fry that takes the place of a caught fish. */
export const replacementId = (caughtId: number): number => hash32(caughtId, 0xca) || 1;

/**
 * The fish that are really in the pond: the bloodline's, less the caught
 * ones. At the first spawning after a catch, a fry of two fish still there
 * takes the place, and can in turn be caught.
 * `caught` maps a fish's id to the pose time (s) it was first caught.
 */
export function presentFish(life: PondLife, caught: ReadonlyMap<number, number>): PondFish[] {
  const { fish, spawn } = life.now;
  if (caught.size === 0) return fish;
  const out: PondFish[] = [];
  for (const place of fish) {
    let f: PondFish | null = place;
    for (;;) {
      const at = caught.get(f.id);
      if (at === undefined) break;
      const back = spawnAt(at) + 1;
      if (back > spawn) { f = null; break; }
      f = replacement(life, caught, f, back > f.born ? back : f.born + 1);
      if (f.born > spawn) { f = null; break; }
    }
    if (f) out.push(f);
  }
  return out;
}

function replacement(life: PondLife, caught: ReadonlyMap<number, number>, gone: PondFish, born: number): PondFish {
  const then = life.at(born);
  const id = replacementId(gone.id);
  const parent = (sex: FishSex, salt: number) => {
    const grown = then.fish.filter((f) => f.sex === sex && isAdult(f, born));
    const free = grown.filter((f) => { const at = caught.get(f.id); return at === undefined || spawnAt(at) >= born; });
    // With every one of them caught, the eggs already laid carry the pond on.
    return pick(free.length ? free : grown.length ? grown : then.fish, hash32(id, salt));
  };
  return breed(parent('female', 1), parent('male', 2), id, gone.sex, born, isPondStable(then));
}
