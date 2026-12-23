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
 * Every lineage descends from the one base cell (`rootId`); landmarks are
 * never parents. A branch becomes a new species only after its genome has
 * moved far enough from its branch ancestor and it has held a viable
 * population for several epochs.
 */
import {
  BRANCH_BASE, BRANCH_FRACTION, BRANCH_MIN_SHARE, BRANCH_SPIKE, CHEM_GAIN, COMPETE, EPOCH_TICKS, HAZARD,
  HET_GAIN, KAPPA, LANDING_SHARE, MAX_LINEAGES, MIN_SHARE, PREDATION, REPRO_RATE, SELECT, SHARE_DRIFT, SPECIES_DIVERGENCE, SPECIES_MIN_EPOCHS,
  VIABLE_SHARE,
} from './constants';
import { MEAN_DAYLIGHT, type Founder, type NurseryEnv } from './environment';
import {
  D_CHEM, D_CHEMFLUX, D_EFIS, D_EMIN, D_GAMMA, D_HET, D_INTAKE, D_LIFESPAN, D_LIGHT, D_RISK, D_VIABLE,
  DERIVED, baseGenome, derive,
} from './model';
import { curvatureAt, excursion, genomeDistance, genomeHash, hash32, mutateGenome, noise, sigmaFor, u01 } from './operators';

/** The one ancestor of all life. */
export const BASE_CELL_ID = 0xba5ece11;
export const ROOT_SPECIES_ID = 0x0ce11000;

export interface Lineage {
  id: number;
  parentId: number;
  /** Always BASE_CELL_ID. */
  rootId: number;
  speciesId: number;
  speciesParentId: number;
  /** Genome of this lineage's anchor. Never mutated in place. */
  genome: Float64Array;
  /** Genome of the branch ancestor its divergence is measured from. */
  ancestor: Float64Array;
  /** Share of the nursery's capacity, in (0, 1]. */
  share: number;
  /** Cell generations since the base cell. */
  generation: number;
  bornEpoch: number;
  /** Accumulated genome distance from the branch ancestor. */
  divergence: number;
  /** Consecutive epochs holding a viable population. */
  viableEpochs: number;
  /** Branchings between this lineage and the base cell. */
  depth: number;
}

export interface Checkpoint {
  epoch: number;
  lineages: Lineage[];
  /** Running totals, for the readout and the tests. */
  speciations: number;
  extinctions: number;
}

function baseLineage(env: NurseryEnv, epoch: number): Lineage {
  const genome = baseGenome();
  return {
    id: hash32(BASE_CELL_ID, env.seed, epoch, 0xba5e),
    parentId: BASE_CELL_ID,
    rootId: BASE_CELL_ID,
    speciesId: ROOT_SPECIES_ID,
    speciesParentId: ROOT_SPECIES_ID,
    genome,
    ancestor: genome,
    share: 0.4,
    generation: 0,
    bornEpoch: epoch,
    divergence: 0,
    viableEpochs: 0,
    depth: 0,
  };
}

/** The walker that came ashore, as the first lineage of a shore. */
function landedLineage(env: NurseryEnv, f: Founder, epoch: number): Lineage {
  const genome = Float64Array.from(f.genome);
  return {
    id: hash32(f.lineageId, env.seed, epoch, 0x1a2d),
    parentId: f.lineageId,
    rootId: BASE_CELL_ID,
    speciesId: f.speciesId,
    speciesParentId: f.speciesId,
    genome,
    ancestor: genome,
    share: LANDING_SHARE,
    generation: f.generation,
    bornEpoch: epoch,
    divergence: 0,
    viableEpochs: 0,
    depth: f.depth + 1,
  };
}

function firstLineage(env: NurseryEnv, epoch: number): Lineage {
  return env.founder ? landedLineage(env, env.founder, epoch) : baseLineage(env, epoch);
}

/** The start of a nursery: base cells at epoch 0, or on a shore the walker at its landing. */
export function genesisCheckpoint(env: NurseryEnv): Checkpoint {
  const epoch = env.founder ? env.founder.epoch : 0;
  return { epoch, lineages: [firstLineage(env, epoch)], speciations: 0, extinctions: 0 };
}

const row = new Float64Array(DERIVED * MAX_LINEAGES);

/** What light, chemicals and other cells offer once those living here have had their share. */
function foodFields(env: NurseryEnv, dP: number, dC: number, dH: number, occupancy: number) {
  return {
    fP: (env.latLight * MEAN_DAYLIGHT * 3) / (1 + COMPETE * dP),
    fC: CHEM_GAIN / (1 + COMPETE * dC),
    fH: (HET_GAIN * occupancy) / (1 + COMPETE * dH),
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

/** One epoch of selection, extinction, branching and speciation. Pure. */
export function stepCheckpoint(cp: Checkpoint, env: NurseryEnv): Checkpoint {
  const epoch = cp.epoch;
  const src = cp.lineages;
  const n = src.length;
  let dP = 0, dC = 0, dH = 0, occupancy = 0;
  for (let i = 0; i < n; i++) {
    derive(src[i].genome, 0, env, row, i * DERIVED);
    const s = src[i].share;
    dP += s * row[i * DERIVED + D_LIGHT];
    dC += s * row[i * DERIVED + D_CHEM];
    dH += s * row[i * DERIVED + D_HET];
    occupancy += s;
  }
  const { fP, fC, fH } = foodFields(env, dP, dC, dH, occupancy);

  // Selection: energy taken in against energy spent decides who holds more.
  const next: Lineage[] = [];
  let total = 0;
  for (let i = 0; i < n; i++) {
    const o = i * DERIVED;
    const l = src[i];
    const { viable, repro, death } = vitalRates(row, o, fP, fC, fH, dH);
    let net = (repro - death) * EPOCH_TICKS * SELECT;
    net = net < -0.6 ? -0.6 : net > 1 ? 1 : net;
    // Luck: with so few cells, a lineage's share also wanders by chance.
    const share = l.share * (1 + net) * (1 + SHARE_DRIFT * noise(hash32(env.seed, l.id, epoch, 0xd7)) / 3.47);
    total += share;
    next.push({
      ...l,
      share,
      generation: l.generation + Math.round(repro * (1 - 0.5 * (occupancy > 1 ? 1 : occupancy)) * EPOCH_TICKS),
      viableEpochs: viable && share >= VIABLE_SHARE ? l.viableEpochs + 1 : 0,
    });
  }
  // Carrying capacity: shares never sum past the whole nursery.
  if (total > 1) for (const l of next) l.share /= total;

  // Extinction.
  let extinctions = cp.extinctions;
  let alive = next.filter((l) => l.share >= MIN_SHARE);
  extinctions += next.length - alive.length;

  // Branching: the UQRC operator on a living lineage's genome.
  const curvature = curvatureAt(env.seed, epoch);
  const pBranch = BRANCH_BASE + BRANCH_SPIKE * excursion(curvature);
  const born: Lineage[] = [];
  for (let i = 0; i < alive.length; i++) {
    const p = alive[i];
    if (p.share < BRANCH_MIN_SHARE) continue;
    if (u01(hash32(env.seed, p.id, epoch, 0xb4)) >= pBranch) continue;
    const share = p.share * BRANCH_FRACTION;
    const genome = new Float64Array(p.genome.length);
    const sigma = sigmaFor(curvature, p.genome[14]);
    mutateGenome(p.genome, 0, genome, 0, sigma, hash32(env.seed, p.id, epoch, 0x9e));
    p.share -= share;
    born.push({
      id: hash32(p.id, epoch, genomeHash(genome), 0x11),
      parentId: p.id,
      rootId: p.rootId,
      speciesId: p.speciesId,
      speciesParentId: p.speciesParentId,
      genome,
      ancestor: p.ancestor,
      share,
      generation: p.generation,
      bornEpoch: epoch + 1,
      divergence: p.divergence + genomeDistance(genome, 0, p.genome, 0),
      viableEpochs: 0,
      depth: p.depth + 1,
    });
  }

  if (born.length) {
    alive = alive.concat(born);
    if (alive.length > MAX_LINEAGES) {
      // Full: only the MAX_LINEAGES largest stay (ties by id).
      alive.sort((a, b) => b.share - a.share || a.id - b.id);
      extinctions += alive.length - MAX_LINEAGES;
      alive.length = MAX_LINEAGES;
    }
  }

  // Speciation: far enough from the branch ancestor, and sustained.
  let speciations = cp.speciations;
  for (const l of alive) {
    if (l.divergence < SPECIES_DIVERGENCE || l.viableEpochs < SPECIES_MIN_EPOCHS) continue;
    if (genomeDistance(l.genome, 0, l.ancestor, 0) < SPECIES_DIVERGENCE * 0.5) continue;
    l.speciesParentId = l.speciesId;
    l.speciesId = hash32(genomeHash(l.genome), epoch + 1, 0x5bec);
    l.ancestor = l.genome;
    l.divergence = 0;
    speciations++;
  }

  // An empty nursery is seeded by the base cell again (an empty shore by the
  // same walker from the sea), never by a landmark.
  if (alive.length === 0) alive = [firstLineage(env, epoch + 1)];
  return { epoch: epoch + 1, lineages: alive, speciations, extinctions };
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

/** Stable short name of a species, from its id alone. */
export function speciesName(speciesId: number): string {
  if (speciesId === ROOT_SPECIES_ID) return 'Primordial cell';
  return `Species ${(speciesId >>> 0).toString(16).padStart(8, '0').slice(0, 6)}`;
}

export function lineageName(id: number): string {
  return (id >>> 0).toString(16).padStart(8, '0').slice(0, 6);
}
