/**
 * What an evolved body is worked as by a player. Every one may be hunted or
 * gathered, however young its kind is (bobdub asked, 1 January 2027).
 *
 * A lineage is settled once it has held a viable population for the same
 * number of epochs a species needs (SPECIES_MIN_EPOCHS in the sea,
 * LAND_SPECIES_MIN_EPOCHS on land). Only dragon-kin depend on that: they hunt
 * the player once they are settled. Any body is worked by the rules of the
 * known life it most resembles, however far away that is: a novel form counts
 * as its nearest kin. What is rooted is no animal, whatever its numbers
 * resemble: it is a plant, or a mushroom if it absorbs more than it makes.
 *
 * Read-only: nothing here changes a lineage, a genome or a checkpoint.
 */
import { LAND_SPECIES_MIN_EPOCHS, SPECIES_MIN_EPOCHS } from './constants';
import type { NurseryEnv } from './environment';
import { LANDMARKS, classify, landmarkDistance } from './landmarks';
import type { Checkpoint, Lineage } from './lineage';
import { DERIVED, D_PHENO, phenotypeOf } from './model';

/** Keys of `LANDMARKS`, and the mushroom, which has none: it is told by how it feeds. */
export type KinKey = 'mushroom' | 'tree' | 'flower' | 'fruit' | 'fish' | 'shark' | 'bee' | 'chicken' | 'egg' | 'dragon';

export function isSettled(l: Pick<Lineage, 'viableEpochs'>, env: Pick<NurseryEnv, 'land'>): boolean {
  return l.viableEpochs >= (env.land ? LAND_SPECIES_MIN_EPOCHS : SPECIES_MIN_EPOCHS);
}

const PLANTS: ReadonlySet<string> = new Set<KinKey>(['tree', 'flower', 'fruit']);

const known = new WeakMap<Checkpoint, Map<number, KinKey>>();

/** Closest kin of every settled lineage of a checkpoint, by lineage id. */
export function settledKin(cp: Checkpoint, env: NurseryEnv): ReadonlyMap<number, KinKey> {
  let kin = known.get(cp);
  if (!kin) {
    kin = new Map();
    for (const l of cp.lineages) {
      if (isSettled(l, env)) kin.set(l.id, classify(phenotypeOf(l.genome, env)).nearest.key as KinKey);
    }
    known.set(cp, kin);
  }
  return kin;
}

/**
 * What the body derived at row `i` is worked as: the known life it most
 * resembles itself, whatever its lineage does. Only a settled dragon-kin
 * lineage has dragons in it; any other body that looks like one counts as
 * the next nearest, so it can be caught and hunts nobody. Everything rooted
 * is a plant or a mushroom; under water there are only plants.
 */
export function bodyKin(cp: Checkpoint, env: NurseryEnv, lineageId: number, derived: ArrayLike<number>, i: number): KinKey {
  const off = i * DERIVED + D_PHENO;
  if (env.rooted) {
    if (!env.wet && derived[off + 1] < 0.5) return 'mushroom';
    return nearestOf(derived, off, (key) => PLANTS.has(key));
  }
  const kin = classify(derived, off).nearest.key as KinKey;
  return kin === 'dragon' && settledKin(cp, env).get(lineageId) !== 'dragon' ? nearestOf(derived, off, (key) => key !== 'dragon') : kin;
}

function nearestOf(derived: ArrayLike<number>, off: number, may: (key: string) => boolean): KinKey {
  let kin: KinKey = 'flower';
  let best = Infinity;
  for (const l of LANDMARKS) {
    const d = landmarkDistance(derived, l.coord, off);
    if (may(l.key) && d < best) { best = d; kin = l.key as KinKey; }
  }
  return kin;
}
