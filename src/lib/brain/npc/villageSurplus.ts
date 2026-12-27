/**
 * villageSurplus — the vegetables the village can spare, from the shared
 * clock alone.
 *
 * Every solar day, once its garden is bearing, each founding villager's home
 * spares a few vegetables (`villageGarden.ts`) for the village's Trading Stand.
 * How many, and what time in the afternoon, comes from its name and the day
 * alone, not from the hours of its routine, so every device counts the same
 * deliveries. Children are left out: which of them live here differs per device.
 */
import { hash01 } from './npcIdentity';
import { INITIAL_NPCS } from './seedCommunity';
import { buildSteps, villagerClock, villagerSeconds } from './villageSchedule';

/** Vegetables one villager can spare from one picking. */
const SPARE_MIN = 3;
const SPARE_MAX = 6;
/** Solar hours between which they are brought: after the day's picking. */
const FROM_H = 13;
const TO_H = 17;
/** Older vegetables than this many solar days have gone to compost. */
export const SURPLUS_KEEPS_DAYS = 3;

export interface SurplusDelivery {
  /** Epoch seconds the vegetables reached the stand. */
  at: number;
  qty: number;
}

/** What reached the stand after epoch second `after`, up to `now`, oldest first. */
export function surplusDeliveries(after: number, now: number): SurplusDelivery[] {
  const out: SurplusDelivery[] = [];
  for (const { name } of INITIAL_NPCS) {
    const { day } = villagerClock(name, now);
    // Planted the day after its home was finished, picked the day after that.
    const steps = buildSteps(name);
    const first = Math.floor(steps[steps.length - 1].to / 24) + 2;
    for (let d = Math.max(first, day - SURPLUS_KEEPS_DAYS + 1); d <= day; d++) {
      const at = Math.ceil(villagerSeconds(name, d * 24 + FROM_H + hash01(`${name}:${d}:delivery`) * (TO_H - FROM_H)));
      if (at <= after || at > now) continue;
      out.push({ at, qty: SPARE_MIN + Math.floor(hash01(`${name}:${d}:spare`) * (SPARE_MAX - SPARE_MIN + 1)) });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}
