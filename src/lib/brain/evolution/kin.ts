/**
 * Which evolved bodies a player may touch, and as what.
 *
 * A lineage is settled once it has held a viable population for the same
 * number of epochs a species needs (SPECIES_MIN_EPOCHS in the sea,
 * LAND_SPECIES_MIN_EPOCHS on land). A settled lineage is worked by the rules
 * of the known life it most resembles, however far away that is: a novel form
 * counts as its nearest kin. A younger lineage, or a body that has mutated
 * until its own nearest kin is another, is only to be looked at.
 *
 * Read-only: nothing here changes a lineage, a genome or a checkpoint.
 */
import { LAND_SPECIES_MIN_EPOCHS, SPECIES_MIN_EPOCHS } from './constants';
import type { NurseryEnv } from './environment';
import { classify } from './landmarks';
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

/** Kin of the body derived at row `i`, or null while it may only be looked at. */
export function bodyKin(cp: Checkpoint, env: NurseryEnv, lineageId: number, derived: Float64Array, i: number): KinKey | null {
  const kin = settledKin(cp, env).get(lineageId);
  return kin && classify(derived, i * DERIVED + D_PHENO).nearest.key === kin ? kin : null;
}
