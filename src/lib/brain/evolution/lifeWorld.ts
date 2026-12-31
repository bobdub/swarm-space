/**
 * What the rules of life need to know about the world it is on. The Earth's
 * is the default (`NurseryEnv.world` left out), and with it every number
 * comes out bit for bit as it did when there was only the Earth.
 */
import { GAME_DAY_S, LIFE_GENESIS_S, SETTLING_EPOCH } from './constants';

/** The one ancestor of all life on the Earth. */
export const BASE_CELL_ID = 0xba5ece11;
export const ROOT_SPECIES_ID = 0x0ce11000;

export interface LifeWorld {
  /** When its first cell lived, on the shared pose clock (s). Epochs count from here. Never move it once it has passed. */
  genesisS: number;
  /** Sunrise to sunrise (s). */
  dayS: number;
  /** The epoch from which its species last (`lineage.ts`). Never move it once it has passed. */
  settlingEpoch: number;
  /** Its pull, against the Earth's: how much a body on land weighs. */
  pull: number;
  /** Its own first cell, and that cell's species: no two worlds share an ancestor. */
  baseCellId: number;
  rootSpeciesId: number;
}

export const EARTH_LIFE: LifeWorld = {
  genesisS: LIFE_GENESIS_S, dayS: GAME_DAY_S, settlingEpoch: SETTLING_EPOCH, pull: 1,
  baseCellId: BASE_CELL_ID, rootSpeciesId: ROOT_SPECIES_ID,
};
