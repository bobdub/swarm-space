/**
 * What an evolved body is worked as by a player. Every one may be hunted or
 * gathered, however young its kind is (bobdub asked, 1 January 2027).
 *
 * A lineage is settled once it has held a viable population for the same
 * number of epochs a species needs (SPECIES_MIN_EPOCHS in the sea,
 * LAND_SPECIES_MIN_EPOCHS on land). Only dragon-kin depend on that: they hunt
 * the player once they are settled. Any body is worked by the rules of the
 * known life it most resembles, however far away that is: a novel form counts
 * as its nearest kin.
 *
 * Read-only: nothing here changes a lineage, a genome or a checkpoint.
 */
import { LAND_SPECIES_MIN_EPOCHS, SPECIES_MIN_EPOCHS } from './constants';
import type { NurseryEnv } from './environment';
import { LANDMARKS, classify, landmarkDistance } from './landmarks';
import type { Checkpoint, Lineage } from './lineage';
import { DERIVED, D_PHENO, phenotypeOf } from './model';

/** Keys of `LANDMARKS`. */
export type KinKey = 'tree' | 'flower' | 'fruit' | 'fish' | 'shark' | 'bee' | 'chicken' | 'egg' | 'dragon';

export function isSettled(l: Pick<Lineage, 'viableEpochs'>, env: Pick<NurseryEnv, 'land'>): boolean {
  return l.viableEpochs >= (env.land ? LAND_SPECIES_MIN_EPOCHS : SPECIES_MIN_EPOCHS);
}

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
 * the next nearest, so it can be caught and hunts nobody. In the pond, where
 * everything is rooted, what resembles a fish or a shark is a plant.
 */
export function bodyKin(cp: Checkpoint, env: NurseryEnv, lineageId: number, derived: ArrayLike<number>, i: number): KinKey {
  const off = i * DERIVED + D_PHENO;
  let kin = classify(derived, off).nearest.key as KinKey;
  if (kin === 'dragon' && settledKin(cp, env).get(lineageId) !== 'dragon') {
    let best = Infinity;
    for (const l of LANDMARKS) {
      const d = landmarkDistance(derived, l.coord, off);
      if (l.key !== 'dragon' && d < best) { best = d; kin = l.key as KinKey; }
    }
  }
  return env.wet && (kin === 'fish' || kin === 'shark') ? 'flower' : kin;
}
