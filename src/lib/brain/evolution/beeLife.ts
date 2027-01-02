/**
 * The bees' stage of evolution: colonies that breed through their queens.
 *
 * The village's honey hive is where it starts. Its first queen descends from
 * the same base cell as everything else: `BEE_DESCENT` is that line, one
 * mutation after another, replayed by `founderQueenGenome`. Like the pond
 * fish's, that line was chosen: of the mutations the operator can make, the
 * ones that led to the bee's landmark, where the village's bees have always
 * been. From her on nothing is chosen and no landmark pulls on a genome.
 *
 * Time is cut into the village's own days (`GAME_DAY_S`, turning at its
 * midnight). Each day some colonies fail, an old queen gives way to her
 * daughter, and a strong colony raises a young queen who leaves with part of
 * the workers to found a hive of her own in reach. A daughter takes about
 * half her genes from her mother and half from the drone her mother met, a
 * mutation follows, and food, crowding and danger decide which queens go on.
 *
 * The colonies of a day are a pure function of the day before and the ground
 * (`BeeGround`), so every device has the same queens and nothing is sent.
 * Besides the village's hive there may be one other that people keep
 * (`BeeGround.kept`), settled with a daughter of the village's queen.
 * What players do to a hive or its tree moves that hive for a while
 * (`nature/wildHives.ts`) but never enters this history.
 *
 * Kernel rules apply: exact arithmetic only (see `operators.ts`), no clock,
 * no chance, no imports from outside.
 */
import { GAME_DAY_S, GENOME_LENGTH, LAND_SIGMA } from './constants';
import { defaultEnv, type NurseryEnv } from './environment';
import { D_GAMMA, D_INTAKE, D_LIFESPAN, D_PHENO, D_RISK, DERIVED, baseGenome, derive } from './model';
import { genomeDistance, genomeHash, hash32, mutateGenome, sigmaFor, u01 } from './operators';

/** Day 0 begins here on the shared pose clock (s): a village midnight, 24 December 2026, 22:20 UTC (25 December, 11:20 in Auckland). */
export const BEE_GENESIS_S = 30_925_196;
/** The village hive's place in `BeeGround`; every other place is a wild patch's index. */
export const VILLAGE_SITE = -1;
/** Most colonies the world holds. */
export const MAX_COLONIES = 240;
/** Days a queen reigns before she can send a daughter out. */
export const SWARM_MIN_DAYS = 3;
/** Chance per day that such a colony, just feeding itself, sends one out. */
const SWARM_CHANCE = 0.2;
/** One swarm in this many is caught by the wind and may come down across the sea. */
const WIND_ONE_IN = 10;
/** Chance per day that a colony is lost, before food and danger count. */
const LOSS_BASE = 0.01;
const LOSS_RISK = 0.03;
const LOSS_STARVING = 0.15;
/** How much of its food a colony loses when every place in reach is taken. */
const CROWDING = 0.5;
/** Founders feed this well on ordinary ground. */
const FOOD = 1.35;
/** How far a queen's genome is from her species' first when hers is a new one: breeding across hives holds bees together, so less than a walker's. */
const DIVERGENCE = 0.11;
/** Days a species must have held on to become stable; its daughters then differ by only this share as much. */
export const BEE_STABLE_DAYS = 98;
const STABLE_SIGMA = 0.1;
/** Curvature the mutation operator reads here: quiet drift. */
const BEE_CURVATURE = 0;
const SEED = 0xbee5eed;

/** The mutations between the base cell and the first queen, in order. */
export const BEE_DESCENT: readonly number[] = [
  156, 52, 70, 156, 4, 253, 78, 192, 112, 152, 100, 11, 232, 142, 217, 231, 89, 3, 224, 109,
];
const DESCENT_SIGMA = 0.05;

/** The first queen's looks (`traits.ts`): honey yellow, black bands. */
export const FOUNDER_LOOKS: readonly number[] = [
  0.5, 0.5, 0.127, 1, 0.61, 0.05, 0.1, 0.1, 0.3, 0.3, 0.7, 0.1, 0.05, 0.1, 0.1, 0.1,
];

export interface BeePlace {
  env: NurseryEnv;
  /** What the flowers here give, 1 on ordinary ground. */
  forage: number;
}

/** Where bees can live. Answers must depend on shared terrain alone. */
export interface BeeGround {
  place(site: number, day?: number): BeePlace;
  /** Places round `site`, always in the same order, whose bees share its flowers and its drones; `far` for those within the wind's reach. */
  near(site: number, far: boolean, day?: number): readonly number[];
  /** Places a swarm from `site` may settle in, `far` when the wind carries it; `near` when left out. */
  reach?(site: number, far: boolean, day?: number): readonly number[];
  /** A hive people keep like the village's: never lost, and settled by them from the village on `day`. No place has it `near`. */
  kept?: { site: number; day: number };
}

export interface Queen {
  id: number;
  /** 0 for the first queen. */
  motherId: number;
  /** Queen whose drone fathered her. */
  fatherId: number;
  /** Queens between her and the first. */
  generation: number;
  /** Day her reign began. */
  crowned: number;
  genome: Float64Array;
  looks: Float64Array;
  /** The kernel's derived row for her genome where she lives. */
  derived: Float64Array;
  speciesId: number;
  /** Genome her species is measured from, and the day it was named. */
  ancestor: Float64Array;
  speciesSince: number;
}

export interface Colony {
  id: number;
  site: number;
  /** The colony it swarmed from; 0 for the village's. */
  parentId: number;
  parentSite: number;
  /** Day it was founded. */
  founded: number;
  queen: Queen;
  /** Food it gets against what it needs. */
  vigour: number;
}

export interface BeePopulation {
  day: number;
  colonies: Colony[];
  swarms: number;
  losses: number;
  speciations: number;
}

export function founderQueenGenome(): Float64Array {
  let g = baseGenome();
  BEE_DESCENT.forEach((s, i) => {
    const next = new Float64Array(GENOME_LENGTH);
    mutateGenome(g, 0, next, 0, DESCENT_SIGMA, hash32(0xbee, i, s));
    g = next;
  });
  return g;
}

function derivedAt(genome: Float64Array, env: NurseryEnv): Float64Array {
  const d = new Float64Array(DERIVED);
  derive(genome, 0, env, d, 0);
  return d;
}

/** Food carried home against energy spent: swift, light bees that work together do best. */
function thrift(d: Float64Array): number {
  const flight = 0.2 + 0.8 * d[D_PHENO];
  const together = 0.4 + 0.6 * d[D_PHENO + 4];
  return (d[D_INTAKE] * flight * together) / (d[D_GAMMA] * (1 + 4 * d[D_PHENO + 5]));
}

let founderThrift = 0;

/** `taken`: share of the places in reach that other colonies hold. */
function vigourOf(d: Float64Array, place: BeePlace, taken: number): number {
  if (!founderThrift) founderThrift = thrift(derivedAt(founderQueenGenome(), defaultEnv()));
  return (FOOD * place.forage * (1 - CROWDING * taken) * thrift(d)) / founderThrift;
}

/** Days she reigns before a daughter takes her place. */
export const reignOf = (q: Queen): number => 8 + Math.floor(q.derived[D_LIFESPAN] * 0.06);

export const isBeeSpeciesStable = (q: Pick<Queen, 'speciesSince'>, day: number): boolean => day - q.speciesSince >= BEE_STABLE_DAYS;

export function beeGenesis(ground: BeeGround): BeePopulation {
  const genome = founderQueenGenome();
  const place = ground.place(VILLAGE_SITE);
  const derived = derivedAt(genome, place.env);
  const queen: Queen = {
    id: hash32(SEED, 1) || 1, motherId: 0, fatherId: 0, generation: 0, crowned: -SWARM_MIN_DAYS,
    genome, looks: Float64Array.from(FOUNDER_LOOKS), derived,
    speciesId: hash32(genomeHash(genome), SEED), ancestor: genome, speciesSince: 0,
  };
  const home: Colony = {
    id: hash32(SEED, 2) || 1, site: VILLAGE_SITE, parentId: 0, parentSite: VILLAGE_SITE, founded: 0,
    queen, vigour: vigourOf(derived, place, 0),
  };
  return { day: 0, colonies: [home], swarms: 0, losses: 0, speciations: 0 };
}

/** A daughter: each gene from one parent or the other, then a mutation. */
export function raiseQueen(mother: Queen, drone: Queen, id: number, day: number, env: NurseryEnv): Queen {
  const sigma = sigmaFor(BEE_CURVATURE, mother.genome[14]) * LAND_SIGMA * (isBeeSpeciesStable(mother, day) ? STABLE_SIGMA : 1);
  const mix = (a: Float64Array, b: Float64Array, salt: number): Float64Array => {
    const mixed = new Float64Array(GENOME_LENGTH);
    for (let i = 0; i < GENOME_LENGTH; i++) mixed[i] = (hash32(id, i, salt) & 1 ? a : b)[i];
    const out = new Float64Array(GENOME_LENGTH);
    mutateGenome(mixed, 0, out, 0, sigma, hash32(id, salt, 0x6d));
    return out;
  };
  const genome = mix(mother.genome, drone.genome, 0x9e7e);
  const isNew = !isBeeSpeciesStable(mother, day)
    && genomeDistance(genome, 0, mother.ancestor, 0) >= DIVERGENCE;
  return {
    id, motherId: mother.id, fatherId: drone.id, generation: mother.generation + 1, crowned: day,
    genome, looks: mix(mother.looks, drone.looks, 0x100c), derived: derivedAt(genome, env),
    speciesId: isNew ? hash32(genomeHash(genome), id) : mother.speciesId,
    ancestor: isNew ? genome : mother.ancestor,
    speciesSince: isNew ? day : mother.speciesSince,
  };
}

/** The next day: colonies fail, daughters succeed old queens, and young queens leave to found hives. */
export function stepBees(p: BeePopulation, ground: BeeGround): BeePopulation {
  const day = p.day + 1;
  const held = new Map<number, Colony>();
  for (const c of p.colonies) held.set(c.site, c);

  const taken = (site: number): number => {
    const near = ground.near(site, false, day);
    let n = 0;
    for (const s of near) if (held.has(s)) n++;
    return near.length ? n / near.length : 0;
  };
  const kept: Colony[] = [];
  for (const c of p.colonies) {
    const vigour = vigourOf(c.queen.derived, ground.place(c.site, day), taken(c.site));
    const starving = vigour < 1 ? 1 - vigour : 0;
    const lost = c.site !== VILLAGE_SITE && c.site !== ground.kept?.site
      && u01(hash32(c.id, day, 0xdead)) < LOSS_BASE + LOSS_RISK * c.queen.derived[D_RISK] + LOSS_STARVING * starving;
    if (!lost) kept.push({ ...c, vigour });
  }
  held.clear();
  for (const c of kept) held.set(c.site, c);

  /** A queen in reach of the same species, whose drones a young queen of `c` may meet; her own colony's if there is none. */
  const droneFor = (c: Colony, id: number): Queen => {
    const kin: Queen[] = [];
    for (const s of ground.near(c.site, false, day)) {
      const o = held.get(s);
      if (o && o !== c && o.queen.speciesId === c.queen.speciesId) kin.push(o.queen);
    }
    return kin.length ? kin[Math.floor(u01(hash32(id, 0xd0e)) * kin.length)] : c.queen;
  };

  let speciations = p.speciations;
  const crown = (c: Colony, id: number, env: NurseryEnv): Queen => {
    const q = raiseQueen(c.queen, droneFor(c, id), id, day, env);
    if (q.speciesId !== c.queen.speciesId) speciations++;
    return q;
  };

  for (const c of kept) {
    if (day - c.queen.crowned < reignOf(c.queen)) continue;
    c.queen = crown(c, hash32(c.id, day, 0x0e1) || 1, ground.place(c.site, day).env);
  }

  const reach = ground.reach ?? ground.near;
  const young: Colony[] = [];
  for (const c of kept) {
    if (kept.length + young.length >= MAX_COLONIES) break;
    if (day - c.queen.crowned < SWARM_MIN_DAYS) continue;
    if (u01(hash32(c.id, day, 0x5a)) >= SWARM_CHANCE * (c.vigour > 2 ? 2 : c.vigour)) continue;
    const id = hash32(c.id, day, 0xc0) || 1;
    const windy = hash32(id, 0x31d) % WIND_ONE_IN === 0;
    let best = VILLAGE_SITE;
    let bestScore = 0;
    for (const s of reach(c.site, windy, day)) {
      if (held.has(s)) continue;
      const score = ground.place(s, day).forage * (0.5 + u01(hash32(id, s, 0x51)));
      if (score > bestScore) { bestScore = score; best = s; }
    }
    // Nowhere free in reach: she stays, and nothing comes of it.
    if (best === VILLAGE_SITE) continue;
    const place = ground.place(best, day);
    const queen = crown(c, hash32(id, 0x0e2) || 1, place.env);
    const colony: Colony = {
      id, site: best, parentId: c.id, parentSite: c.site, founded: day, queen, vigour: vigourOf(queen.derived, place, 0),
    };
    held.set(best, colony);
    young.push(colony);
  }
  if (ground.kept?.day === day) {
    const { site } = ground.kept, mother = kept.find((c) => c.site === VILLAGE_SITE)!;
    const place = ground.place(site, day), id = hash32(SEED, 3) || 1;
    const queen = raiseQueen(mother.queen, mother.queen, hash32(id, 0x0e2) || 1, day, place.env);
    young.push({ id, site, parentId: mother.id, parentSite: VILLAGE_SITE, founded: day, queen, vigour: vigourOf(queen.derived, place, 0) });
  }
  return {
    day, colonies: [...kept, ...young],
    swarms: p.swarms + young.length, losses: p.losses + p.colonies.length - kept.length, speciations,
  };
}

/** Which day the shared pose time (s) falls in; negative before the bees were let go. */
export const beeDayAt = (poseTime: number): number => Math.floor((poseTime - BEE_GENESIS_S) / GAME_DAY_S);
/** Pose time (s) a day begins. */
export const beeDayStart = (day: number): number => BEE_GENESIS_S + day * GAME_DAY_S;

/** Replays the bees' history to the present, a budget of days at a time. */
export class BeeLife {
  now: BeePopulation;
  /** The day before `now`; the same one at the beginning. */
  before: BeePopulation;

  constructor(private readonly ground: BeeGround) {
    this.now = this.before = beeGenesis(ground);
  }

  /** Steps toward `day`; true once there. A clock set back starts over. */
  advanceTo(day: number, budget: number): boolean {
    const to = day > 0 ? day : 0;
    if (to < this.now.day) this.now = this.before = beeGenesis(this.ground);
    for (; budget > 0 && this.now.day < to; budget--) {
      this.before = this.now;
      this.now = stepBees(this.now, this.ground);
    }
    return this.now.day === to;
  }
}
