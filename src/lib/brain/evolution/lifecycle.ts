/**
 * The visible colony of one nursery, tick by tick, and the evaluator that
 * brings it to the present within a budget.
 *
 * A colony is founded at each epoch boundary from that epoch's lineage
 * checkpoint and then stepped one tick at a time. Its state at (epoch,
 * tick) is a pure function of the checkpoint and the environment, so it
 * does not matter how a device splits the work across frames, how long it
 * slept, or whether it was on a call: it arrives at the same cells.
 *
 * Storage is struct-of-arrays in two fixed buffers; a tick allocates
 * nothing and costs O(cells) (crowding uses a small grid, never pairs).
 */
import {
  CHEM_COUNT, CHEM_GAIN, COMPETE, DORMANT_METABOLISM, DORMANT_PRESSURE, DRIFT_M, ENERGY_CAP, EPOCH_SECONDS,
  EPOCH_TICKS, FISSION_SEPARATION_M, FOUNDER_CELLS, GENOME_LENGTH, GRID, HAZARD, HET_GAIN, KAPPA, LAND_MOVE_M,
  SPORE_M, SPROUT_TICKS, LOCAL_CAP, MAX_BIRTHS_PER_TICK, MAX_CELLS, MIN_AGE_TICKS, MOVE_M, NURSERY_RADIUS_M, PREDATION,
  TICK_SECONDS, WAKE_TICKS,
} from './constants';
import { lightAt, remainsAt, type NurseryEnv } from './environment';
import { EARTH_LIFE, type LifeWorld } from './lifeWorld';
import { founderQuotas, genesisCheckpoint, stepCheckpoint, type Checkpoint } from './lineage';
import {
  D_CHEM, D_CHEMFLUX, D_EFIS, D_EMIN, D_GAMMA, D_HET, D_INTAKE, D_LIFESPAN, D_LIGHT, D_MOTILITY,
  D_MUTABILITY, D_RISK, D_VIABLE, DERIVED, compositionTarget, derive,
} from './model';
import { curvatureAt, hash32, mutateGenome, sigmaFor, u01 } from './operators';
import { TRAITS, applyTraits } from './traits';

export interface CellBuffers {
  genome: Float64Array;
  /** Looks (`traits.ts`), TRAITS per cell. */
  traits: Float64Array;
  derived: Float64Array;
  comp: Float64Array;
  energy: Float64Array;
  phase: Float64Array;
  x: Float64Array;
  z: Float64Array;
  /** Displacement made in the last tick (m), for smooth drawing. */
  vx: Float64Array;
  vz: Float64Array;
  age: Int32Array;
  generation: Int32Array;
  lineage: Uint32Array;
  species: Uint32Array;
  id: Uint32Array;
  /** Ticks of dormancy left; 0 = active. */
  dormant: Uint8Array;
}

function buffers(): CellBuffers {
  return {
    genome: new Float64Array(MAX_CELLS * GENOME_LENGTH),
    traits: new Float64Array(MAX_CELLS * TRAITS),
    derived: new Float64Array(MAX_CELLS * DERIVED),
    comp: new Float64Array(MAX_CELLS * CHEM_COUNT),
    energy: new Float64Array(MAX_CELLS),
    phase: new Float64Array(MAX_CELLS),
    x: new Float64Array(MAX_CELLS),
    z: new Float64Array(MAX_CELLS),
    vx: new Float64Array(MAX_CELLS),
    vz: new Float64Array(MAX_CELLS),
    age: new Int32Array(MAX_CELLS),
    generation: new Int32Array(MAX_CELLS),
    lineage: new Uint32Array(MAX_CELLS),
    species: new Uint32Array(MAX_CELLS),
    id: new Uint32Array(MAX_CELLS),
    dormant: new Uint8Array(MAX_CELLS),
  };
}

export interface Colony {
  epoch: number;
  tick: number;
  count: number;
  /** Births and deaths since the colony was founded this epoch. */
  births: number;
  deaths: number;
  cells: CellBuffers;
  scratch: CellBuffers;
  grid: Uint8Array;
}

export function createColony(): Colony {
  return { epoch: -1, tick: 0, count: 0, births: 0, deaths: 0, cells: buffers(), scratch: buffers(), grid: new Uint8Array(GRID * GRID) };
}

/** Optional observer. It is told what happened and can change nothing. */
export type LifeTrace = (event:
  | { type: 'fission'; parentId: number; parentEnergy: number; parentAge: number; daughters: [number, number]; energies: [number, number] }
  | { type: 'death'; id: number; reason: 'starved' | 'inviable' | 'old' | 'hazard' }) => void;

const DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [0.7071067811865476, 0.7071067811865476], [0, 1], [-0.7071067811865476, 0.7071067811865476],
  [-1, 0], [-0.7071067811865476, -0.7071067811865476], [0, -1], [0.7071067811865476, -0.7071067811865476],
];

function gridIndex(x: number, z: number): number {
  const span = 2 * NURSERY_RADIUS_M;
  let gx = Math.floor(((x + NURSERY_RADIUS_M) / span) * GRID);
  let gz = Math.floor(((z + NURSERY_RADIUS_M) / span) * GRID);
  gx = gx < 0 ? 0 : gx >= GRID ? GRID - 1 : gx;
  gz = gz < 0 ? 0 : gz >= GRID ? GRID - 1 : gz;
  return gz * GRID + gx;
}

/** Keep a point inside the nursery disc. */
function confine(c: CellBuffers, j: number): void {
  const d2 = c.x[j] * c.x[j] + c.z[j] * c.z[j];
  const R = NURSERY_RADIUS_M * 0.95;
  if (d2 > R * R) {
    const k = R / Math.sqrt(d2);
    c.x[j] *= k;
    c.z[j] *= k;
  }
}

/** Found this epoch's colony from its checkpoint: lineage anchors only. */
export function foundColony(colony: Colony, cp: Checkpoint, env: NurseryEnv): void {
  const c = colony.cells;
  const quotas = founderQuotas(cp, FOUNDER_CELLS);
  let j = 0;
  for (let li = 0; li < cp.lineages.length; li++) {
    const l = cp.lineages[li];
    for (let q = 0; q < quotas[li] && j < MAX_CELLS; q++, j++) {
      const id = hash32(l.id, cp.epoch, q, 0xf0) || 1;
      c.genome.set(l.genome, j * GENOME_LENGTH);
      c.traits.set(l.traits, j * TRAITS);
      derive(c.genome, j * GENOME_LENGTH, env, c.derived, j * DERIVED);
      applyTraits(c.traits, j * TRAITS, env, c.derived, j * DERIVED);
      compositionTarget(c.genome, j * GENOME_LENGTH, env, c.comp, j * CHEM_COUNT);
      c.energy[j] = c.derived[j * DERIVED + D_EFIS] * (0.45 + 0.4 * u01(hash32(id, 1)));
      c.phase[j] = u01(hash32(id, 2));
      // A rooted lineage stands where it stood last epoch.
      const place = env.rooted ? hash32(l.id, q, 0xf1) : id;
      c.x[j] = (2 * u01(hash32(place, 3)) - 1) * NURSERY_RADIUS_M * 0.65;
      c.z[j] = (2 * u01(hash32(place, 4)) - 1) * NURSERY_RADIUS_M * 0.65;
      c.vx[j] = 0;
      c.vz[j] = 0;
      c.age[j] = Math.floor(u01(hash32(id, 5)) * MIN_AGE_TICKS * 2) + (env.rooted ? SPROUT_TICKS : 0);
      c.generation[j] = l.generation;
      c.lineage[j] = l.id;
      c.species[j] = l.speciesId;
      c.id[j] = id;
      c.dormant[j] = 0;
    }
  }
  colony.epoch = cp.epoch;
  colony.tick = 0;
  colony.count = j;
  colony.births = 0;
  colony.deaths = 0;
}

function copyCell(a: CellBuffers, i: number, b: CellBuffers, j: number): void {
  for (let k = 0; k < GENOME_LENGTH; k++) b.genome[j * GENOME_LENGTH + k] = a.genome[i * GENOME_LENGTH + k];
  for (let k = 0; k < TRAITS; k++) b.traits[j * TRAITS + k] = a.traits[i * TRAITS + k];
  for (let k = 0; k < DERIVED; k++) b.derived[j * DERIVED + k] = a.derived[i * DERIVED + k];
  for (let k = 0; k < CHEM_COUNT; k++) b.comp[j * CHEM_COUNT + k] = a.comp[i * CHEM_COUNT + k];
  b.phase[j] = a.phase[i];
  b.x[j] = a.x[i];
  b.z[j] = a.z[i];
  b.generation[j] = a.generation[i];
  b.lineage[j] = a.lineage[i];
  b.species[j] = a.species[i];
  b.id[j] = a.id[i];
}

/**
 * One tick: feed, age, die, go dormant under pressure, divide.
 *   Ė = κ·Φ_ambient − γ·E   (implicit Euler, so it cannot overshoot)
 * Fission replaces the parent by two daughters with E/2 each and a
 * bounded mutation. Returns the number of cells processed.
 */
export function stepTick(colony: Colony, env: NurseryEnv, trace?: LifeTrace): number {
  const A = colony.cells;
  const B = colony.scratch;
  const n = colony.count;
  const { epoch, tick, grid } = colony;

  let dP = 0, dC = 0, dH = 0;
  grid.fill(0);
  for (let i = 0; i < n; i++) {
    const o = i * DERIVED;
    dP += A.derived[o + D_LIGHT];
    dC += A.derived[o + D_CHEM];
    dH += A.derived[o + D_HET];
    const gi = gridIndex(A.x[i], A.z[i]);
    if (grid[gi] < 255) grid[gi]++;
  }
  const pressure = n / MAX_CELLS;
  const fP = lightAt(env, epoch, tick) / (1 + (COMPETE * dP) / MAX_CELLS);
  const fC = CHEM_GAIN / (1 + (COMPETE * dC) / MAX_CELLS);
  const rooted = env.rooted === true;
  const fH = (HET_GAIN * remainsAt(env, pressure)) / (1 + (COMPETE * dH) / MAX_CELLS);
  const curvature = curvatureAt(env.seed, epoch, tick);
  const risk = HAZARD * (1 + (PREDATION * dH) / MAX_CELLS);

  let out = 0;
  let births = 0;
  for (let i = 0; i < n; i++) {
    const o = i * DERIVED;
    const id = A.id[i];
    const crowd = grid[gridIndex(A.x[i], A.z[i])] / LOCAL_CAP;
    // Biological pressure: a crowded colony rests instead of queueing births.
    const pressed = pressure >= DORMANT_PRESSURE || crowd >= 1;
    const dormant = pressed ? WAKE_TICKS + (id & 3) : A.dormant[i] > 0 ? A.dormant[i] - 1 : 0;
    const pace = dormant > 0 ? DORMANT_METABOLISM : 1;
    const phi = A.derived[o + D_LIGHT] * fP + A.derived[o + D_CHEM] * A.derived[o + D_CHEMFLUX] * fC + A.derived[o + D_HET] * fH;
    const eFis = A.derived[o + D_EFIS];
    let E = (A.energy[i] + KAPPA * A.derived[o + D_INTAKE] * phi * pace) / (1 + A.derived[o + D_GAMMA] * pace);
    if (E > eFis * ENERGY_CAP) E = eFis * ENERGY_CAP;
    const age = A.age[i] + 1;

    const viable = A.derived[o + D_VIABLE] > 0;
    const starved = E < A.derived[o + D_EMIN];
    const old = age > A.derived[o + D_LIFESPAN];
    const hazard = u01(hash32(id, epoch, tick, 0xdead)) < risk * (1 + crowd) * A.derived[o + D_RISK];
    if (starved || !viable || old || hazard) {
      colony.deaths++;
      if (trace) trace({ type: 'death', id, reason: !viable ? 'inviable' : starved ? 'starved' : old ? 'old' : 'hazard' });
      continue;
    }

    const room = out + (n - 1 - i) + 2 <= MAX_CELLS;
    if (dormant === 0 && E >= eFis && age >= MIN_AGE_TICKS && births < MAX_BIRTHS_PER_TICK && room) {
      const dir = DIRS[hash32(id, epoch, tick, 0xd1) & 7];
      const sigma = sigmaFor(curvature, A.derived[o + D_MUTABILITY]);
      const half = E / 2;
      const ids: [number, number] = [0, 0];
      for (let d = 0; d < 2; d++) {
        const j = out++;
        const did = hash32(id, epoch, tick, d + 1) || 1;
        ids[d] = did;
        // Rooted: the first of the two is the parent itself, unchanged and still ageing.
        const same = rooted && d === 0;
        if (same) {
          for (let k = 0; k < GENOME_LENGTH; k++) B.genome[j * GENOME_LENGTH + k] = A.genome[i * GENOME_LENGTH + k];
          for (let k = 0; k < TRAITS; k++) B.traits[j * TRAITS + k] = A.traits[i * TRAITS + k];
        } else {
          mutateGenome(A.genome, i * GENOME_LENGTH, B.genome, j * GENOME_LENGTH, sigma, hash32(did, env.seed, 0x6d));
          mutateGenome(A.traits, i * TRAITS, B.traits, j * TRAITS, sigma, hash32(did, env.seed, 0x7a));
        }
        derive(B.genome, j * GENOME_LENGTH, env, B.derived, j * DERIVED);
        applyTraits(B.traits, j * TRAITS, env, B.derived, j * DERIVED);
        for (let k = 0; k < CHEM_COUNT; k++) B.comp[j * CHEM_COUNT + k] = A.comp[i * CHEM_COUNT + k];
        // Rooted: one stays, the other takes hold a little way off.
        const s = rooted ? d * (SPORE_M / FISSION_SEPARATION_M) : d === 0 ? 1 : -1;
        const dx = s * dir[0] * FISSION_SEPARATION_M;
        const dz = s * dir[1] * FISSION_SEPARATION_M;
        B.vx[j] = rooted ? 0 : dx;
        B.vz[j] = rooted ? 0 : dz;
        B.x[j] = A.x[i] + dx;
        B.z[j] = A.z[i] + dz;
        confine(B, j);
        B.energy[j] = half;
        B.phase[j] = A.phase[i] + 0.5 * d - Math.floor(A.phase[i] + 0.5 * d);
        B.age[j] = same ? age : 0;
        B.generation[j] = A.generation[i] + 1;
        B.lineage[j] = A.lineage[i];
        B.species[j] = A.species[i];
        B.id[j] = did;
        B.dormant[j] = 0;
      }
      births++;
      colony.births++;
      if (trace) trace({ type: 'fission', parentId: id, parentEnergy: E, parentAge: age, daughters: ids, energies: [half, half] });
      continue;
    }

    const j = out++;
    copyCell(A, i, B, j);
    B.energy[j] = E;
    B.age[j] = age;
    B.dormant[j] = dormant;
    // Composition relaxes toward what the membrane lets in.
    const g = j * GENOME_LENGTH;
    let total = 0;
    for (let k = 0; k < CHEM_COUNT; k++) {
      const want = env.chem[k] * 0.5 * (B.genome[g + k] + B.genome[g + GENOME_LENGTH - 1 - k]) + 1e-6;
      total += want;
      B.comp[j * CHEM_COUNT + k] = want;
    }
    for (let k = 0; k < CHEM_COUNT; k++) {
      const c = j * CHEM_COUNT + k;
      B.comp[c] = A.comp[i * CHEM_COUNT + k] + 0.1 * (B.comp[c] / total - A.comp[i * CHEM_COUNT + k]);
    }
    // Movement: a heading held for four ticks. Dormant cells only drift;
    // on land a crowded walker stops breeding but walks on at half pace.
    const speed = rooted ? 0 : env.land
      ? LAND_MOVE_M * A.derived[o + D_MOTILITY] * (dormant > 0 ? 0.5 : 1)
      : DRIFT_M + (dormant > 0 ? 0 : MOVE_M * A.derived[o + D_MOTILITY]);
    const dir = DIRS[hash32(id, epoch, tick >> 2, 0x77) & 7];
    const px = B.x[j];
    const pz = B.z[j];
    B.x[j] = px + dir[0] * speed;
    B.z[j] = pz + dir[1] * speed;
    confine(B, j);
    B.vx[j] = B.x[j] - px;
    B.vz[j] = B.z[j] - pz;
    const ph = B.phase[j] + 0.03 + 0.1 * A.derived[o + D_MOTILITY];
    B.phase[j] = ph - Math.floor(ph);
  }
  colony.cells = B;
  colony.scratch = A;
  colony.count = out;
  colony.tick = tick + 1;
  return n;
}

/** Where the shared clock is in the life of a world. */
export interface LifeClock {
  /** False before life began. */
  alive: boolean;
  epoch: number;
  tick: number;
  /** Fraction of the way through the current tick, in [0, 1). */
  fraction: number;
}

export function lifeClockAt(poseSeconds: number, world: LifeWorld = EARTH_LIFE): LifeClock {
  const s = poseSeconds - world.genesisS;
  if (!(s >= 0) || !Number.isFinite(s)) return { alive: false, epoch: 0, tick: 0, fraction: 0 };
  const epoch = Math.floor(s / EPOCH_SECONDS);
  const within = s - epoch * EPOCH_SECONDS;
  let tick = Math.floor(within / TICK_SECONDS);
  if (tick >= EPOCH_TICKS) tick = EPOCH_TICKS - 1;
  return { alive: true, epoch, tick, fraction: Math.min(0.999999, within / TICK_SECONDS - tick) };
}

export interface LifeBudget {
  /** Lineage (epoch) steps allowed in this call. */
  epochs: number;
  /** Colony ticks allowed in this call. */
  ticks: number;
}

/**
 * Brings one nursery to a given (epoch, tick) within a budget. Holds one
 * checkpoint and one colony: nothing else is remembered.
 */
/**
 * What players left alive in the epoch a checkpoint begins (`stepCheckpoint`).
 * Null while that is still being counted, with ticks taken from `budget`.
 */
export type KeptOf = (cp: Checkpoint, budget: { ticks: number }) => ReadonlyMap<number, number> | null | undefined;

export class NurseryLife {
  checkpoint: Checkpoint;
  readonly colony = createColony();
  /** Work done so far, for the tests and the governor. */
  readonly ops = { epochSteps: 0, cellTicks: 0, ticks: 0, foundings: 0 };

  /** `kept` tells what players left alive in an epoch (`stepCheckpoint`). */
  constructor(readonly env: NurseryEnv, checkpoint?: Checkpoint, private readonly kept?: KeptOf) {
    this.checkpoint = checkpoint ?? genesisCheckpoint(env);
  }

  /** True once the colony is at (epoch, tick). Call again with more budget if false. */
  advanceTo(epoch: number, tick: number, budget: LifeBudget, trace?: LifeTrace): boolean {
    if (epoch < 0) return false;
    if (this.checkpoint.epoch > epoch) this.checkpoint = genesisCheckpoint(this.env);
    // Before anything came ashore there is nothing to show.
    if (this.checkpoint.epoch > epoch) return false;
    let epochs = budget.epochs;
    const left = { ticks: budget.ticks };
    while (this.checkpoint.epoch < epoch) {
      if (epochs-- <= 0) return false;
      const before = left.ticks;
      const kept = this.kept?.(this.checkpoint, left);
      if (left.ticks < before) this.ops.ticks += before - left.ticks;
      if (kept === null) return false;
      this.checkpoint = stepCheckpoint(this.checkpoint, this.env, kept);
      this.ops.epochSteps++;
    }
    const colony = this.colony;
    if (colony.epoch !== epoch || colony.tick > tick) {
      foundColony(colony, this.checkpoint, this.env);
      this.ops.foundings++;
    }
    let { ticks } = left;
    while (colony.tick < tick) {
      if (ticks-- <= 0) return false;
      this.ops.cellTicks += stepTick(colony, this.env, trace);
      this.ops.ticks++;
    }
    return true;
  }
}

/**
 * How many of each lineage are alive at the end of the epoch `cp` begins, of
 * how many, when the bodies in `killed` and all that came of them are dead.
 * Lives the whole epoch through, a few ticks at a time.
 */
export class SurvivorCount {
  private readonly colony = createColony();
  private readonly dead: Set<number>;

  constructor(cp: Checkpoint, private readonly env: NurseryEnv, killed: Iterable<number>) {
    this.dead = new Set(killed);
    foundColony(this.colony, cp, env);
  }

  /** Go on for as long as `budget` has ticks, which this takes from it. Null while it isn't done. */
  advance(budget: { ticks: number }): Map<number, { alive: number; total: number }> | null {
    const { colony, dead } = this;
    while (colony.tick < EPOCH_TICKS) {
      if (budget.ticks <= 0) return null;
      budget.ticks--;
      stepTick(colony, this.env, (e) => { if (e.type === 'fission' && dead.has(e.parentId)) for (const id of e.daughters) dead.add(id); });
    }
    const out = new Map<number, { alive: number; total: number }>();
    for (let i = 0; i < colony.count; i++) {
      const n = out.get(colony.cells.lineage[i]) ?? { alive: 0, total: 0 };
      n.total++;
      if (!dead.has(colony.cells.id[i])) n.alive++;
      out.set(colony.cells.lineage[i], n);
    }
    return out;
  }
}

/** Run a nursery all the way to (epoch, tick) with no budget. For tests and tools. */
export function lifeAt(env: NurseryEnv, epoch: number, tick: number): NurseryLife {
  const life = new NurseryLife(env);
  life.advanceTo(epoch, tick, { epochs: Infinity, ticks: Infinity });
  return life;
}
