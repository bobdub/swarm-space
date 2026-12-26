/**
 * villageGarden — the vegetables behind each villager's home, from the
 * shared clock alone.
 *
 * Every finished home has a half ring of vegetables behind it. Once each
 * solar day its owner works there (`villageNeeds.ts`): it picks what has
 * ripened since the day before, plants the next crop and tends it. How the bed looks
 * is worked out from the hours of that routine, so it is a pure function
 * of (name, personality, epoch seconds) and every device shows the same
 * crop at the same height without a byte on the wire. The food picked goes
 * into the villager's per-device stores (`gardenWork` in `wetWork.ts`) and
 * never feeds back into the bed.
 */
import { hash01 } from './npcIdentity';
import { NEED_STEP_H } from './villageNeeds';
import { buildSteps, villagerClock, villagerDay, type VillagerRef } from './villageSchedule';

export const CROPS = ['cabbage', 'carrot', 'corn', 'pumpkin'] as const;
export type Crop = (typeof CROPS)[number];

/** Solar hours left for the walk to the garden before picking starts. */
const WALK_H = NEED_STEP_H;
/** Solar hours it takes to pick the bed bare. */
const PICK_H = 0.5;
/** Solar hours from planting to ripe: well inside the day between two pickings. */
export const GROW_H = 14;
/** Days back a planting is looked for. */
const LOOKBACK_DAYS = 3;

export interface GardenState {
  crop: Crop;
  /** 0 just planted (or bare) → 1 ripe. */
  growth: number;
  /** Share of the bed already picked (0 unless being picked). */
  picked: number;
  /** True while ripe vegetables are being picked. */
  picking: boolean;
}

/** Hours (the villager's clock, since day 0) of the picking on `day`, or null if it doesn't garden that day. */
export function pickingHours(villager: VillagerRef, day: number): { from: number; to: number } | null {
  const steps = buildSteps(villager.name);
  const homeDone = steps[steps.length - 1].to;
  const segments = villagerDay(villager, day);
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    const from = day * 24 + s.start + WALK_H;
    const to = from + PICK_H;
    const end = day * 24 + (segments[i + 1]?.start ?? 24);
    if (s.drive === 'grow' && to <= end && day * 24 + s.start >= homeDone) return { from, to };
  }
  return null;
}

/** What was planted on `day`: the villager's own pick, a new one each day. */
function cropOf(name: string, day: number): Crop {
  return CROPS[Math.floor(hash01(`${name}:${day}:crop`) * CROPS.length)];
}

/** How the villager's garden stands at epoch `seconds`, or null before its home is finished. */
export function gardenAt(villager: VillagerRef, seconds: number): GardenState | null {
  const { name } = villager;
  const { day, hour } = villagerClock(name, seconds);
  const now = day * 24 + hour;
  const steps = buildSteps(name);
  if (now < steps[steps.length - 1].to) return null;

  const today = pickingHours(villager, day);
  if (today && now >= today.to) return growing(name, day, now - today.to);
  for (let d = day - 1; d >= day - LOOKBACK_DAYS; d--) {
    const planted = pickingHours(villager, d);
    if (!planted) continue;
    const pickingNow = !!today && now >= today.from;
    const state = growing(name, d, (pickingNow ? today.from : now) - planted.to);
    if (!pickingNow || state.growth < 1) return state;
    return { ...state, picking: true, picked: (now - today.from) / PICK_H };
  }
  // Nothing planted yet: bare soil.
  return growing(name, day, 0);
}

function growing(name: string, day: number, hours: number): GardenState {
  return { crop: cropOf(name, day), growth: Math.min(1, Math.max(0, hours / GROW_H)), picked: 0, picking: false };
}
