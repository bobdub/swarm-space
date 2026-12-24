/**
 * The stages of evolution, oldest first: each is a new way of living that
 * arose from an earlier one. They all descend from the one base cell; a
 * stage is a record of what lives in the world, never a ladder that pulls
 * a genome along.
 *
 * Add a stage, in order of when it began, when its life is really in the Brain.
 */
import { EPOCH_SECONDS, LANDING_S, LIFE_GENESIS_S, MUSHROOM_EPOCH, SPROUT_EPOCH } from './constants';
import { BEE_GENESIS_S } from './beeLife';
import { POND_GENESIS_S } from './pondFishLife';

export interface EvolutionStage {
  key: string;
  /** The stage it arose from; null for the first. */
  from: string | null;
  /** Short name. */
  name: string;
  /** What is new about it. */
  step: string;
  /** Where to find it. */
  home: string;
  /** Shared pose clock (s) it began at. */
  beganAtS: number;
}

export const EVOLUTION_STAGES: readonly EvolutionStage[] = [
  { key: 'cell', from: null, name: 'Cell', step: 'feeds, divides and mutates', home: 'the open-ocean nurseries', beganAtS: LIFE_GENESIS_S },
  // Straight from the ocean's cells (`firstPlant.ts`); mushrooms arose from it in the meadows.
  { key: 'plant', from: 'cell', name: 'First plants', step: 'takes hold on land and makes its food where it stands', home: 'meadows around the world, and the village pond', beganAtS: LIFE_GENESIS_S + SPROUT_EPOCH * EPOCH_SECONDS },
  { key: 'mushroom', from: 'plant', name: 'Mushrooms', step: 'lives on what others leave in the soil', home: 'meadows around the world', beganAtS: LIFE_GENESIS_S + MUSHROOM_EPOCH * EPOCH_SECONDS },
  { key: 'fish', from: 'cell', name: 'Fish', step: 'swims, and breeds from two parents', home: 'the village pond', beganAtS: POND_GENESIS_S },
  // Straight from the ocean's cells (`firstWalker.ts`), not from the fish.
  { key: 'walker', from: 'cell', name: 'First walkers', step: 'leaves the sea and carries itself on land', home: 'beaches around the world', beganAtS: LANDING_S },
  // Its line runs from the base cell to the bees the village always had (`beeLife.ts`).
  { key: 'bee', from: 'cell', name: 'Bees', step: 'lives as one family, and spreads by its queens', home: 'the village hive, and the trees its swarms reach', beganAtS: BEE_GENESIS_S },
];
