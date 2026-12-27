/**
 * villageSurplus — the vegetables the village can spare, from the shared
 * clock alone.
 *
 * Once a solar day, late in the afternoon, the founding villagers bring what
 * their gardens (`villageGarden.ts`) can spare to the village's Trading Stand,
 * all together. How much comes from their names and the day alone, not from the
 * hours of their routines, so every device counts the same deliveries. Children
 * are left out: which of them live here differs per device.
 */
import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { hash01 } from './npcIdentity';
import { INITIAL_NPCS } from './seedCommunity';
import { buildSteps, villageNoonSeconds } from './villageSchedule';

/** Vegetables one villager can spare from one picking. */
const SPARE_MIN = 3;
const SPARE_MAX = 6;
/** Solar hour they are brought: after the day's picking. */
const DELIVERY_H = 17;
/** Vegetables no trade has put on the ledger go to compost after this many solar days. */
export const SURPLUS_KEEPS_DAYS = 3;

export interface SurplusDelivery {
  /** Epoch seconds the vegetables reached the stand. The same for one day's on every device. */
  at: number;
  qty: number;
}

/** What reached the stand after epoch second `after`, up to `now`, oldest first. */
export function surplusDeliveries(after: number, now: number): SurplusDelivery[] {
  const out: SurplusDelivery[] = [];
  const last = Math.floor((now - villageNoonSeconds()) / GAME_DAY_SECONDS + 0.5 - DELIVERY_H / 24);
  for (let d = last - SURPLUS_KEEPS_DAYS + 1; d <= last; d++) {
    const at = Math.round(villageNoonSeconds() + (d - 0.5 + DELIVERY_H / 24) * GAME_DAY_SECONDS);
    if (at <= after || at > now) continue;
    let qty = 0;
    for (const { name } of INITIAL_NPCS) {
      // Planted the day after its home was finished, picked the day after that.
      const steps = buildSteps(name);
      if (d < Math.floor(steps[steps.length - 1].to / 24) + 2) continue;
      qty += SPARE_MIN + Math.floor(hash01(`${name}:${d}:spare`) * (SPARE_MAX - SPARE_MIN + 1));
    }
    if (qty > 0) out.push({ at, qty });
  }
  return out;
}
