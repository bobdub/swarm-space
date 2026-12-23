/**
 * The stages of evolution, oldest first: each is a new way of living that
 * arose from an earlier one. They all descend from the one base cell; a
 * stage is a record of what lives in the world, never a ladder that pulls
 * a genome along.
 *
 * Add a stage at the end when its life is really in the Brain.
 */
import { LANDING_S, LIFE_GENESIS_S } from './constants';
import { POND_GENESIS_S } from './pondFishLife';

export interface EvolutionStage {
  key: string;
  /** The stage it arose from; null for the first. */
  from: string | null;
  /** Short name, for the readouts. */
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
  { key: 'fish', from: 'cell', name: 'Fish', step: 'swims, and breeds from two parents', home: 'the village pond', beganAtS: POND_GENESIS_S },
  // Straight from the ocean's cells (`firstWalker.ts`), not from the fish.
  { key: 'walker', from: 'cell', name: 'First walkers', step: 'leaves the sea and carries itself on land', home: 'beaches around the world', beganAtS: LANDING_S },
];

/** The line of stages that leads to `key`, such as "Cell → Fish". */
export function stagePath(key: string): string {
  const names: string[] = [];
  let at = EVOLUTION_STAGES.find((s) => s.key === key);
  while (at) {
    names.unshift(at.name);
    const { from } = at;
    at = EVOLUTION_STAGES.find((s) => s.key === from);
  }
  return names.join(' → ');
}
