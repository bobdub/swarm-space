/**
 * The planets as worlds for life (`lifeWorld.ts`), worked out from what they
 * are (`planets.ts`). Outside the kernel: whatever could differ in its last
 * bits between browsers is rounded here, before a rule reads it.
 */
import { PLANETS, PLANET_IDS, type PlanetId } from '../planets';
import { LIFE_WORLD_SEED, SETTLING_EPOCH } from './constants';
import type { LifeWorld } from './lifeWorld';
import { hash32 } from './operators';

const EARTH_PULL = 9.81;

/** Sunrise to sunrise (s): it goes round the Sun the way it turns, so a little longer than one turn. */
export function solarDayOf(id: PlanetId): number {
  const { day, year } = PLANETS[id];
  return Math.round(1024 / (1 / day - 1 / year)) / 1024;
}

/** A planet whose first cell lived at `genesisS` on the shared pose clock. */
export function planetLife(id: PlanetId, genesisS: number): LifeWorld {
  const seed = hash32(LIFE_WORLD_SEED, PLANET_IDS.indexOf(id) + 1);
  return {
    genesisS,
    dayS: solarDayOf(id),
    settlingEpoch: SETTLING_EPOCH,
    pull: Math.round((PLANETS[id].gravity / EARTH_PULL) * 64) / 64,
    baseCellId: hash32(seed, 0xba5e),
    rootSpeciesId: hash32(seed, 0x0ce1),
  };
}
