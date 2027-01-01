/**
 * henCatch — the hens villagers bring home from a hunt (`huntingGrounds.ts`).
 *
 * At the moment of a stalk when the hen comes by, the hunter standing there may
 * catch her. Whether it does is a hash of its name and the stalk. It follows a
 * player's rules (`world/henHunting.ts`): only a grown bird that is really out
 * there, and then it is gone for everyone, told as the ordinary `hen-caught`
 * event, after which the flock raises another. Two rules are the villagers'
 * own: they leave the rooster, and they never take the last hen of a flock.
 *
 * Hunters and hens both follow the shared clock, so devices on the same
 * Performance pick work out the same catch, and the event carries its moment,
 * which makes it one event however many devices record it.
 */
import { EARTH_EPOCH_MS } from '@/lib/brain/earth';
import { HEN_EVENT_ANCHOR, flockOf, isHenAway, type Hen } from '@/lib/brain/land/chickens';
import { hasNatureEvent, recordNatureEvent } from '@/lib/world/natureEventsStore';
import { hash01 } from './npcIdentity';
import { stalkAt, villagePlan, type VillagerRef } from './villageSchedule';

/** Share of the stalks that end in a catch. */
export const STALK_LANDED = 0.3;

export interface HenCatch {
  hen: Hen;
  /** When she was caught: shared pose clock (s), and the same in epoch ms. */
  at: number;
  ms: number;
}

const msAt = (seconds: number) => Math.round(EARTH_EPOCH_MS + seconds * 1000);

/** The hen `villager`, who walks at `speed`, has caught by `seconds` on the stalk it is on, or null. */
export function stalkCatch(villager: VillagerRef, seconds: number, speed: number): HenCatch | null {
  const stalk = stalkAt(villager, seconds);
  if (!stalk || hash01(`${villager.name}:${stalk.key}:caught`) >= STALK_LANDED) return null;
  const at = stalk.meetAt;
  if (seconds < at) return null;
  // Still on its way when she came by.
  if (!villagePlan(villager, at, speed).arrived) return null;
  return { hen: stalk.hen, at, ms: msAt(at) };
}

/** Is she out, and is there another hen to keep the flock going? */
function mayTake(hen: Hen, ms: number): boolean {
  return !isHenAway(hen.id, ms) && flockOf(hen).some((h) => !h.rooster && h.id !== hen.id && !isHenAway(h.id, ms));
}

/** Tell everyone of this stalk's catch once its moment has come. Null when there is none, or she was not there to take. */
export function landHen(villager: VillagerRef, seconds: number, speed: number): HenCatch | null {
  const c = stalkCatch(villager, seconds, speed);
  if (!c) return null;
  if (hasNatureEvent('hen-caught', c.hen.id, c.ms)) return c;
  // A player may have caught her since.
  if (!mayTake(c.hen, c.ms) || isHenAway(c.hen.id, msAt(seconds))) return null;
  recordNatureEvent('hen-caught', c.hen.id, HEN_EVENT_ANCHOR, 0, 0, c.ms);
  return c;
}
