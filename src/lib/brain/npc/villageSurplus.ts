/**
 * villageSurplus — the vegetables the village can spare, from the shared
 * clock alone.
 *
 * Each time one of the founding villagers has picked its garden
 * (`villageGarden.ts`) it takes a few of the vegetables to the village's
 * Trading Stand. How many, and when, is a pure function of (name, solar day),
 * so every device works out the same deliveries. Children are left out: which
 * of them live here differs per device.
 */
import { hash01 } from './npcIdentity';
import { seedFromString } from './personalitySeed';
import { INITIAL_NPCS } from './seedCommunity';
import { pickingHours } from './villageGarden';
import { villagerClock, villagerSeconds, type VillagerRef } from './villageSchedule';

/** Vegetables one villager can spare from one picking. */
const SPARE_MIN = 3;
const SPARE_MAX = 6;
/** Older vegetables than this many solar days have gone to compost. */
export const SURPLUS_KEEPS_DAYS = 3;

export interface SurplusDelivery {
  /** Epoch seconds the picking was done and the vegetables reached the stand. */
  at: number;
  qty: number;
}

let _growers: VillagerRef[] | null = null;
const growers = () => (_growers ??= INITIAL_NPCS.map((n) => ({ name: n.name, seed: seedFromString(n.baseString) })));

/** What reached the stand after epoch second `after`, up to `now`, oldest first. */
export function surplusDeliveries(after: number, now: number): SurplusDelivery[] {
  const out: SurplusDelivery[] = [];
  for (const v of growers()) {
    const { day } = villagerClock(v.name, now);
    for (let d = day - SURPLUS_KEEPS_DAYS + 1; d <= day; d++) {
      const picked = pickingHours(v, d);
      // The first gardening day only plants: nothing is ripe yet.
      if (!picked || !pickingHours(v, d - 1)) continue;
      const at = Math.ceil(villagerSeconds(v.name, picked.to));
      if (at <= after || at > now) continue;
      out.push({ at, qty: SPARE_MIN + Math.floor(hash01(`${v.name}:${d}:spare`) * (SPARE_MAX - SPARE_MIN + 1)) });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}
