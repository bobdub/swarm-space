/**
 * sharkCatch — the sharks villagers land on their nights at the beach
 * (`nightFishing.ts`).
 *
 * A villager's shark rod is made of what the village has (`VILLAGE_SHARK_ROD`)
 * and follows the same rule as a player's rod from the Lab: a shark takes the
 * bait only when it swims within the rod's range of it. Each cast lasts
 * `CAST_S`; whether a shark that takes it is landed depends on the rod's
 * strength and a hash of the name and the cast. One shark a night is enough
 * for anybody.
 *
 * Where sharks and villagers are comes from the shared clock, so devices on
 * the same Performance pick work out the same catch at the same moment. It is
 * told as the ordinary `shark-caught` event with that moment on it, which
 * makes it one event however many devices record it.
 */
import { EARTH_EPOCH_MS, GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { getBuilderRenderMode, type BuilderRenderMode } from '@/lib/brain/builderRenderModeStore';
import { VILLAGE_SHARK_ROD, rodRatings, sharkReach } from '@/lib/brain/sea/rodCraft';
import { arcMetres, seaLifeNear, seaPoseAt } from '@/lib/brain/sea/seaLife';
import { recordSharkCaught, sharkBlockId, sharkGone } from '@/lib/brain/sea/sharks';
import { hasNatureEvent } from '@/lib/world/natureEventsStore';
import { villageNormal } from './homeIsland';
import { hash01 } from './npcIdentity';
import { baitSpot } from './nightFishing';
import { villagePlan, villagerClock, villagerSeconds, type VillagerRef } from './villageSchedule';

/** Seconds from one cast to the next. */
export const CAST_S = 120;
/** Share of the sharks that take the bait a rod of full strength lands. */
const LANDED = 0.25;
/** A villager's night, for looking through its casts: from this hour, for this many hours. */
const NIGHT_FROM_H = 18;
const NIGHT_HOURS = 12;

export interface SharkCatch {
  sharkId: string;
  /** When it was landed: shared pose clock (s), and the same in epoch ms. */
  at: number;
  ms: number;
}

const _nights = new Map<string, SharkCatch | null>();
const NIGHTS_KEPT = 64;

/** The shark nearest the bait of place `seat` at `t`, if the rod can draw it. */
function sharkAtBait(seat: number, t: number): string | null {
  const { tx, tz } = baitSpot(seat);
  const bait = villageNormal(tx, tz);
  let best: string | null = null;
  // The plain reach, not a player's: every release has to work out the same catch.
  let bestD = sharkReach(rodRatings(VILLAGE_SHARK_ROD).shark);
  for (const c of seaLifeNear(bait, bestD, 'shark')) {
    const d = arcMetres(bait, seaPoseAt(c, t).n);
    if (d <= bestD) { bestD = d; best = c.id; }
  }
  return best;
}

/** What `villager`, who walks at `speed`, lands on the night `seconds` falls in, or null. */
export function nightCatch(
  villager: VillagerRef, seconds: number, speed: number, mode: BuilderRenderMode = getBuilderRenderMode(),
): SharkCatch | null {
  const { name } = villager;
  const { day, hour } = villagerClock(name, seconds);
  const night = hour < 12 ? day - 1 : day;
  const key = `${name}|${night}|${speed}|${mode}`;
  const hit = _nights.get(key);
  if (hit !== undefined) return hit;

  let landed: SharkCatch | null = null;
  const from = villagerSeconds(name, night * 24 + NIGHT_FROM_H);
  const to = from + (NIGHT_HOURS / 24) * GAME_DAY_SECONDS;
  const chance = LANDED * rodRatings(VILLAGE_SHARK_ROD).shark;
  for (let cast = Math.ceil(from / CAST_S); cast * CAST_S < to && !landed; cast++) {
    if (hash01(`${name}:${cast}:shark`) >= chance) continue;
    const at = cast * CAST_S;
    const plan = villagePlan(villager, at, speed, mode);
    if (plan.sharks === null || !plan.arrived) continue;
    const sharkId = sharkAtBait(plan.sharks, at);
    if (sharkId) landed = { sharkId, at, ms: Math.round(EARTH_EPOCH_MS + at * 1000) };
  }
  if (_nights.size >= NIGHTS_KEPT) _nights.clear();
  _nights.set(key, landed);
  return landed;
}

const told = (c: SharkCatch) => hasNatureEvent('shark-caught', sharkBlockId(c.sharkId), c.ms);

/**
 * Tell everyone of tonight's shark once its moment has come, and say whether
 * it lies on the beach. Somebody else may have caught that one first.
 */
export function landShark(villager: VillagerRef, seconds: number, speed: number): SharkCatch | null {
  const c = nightCatch(villager, seconds, speed);
  if (!c || seconds < c.at) return null;
  if (!told(c)) {
    if (sharkGone(c.sharkId, c.ms)) return null;
    recordSharkCaught(c.sharkId, c.ms);
  }
  return told(c) ? c : null;
}

/** Test seam. */
export function _resetSharkCatchForTest(): void {
  _nights.clear();
}
