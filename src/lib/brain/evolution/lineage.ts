/**
 * Lineages: the canonical ancestry of a nursery, one checkpoint per epoch.
 *
 * A checkpoint is at most MAX_LINEAGES lineage anchors, each a genome and
 * its share of the nursery's capacity. `stepCheckpoint` is a pure function
 * of the checkpoint and the nursery's environment: lineages that take in
 * energy and reproduce hold more of the next epoch, there is no "best
 * trait" score, and a lineage that cannot feed or live in the medium
 * shrinks until it is gone. New lineages branch from living ones by the
 * UQRC mutation operator, most of all at curvature excursions.
 *
 * Every lineage descends from its world's one base cell (`rootId`); landmarks are
 * never parents. A branch becomes a new species only after its genome has
 * moved far enough from its branch ancestor and it has held a viable
 * population for several epochs.
 *
 * From its world's settling epoch on all of this runs slower, so a species lasts, and
 * one that has lived well for STABLE_EPOCHS becomes stable: its largest
 * lineage keeps its genome, its name and a refuge, whatever luck, hard
 * seasons or newcomers bring. It still branches now and then, and a branch
 * that moves far enough is a new species with its own way to go.
 */
import {
  BRANCH_BASE, BRANCH_FRACTION, BRANCH_MIN_SHARE, BRANCH_SPIKE, LAND_BRANCH_BASE, LAND_MIN_SHARE, LAND_PACE, LAND_SHARE_DRIFT, LAND_SIGMA,
  LAND_SPECIES_DIVERGENCE, LAND_SPECIES_MIN_EPOCHS, SIGMA_MAX, CHEM_GAIN, COMPETE, EPOCH_TICKS, HAZARD,
  HET_GAIN, KAPPA, LANDING_SHARE, MAX_LINEAGES, MIN_SHARE, PREDATION, REPRO_RATE, RESETTLE_EPOCHS, SEA_PACE, SELECT, SHARE_DRIFT,
  SPECIES_DIVERGENCE, SPECIES_MIN_EPOCHS, STABLE_EPOCHS, STABLE_MIN_SHARE, STABLE_REFUGE, VIABLE_SHARE,
} from './constants';
import { MEAN_DAYLIGHT, remainsAt, type Founder, type NurseryEnv } from './environment';
import { EARTH_LIFE } from './lifeWorld';
import {
  D_CHEM, D_CHEMFLUX, D_EFIS, D_EMIN, D_GAMMA, D_HET, D_INTAKE, D_LIFESPAN, D_LIGHT, D_RISK, D_VIABLE,
  DERIVED, baseGenome, derive,
} from './model';
import { curvatureAt, excursion, genomeDistance, genomeHash, hash32, mutateGenome, noise, sigmaFor, u01 } from './operators';
import { exposureTo, hardSeasonAt } from './seasons';
import { BASE_TRAITS, applyTraits } from './traits';

export { BASE_CELL_ID, ROOT_SPECIES_ID } from './lifeWorld';

export interface Lineage {
  id: number;
  parentId: number;
  /** Always its world's one base cell. */
  rootId: number;
  speciesId: number;
  speciesParentId: number;
  /** Genome of this lineage's anchor. Never mutated in place. */
  genome: Float64Array;
  /** Genome of the branch ancestor its divergence is measured from. */
  ancestor: Float64Array;
  /** Looks of its anchor, and of the branch ancestor (`traits.ts`). Never mutated in place. */
  traits: Float64Array;
  ancestorTraits: Float64Array;
  /** Share of the nursery's capacity, in (0, 1]. */
  share: number;
  /** Cell generations since the base cell. */
  generation: number;
  bornEpoch: number;
  /** Accumulated genome distance from the branch ancestor. */
  divergence: number;
  /** Consecutive epochs holding a viable population. */
  viableEpochs: number;
  /** Epochs since the settling epoch that its species has lived well in this line. */
  provenEpochs: number;
  /** True once its species is stable here and this lineage carries it on. */
  stable: boolean;
  /** Branchings between this lineage and the base cell. */
  depth: number;
}

export interface Checkpoint {
  epoch: number;
  lineages: Lineage[];
  /** Running totals, for the tests. */
  speciations: number;
  extinctions: number;
  /** Species that have died out here. */
  lostSpecies: number;
  /** Set while nothing lives here: the epoch from which players had killed everything. */
  emptySince?: number;
}

function baseLineage(env: NurseryEnv, epoch: number): Lineage {
  const { baseCellId, rootSpeciesId } = env.world ?? EARTH_LIFE;
  const genome = baseGenome();
  const traits = Float64Array.from(BASE_TRAITS);
  return {
    id: hash32(baseCellId, env.seed, epoch, 0xba5e),
    parentId: baseCellId,
    rootId: baseCellId,
    speciesId: rootSpeciesId,
    speciesParentId: rootSpeciesId,
    genome,
    ancestor: genome,
    traits,
    ancestorTraits: traits,
    share: 0.4,
    generation: 0,
    bornEpoch: epoch,
    divergence: 0,
    viableEpochs: 0,
    provenEpochs: 0,
    stable: false,
    depth: 0,
  };
}

/** The walker or plant that came ashore, as the first lineage of its place. */
function landedLineage(env: NurseryEnv, f: Founder, epoch: number): Lineage {
  const genome = Float64Array.from(f.genome);
  const traits = Float64Array.from(f.traits);
  return {
    id: hash32(f.lineageId, env.seed, epoch, 0x1a2d),
    parentId: f.lineageId,
    rootId: (env.world ?? EARTH_LIFE).baseCellId,
    speciesId: f.speciesId,
    speciesParentId: f.speciesId,
    genome,
    ancestor: genome,
    traits,
    ancestorTraits: traits,
    share: LANDING_SHARE,
    generation: f.generation,
    bornEpoch: epoch,
    divergence: 0,
    viableEpochs: 0,
    provenEpochs: 0,
    stable: false,
    depth: f.depth + 1,
  };
}

function firstLineage(env: NurseryEnv, epoch: number): Lineage {
  return env.founder ? landedLineage(env, env.founder, epoch) : baseLineage(env, epoch);
}

/** The start of a nursery: base cells at epoch 0, or on a shore the walker at its landing. */
export function genesisCheckpoint(env: NurseryEnv): Checkpoint {
  const epoch = env.founder ? env.founder.epoch : 0;
  return { epoch, lineages: [firstLineage(env, epoch)], speciations: 0, extinctions: 0, lostSpecies: 0 };
}

const row = new Float64Array(DERIVED * MAX_LINEAGES);

/** What light, chemicals and other cells offer once those living here have had their share. */
function foodFields(env: NurseryEnv, dP: number, dC: number, dH: number, occupancy: number) {
  return {
    fP: (env.latLight * MEAN_DAYLIGHT * 3) / (1 + COMPETE * dP),
    fC: CHEM_GAIN / (1 + COMPETE * dC),
    fH: (HET_GAIN * remainsAt(env, occupancy)) / (1 + COMPETE * dH),
  };
}

/** Births and deaths per tick of the body derived at `d[o…]`, and whether it can live here at all. */
function vitalRates(d: Float64Array, o: number, fP: number, fC: number, fH: number, dH: number) {
  const phi = d[o + D_LIGHT] * fP * MEAN_DAYLIGHT + d[o + D_CHEM] * d[o + D_CHEMFLUX] * fC + d[o + D_HET] * fH;
  const steady = (KAPPA * d[o + D_INTAKE] * phi) / d[o + D_GAMMA];
  const viable = d[o + D_VIABLE] > 0 && steady >= d[o + D_EMIN];
  const surplus = steady / d[o + D_EFIS] - 1;
  const repro = viable && surplus > 0 ? (surplus > 1 ? 1 : surplus) * REPRO_RATE : 0;
  const death = HAZARD * (1 + PREDATION * dH) * d[o + D_RISK] + 1 / d[o + D_LIFESPAN] + (viable ? 0 : 0.2);
  return { viable, repro, death };
}

/**
 * Could this genome settle `env` alone, holding `share` of it? True when
 * its body can live there, it can feed there, and births outrun deaths.
 */
export function canSettle(genome: Float64Array, env: NurseryEnv, share: number): boolean {
  const d = new Float64Array(DERIVED);
  derive(genome, 0, env, d, 0);
  const dH = share * d[D_HET];
  const { fP, fC, fH } = foodFields(env, share * d[D_LIGHT], share * d[D_CHEM], dH, share);
  const { viable, repro, death } = vitalRates(d, 0, fP, fC, fH, dH);
  return viable && repro > death;
}

/** How far two lineages are apart: by body in the sea, by body and looks on land, where looks matter. */
function lineageDistance(a: Lineage, genome: Float64Array, traits: Float64Array, env: NurseryEnv): number {
  const body = genomeDistance(a.genome, 0, genome, 0);
  if (!env.land) return body;
  const looks = genomeDistance(a.traits, 0, traits, 0);
  return Math.sqrt((body * body + looks * looks) / 2);
}

/** A species proven for long enough becomes stable, carried on by its largest lineage. */
function settleSpecies(alive: Lineage[]): void {
  for (const l of alive) {
    if (l.stable || l.provenEpochs < STABLE_EPOCHS) continue;
    let held = 0;
    let carrier = true;
    for (const m of alive) {
      if (m.speciesId !== l.speciesId) continue;
      held += m.share;
      if (m.stable || m.share > l.share || (m.share === l.share && m.id < l.id)) carrier = false;
    }
    if (carrier && held >= STABLE_MIN_SHARE) l.stable = true;
  }
}

/**
 * One epoch of selection, extinction, branching and speciation. Pure.
 * `kept` is what players left alive in it: thousandths of a lineage by its id,
 * all of it when it isn't named.
 */
export function stepCheckpoint(cp: Checkpoint, env: NurseryEnv, kept?: ReadonlyMap<number, number>): Checkpoint {
  const epoch = cp.epoch;
  if (cp.emptySince !== undefined) {
    if (epoch + 1 < cp.emptySince + RESETTLE_EPOCHS) return { ...cp, epoch: epoch + 1 };
    const { emptySince: _over, ...rest } = cp;
    return { ...rest, epoch: epoch + 1, lineages: [firstLineage(env, epoch + 1)] };
  }
  const src = cp.lineages;
  const n = src.length;
  let dP = 0, dC = 0, dH = 0, occupancy = 0;
  for (let i = 0; i < n; i++) {
    derive(src[i].genome, 0, env, row, i * DERIVED);
    applyTraits(src[i].traits, 0, env, row, i * DERIVED);
    const s = src[i].share;
    dP += s * row[i * DERIVED + D_LIGHT];
    dC += s * row[i * DERIVED + D_CHEM];
    dH += s * row[i * DERIVED + D_HET];
    occupancy += s;
  }
  const { fP, fC, fH } = foodFields(env, dP, dC, dH, occupancy);

  const land = env.land === true;
  const settling = epoch >= (env.world ?? EARTH_LIFE).settlingEpoch;
  const pace = !settling ? 1 : land ? LAND_PACE : SEA_PACE;
  // Chance adds up by its square, so this slows wandering by `pace`.
  const luck = (land ? LAND_SHARE_DRIFT : SHARE_DRIFT) * Math.sqrt(pace);
  const season = hardSeasonAt(env, epoch);

  // Selection: energy taken in against energy spent decides who holds more.
  const next: Lineage[] = [];
  let total = 0;
  for (let i = 0; i < n; i++) {
    const o = i * DERIVED;
    const l = src[i];
    const { viable, repro, death } = vitalRates(row, o, fP, fC, fH, dH);
    let net = (repro - death) * EPOCH_TICKS * SELECT;
    net = net < -0.6 ? -0.6 : net > 1 ? 1 : net;
    // A body that cannot live here is gone as fast as ever.
    if (viable) net *= pace;
    // Luck: with so few cells, a lineage's share also wanders by chance.
    let share = l.share * (1 + net) * (1 + luck * noise(hash32(env.seed, l.id, epoch, 0xd7)) / 3.47);
    if (season) {
      let held = 0;
      for (const m of src) if (m.speciesId === l.speciesId) held += m.share;
      share *= 1 - season.severity * exposureTo(season.kind, env, l.genome, l.traits, row, o, held);
    }
    total += share;
    next.push({
      ...l,
      share,
      generation: l.generation + Math.round(repro * (1 - 0.5 * (occupancy > 1 ? 1 : occupancy)) * EPOCH_TICKS),
      viableEpochs: viable && share >= VIABLE_SHARE ? l.viableEpochs + 1 : 0,
      provenEpochs: settling && viable && repro > death ? l.provenEpochs + 1 : l.provenEpochs,
    });
  }
  // The dead stay dead: a lineage goes on from those that were left of it, a stable one too.
  const hunted = kept !== undefined && kept.size > 0;
  if (hunted) {
    total = 0;
    for (const l of next) total += l.share *= (kept.get(l.id) ?? 1000) / 1000;
  }
  for (const l of next) {
    if (l.share === 0 || !l.stable || l.share >= STABLE_REFUGE) continue;
    total += STABLE_REFUGE - l.share;
    l.share = STABLE_REFUGE;
  }
  // Carrying capacity: shares never sum past the whole nursery.
  if (total > 1) for (const l of next) l.share /= total;

  // Extinction.
  let extinctions = cp.extinctions;
  let alive = next.filter((l) => (l.stable && l.share > 0) || l.share >= (land ? LAND_MIN_SHARE : MIN_SHARE));
  extinctions += next.length - alive.length;

  // Branching: the UQRC operator on a living lineage's genome.
  const curvature = curvatureAt(env.seed, epoch);
  const pBranch = (land ? LAND_BRANCH_BASE : BRANCH_BASE) + BRANCH_SPIKE * excursion(curvature);
  const born: Lineage[] = [];
  for (let i = 0; i < alive.length; i++) {
    const p = alive[i];
    if (p.share < BRANCH_MIN_SHARE) continue;
    if (u01(hash32(env.seed, p.id, epoch, 0xb4)) >= pBranch * pace) continue;
    const share = p.share * BRANCH_FRACTION;
    const genome = new Float64Array(p.genome.length);
    const calm = sigmaFor(curvature, p.genome[14]);
    const sigma = land ? Math.min(SIGMA_MAX, calm * LAND_SIGMA) : calm;
    mutateGenome(p.genome, 0, genome, 0, sigma, hash32(env.seed, p.id, epoch, 0x9e));
    const traits = new Float64Array(p.traits.length);
    mutateGenome(p.traits, 0, traits, 0, sigma, hash32(env.seed, p.id, epoch, 0x7a));
    p.share -= share;
    born.push({
      id: hash32(p.id, epoch, genomeHash(genome), 0x11),
      parentId: p.id,
      rootId: p.rootId,
      speciesId: p.speciesId,
      speciesParentId: p.speciesParentId,
      genome,
      ancestor: p.ancestor,
      traits,
      ancestorTraits: p.ancestorTraits,
      share,
      generation: p.generation,
      bornEpoch: epoch + 1,
      divergence: p.divergence + lineageDistance(p, genome, traits, env),
      viableEpochs: 0,
      provenEpochs: p.provenEpochs,
      stable: false,
      depth: p.depth + 1,
    });
  }

  if (born.length) {
    alive = alive.concat(born);
    if (alive.length > MAX_LINEAGES) {
      // Full: the stable and then the largest stay, MAX_LINEAGES in all (ties by id).
      alive.sort((a, b) => Number(b.stable) - Number(a.stable) || b.share - a.share || a.id - b.id);
      extinctions += alive.length - MAX_LINEAGES;
      alive.length = MAX_LINEAGES;
    }
  }

  // Speciation: far enough from the branch ancestor, and sustained.
  let speciations = cp.speciations;
  const far = land ? LAND_SPECIES_DIVERGENCE : SPECIES_DIVERGENCE;
  const held = (land ? LAND_SPECIES_MIN_EPOCHS : SPECIES_MIN_EPOCHS) / pace;
  for (const l of alive) {
    if (l.stable || l.divergence < far || l.viableEpochs < held) continue;
    if (lineageDistance(l, l.ancestor, l.ancestorTraits, env) < far * 0.5) continue;
    l.speciesParentId = l.speciesId;
    l.speciesId = hash32(genomeHash(l.genome), epoch + 1, 0x5bec);
    l.ancestor = l.genome;
    l.ancestorTraits = l.traits;
    l.divergence = 0;
    l.provenEpochs = 0;
    speciations++;
  }
  if (settling) settleSpecies(alive);

  // Species that were here before and are not any more.
  let lostSpecies = cp.lostSpecies;
  for (let i = 0; i < n; i++) {
    const s = src[i].speciesId;
    if (src.findIndex((l) => l.speciesId === s) !== i) continue;
    if (!alive.some((l) => l.speciesId === s)) lostSpecies++;
  }

  // An empty nursery is seeded by the base cell again (an empty shore by the
  // same walker from the sea), never by a landmark.
  // Where players killed everything it stays empty for a while first.
  if (alive.length === 0 && hunted) return { epoch: epoch + 1, lineages: [], speciations, extinctions, lostSpecies, emptySince: epoch + 1 };
  if (alive.length === 0) alive = [firstLineage(env, epoch + 1)];
  return { epoch: epoch + 1, lineages: alive, speciations, extinctions, lostSpecies };
}

/** Cells each lineage founds this epoch: largest remainders of `count` by share. */
export function founderQuotas(cp: Checkpoint, count: number): number[] {
  const n = cp.lineages.length;
  let total = 0;
  for (const l of cp.lineages) total += l.share;
  const quotas = new Array<number>(n).fill(0);
  const rest: Array<{ i: number; r: number }> = [];
  let given = 0;
  for (let i = 0; i < n; i++) {
    const exact = total > 0 ? (cp.lineages[i].share / total) * count : 0;
    quotas[i] = Math.floor(exact);
    given += quotas[i];
    rest.push({ i, r: exact - quotas[i] });
  }
  rest.sort((a, b) => b.r - a.r || cp.lineages[a.i].id - cp.lineages[b.i].id);
  for (let k = 0; given < count && k < rest.length; k++, given++) quotas[rest[k].i]++;
  return quotas;
}
