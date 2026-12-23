/**
 * The first plant.
 *
 * `findFirstPlant` is the search that found the first walker
 * (`findFirstLander`) with one condition turned round: a body that keeps its
 * water in and stands in air, but cannot carry itself, so it lives where it
 * takes hold. It must feed and out-breed its deaths there. What it feeds on
 * is not a condition.
 *
 * The first one makes most of its food, from light and what is dissolved in
 * the ground, so it is a plant and not a mushroom. Bodies that absorb more
 * than they make, as mushrooms do, arise from it later in the meadows
 * (`isMushroom`), by the same mutation and selection as everything else.
 *
 * The tests run the search again and require the same answer: if a change
 * to the ocean rules moves it, record the new one here and in SPROUT_EPOCH.
 */
import { SPROUT_EPOCH } from './constants';
import { meadowEnvOf, type NurseryEnv } from './environment';
import { findFirstLander, type Lander } from './firstWalker';
import { D_PHENO, D_VIABLE } from './model';

export const findFirstPlant = (nurseries: ReadonlyArray<{ id: string; env: NurseryEnv }>, maxEpochs: number) =>
  findFirstLander(nurseries, maxEpochs, (sea) => meadowEnvOf(sea));

/** Does the rooted body derived at `d[o…]` absorb more of its food than it makes? */
export function isMushroom(d: Float64Array, o = 0): boolean {
  return d[o + D_VIABLE] > 0 && d[o + D_PHENO + 1] < 0.5;
}

/** Found in epoch 734, about 5 days of shared clock (36 in-game days) after the base cell. */
export const FIRST_PLANT: Lander = {
  nurseryId: 'nursery-89',
  epoch: SPROUT_EPOCH,
  lineageId: 2397270979,
  speciesId: 2914888192,
  generation: 9547,
  depth: 35,
  genome: [
    0.7020671161072572, 0.9508542343439764, 0.21919311581321477, 0.7482713897326201,
    1, 0.1422387729852513, 0.45328391373762145, 1,
    0.6391944967854083, 0.04510254563042901, 0, 0.15555741579430543,
    0.8836905795372729, 0.8713237391309868, 0.5662154325418098, 0.39803685916402887,
  ],
  traits: [
    0.42705333563826425, 0.9516486403746298, 0.2839708197201749, 0.21023846732190465,
    0.7012028571044433, 0.36986309532020467, 0.9017846753379514, 0.9227818959504861,
    0.8476358456722343, 0.23252696273915907, 0.24526684754015624, 0.5133166783709987,
    0.17943449372369058, 0, 0.26390496412944076, 0.8040932854949572,
  ],
};
