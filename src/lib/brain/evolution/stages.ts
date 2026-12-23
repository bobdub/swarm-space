/**
 * The stages of evolution, oldest first: each is a new way of living that
 * arose from an earlier one. They all descend from the one base cell; a
 * stage is a record of what lives in the world, never a ladder that pulls
 * a genome along.
 *
 * Add a stage at the end when its life is really in the Brain.
 */
import { LIFE_GENESIS_S } from './constants';
import { POND_GENESIS_S } from './pondFishLife';

export interface EvolutionStage {
  key: string;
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
  { key: 'cell', name: 'Cell', step: 'feeds, divides and mutates', home: 'the open-ocean nurseries', beganAtS: LIFE_GENESIS_S },
  { key: 'fish', name: 'Fish', step: 'swims, and breeds from two parents', home: 'the village pond', beganAtS: POND_GENESIS_S },
];

/** Names up to and including `key`, such as "Cell → Fish". */
export function stagePath(key: string): string {
  const i = EVOLUTION_STAGES.findIndex((s) => s.key === key);
  return EVOLUTION_STAGES.slice(0, i + 1).map((s) => s.name).join(' → ');
}
