/**
 * The first lifeform on land.
 *
 * `findFirstWalker` replays every ocean nursery from the base cell, one
 * lineage step per epoch, and returns the first lineage that could leave
 * the sea: a body of many cells that keeps its water in, stands without
 * water to hold it up and carries itself (the land branch of `derive`),
 * that could feed and out-breed its deaths on the shore beside its nursery
 * (`canSettle`), and that has held a viable population in the sea for
 * SPECIES_MIN_EPOCHS. Nothing steers a lineage toward land.
 *
 * `FIRST_WALKER` is the recorded result, so a device need not search. The
 * tests run the search again and require the same answer: if a change to
 * the ocean rules moves it, record the new one here and in LANDING_EPOCH.
 */
import { LANDING_EPOCH, LANDING_SHARE, SPECIES_MIN_EPOCHS } from './constants';
import { shoreEnvOf, type Founder, type NurseryEnv } from './environment';
import { canSettle, genesisCheckpoint, stepCheckpoint, type Checkpoint, type Lineage } from './lineage';

/** A lineage found in the sea that can live on land. */
export interface Lander extends Founder {
  nurseryId: string;
}

/** The first lineage of any nursery able to settle the land `landOf` makes beside it, within `maxEpochs` of where `startOf` begins them all. */
export function findFirstLander(
  nurseries: ReadonlyArray<{ id: string; env: NurseryEnv }>, maxEpochs: number, landOf: (sea: NurseryEnv) => NurseryEnv,
  startOf: (sea: NurseryEnv) => Checkpoint = genesisCheckpoint,
): Lander | null {
  const seas = nurseries.map((n) => ({
    id: n.id, env: n.env, land: landOf(n.env), cp: startOf(n.env), tried: new Map<number, boolean>(),
  }));
  for (let n = 1; n <= maxEpochs; n++) {
    let found: { id: string; l: Lineage } | null = null;
    for (const s of seas) {
      s.cp = stepCheckpoint(s.cp, s.env);
      for (const l of s.cp.lineages) {
        if (l.viableEpochs < SPECIES_MIN_EPOCHS) continue;
        let able = s.tried.get(l.id);
        if (able === undefined) {
          able = canSettle(l.genome, s.land, LANDING_SHARE);
          s.tried.set(l.id, able);
        }
        // Several in one epoch: the largest population lands first.
        if (able && (!found || l.share > found.l.share)) found = { id: s.id, l };
      }
    }
    if (found) {
      const { id, l } = found;
      const { epoch } = seas[0].cp;
      return {
        nurseryId: id, epoch, lineageId: l.id, speciesId: l.speciesId, generation: l.generation, depth: l.depth,
        genome: Array.from(l.genome), traits: Array.from(l.traits),
      };
    }
  }
  return null;
}

export const findFirstWalker = (nurseries: ReadonlyArray<{ id: string; env: NurseryEnv }>, maxEpochs: number) =>
  findFirstLander(nurseries, maxEpochs, (sea) => shoreEnvOf(sea));

/** Found in epoch 3030, about 21 days of shared clock (147 in-game days) after the base cell. */
export const FIRST_WALKER: Lander = {
  nurseryId: 'nursery-34',
  epoch: LANDING_EPOCH,
  lineageId: 1595082246,
  speciesId: 3734304539,
  generation: 40160,
  depth: 109,
  genome: [
    0.7469483807292004, 0.8786313806620376, 0.9048757238865173, 0.510359796035469,
    0.4053273185191473, 0.18450161417089578, 1, 0.866763272684501,
    0.37672009786470173, 0.4860134702823317, 0.7243997180067234, 0.8140001591570332,
    0.3726818419581785, 0.006608798887787285, 0.6497245073294594, 0.12059336594773332,
  ],
  traits: [
    0.7137014552303671, 0.4711974414270036, 0.4365794535897912, 0.6804038703113942,
    0.1489614917876161, 0.43961531621218985, 0.04068636198753813, 0.36797548084601883,
    0.3201576047417368, 0, 0.1286880396835136, 0.04429041605009701,
    0.5795041360098333, 0.7022647898596253, 0.34879207582226357, 0.043583359356826744,
  ],
};
