/**
 * villageSurplus — what the village can spare of everything it gathers, from
 * the shared clock alone.
 *
 * Once a solar day, late in the afternoon, the founding villagers bring what
 * they can spare to the village's Trading Stand, all together: a few vegetables
 * from each garden (`villageGarden.ts`), and part of what each one's routine had
 * it gather that day (`gatheredOn`), be it water, wood, fish, meat, stone, fibre
 * or clay and dirt. A day nobody cut wood brings no wood. All of it comes from
 * names and the day, never from the stores villagers keep on each device, so
 * every device counts the same deliveries. Children are left out:
 * devices on older releases each have their own, and would count other goods.
 */
import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import type { TradingGood } from '@/lib/world/tradingStand/pricing';
import { hash01 } from './npcIdentity';
import { seedFromString } from './personalitySeed';
import { INITIAL_NPCS } from './seedCommunity';
import { buildSteps, gatheredOn, villageNoonSeconds, type GatheredKind } from './villageSchedule';

/** Vegetables one villager can spare from one picking. */
const SPARE_MIN = 3;
const SPARE_MAX = 6;
/**
 * What an hour's gathering leaves over, by the good it is sold as. Meat and
 * vegetables are both food. Only few villagers cut wood or work rock, grass and
 * clay, so those spare more of it.
 */
const SPARE_PER_HOUR: Record<GatheredKind, Partial<Record<TradingGood, number>>> = {
  water: { water: 2 },
  wood: { wood: 4 },
  fish: { fish: 2 },
  meat: { food: 0.75 },
  stone: { stone: 6 },
  fiber: { fibre: 6 },
  clay: { clay: 6, dirt: 6 },
};
/** Everything the village brings to its stand. */
export const SURPLUS_GOODS: readonly TradingGood[] = ['food', ...new Set(Object.values(SPARE_PER_HOUR)
  .flatMap((g) => Object.keys(g) as TradingGood[])
  .filter((g) => g !== 'food'))];

/** Solar hour it is brought: after the day's picking. */
const DELIVERY_H = 17;
/** Work after this hour of a villager's own clock is too late for the day's delivery. */
const LAST_WORK_H = 16.5;
/** What no trade has put on the ledger is thrown out after this many solar days. */
export const SURPLUS_KEEPS_DAYS = 3;

export interface SurplusDelivery {
  /** Epoch seconds the goods reached the stand. The same for one day's on every device. */
  at: number;
  qty: number;
}

const FOUNDERS = INITIAL_NPCS.map((n) => ({ name: n.name, seed: seedFromString(n.baseString) }));

type DaySurplus = Partial<Record<TradingGood, number>>;
const _days = new Map<number, DaySurplus>();

/** What the founders can spare of each good on solar day `d`. */
function surplusOf(d: number): DaySurplus {
  const hit = _days.get(d);
  if (hit) return hit;
  const total: DaySurplus = {};
  for (const villager of FOUNDERS) {
    const { name } = villager;
    // Its garden is planted the day after its home was finished and picked the day after that.
    // Until then it works for its home, not for the stand.
    const steps = buildSteps(name);
    if (d < Math.floor(steps[steps.length - 1].to / 24) + 2) continue;
    total.food = (total.food ?? 0) + SPARE_MIN + Math.floor(hash01(`${name}:${d}:spare`) * (SPARE_MAX - SPARE_MIN + 1));
    for (const { kind, hours } of gatheredOn(villager, d, LAST_WORK_H)) {
      for (const [good, perHour] of Object.entries(SPARE_PER_HOUR[kind]) as Array<[TradingGood, number]>) {
        total[good] = (total[good] ?? 0) + Math.floor(hours * perHour);
      }
    }
  }
  if (_days.size > 16) _days.clear();
  _days.set(d, total);
  return total;
}

/** What of `good` reached the stand after epoch second `after`, up to `now`, oldest first. */
export function surplusDeliveries(good: TradingGood, after: number, now: number): SurplusDelivery[] {
  const out: SurplusDelivery[] = [];
  const last = Math.floor((now - villageNoonSeconds()) / GAME_DAY_SECONDS + 0.5 - DELIVERY_H / 24);
  for (let d = last - SURPLUS_KEEPS_DAYS + 1; d <= last; d++) {
    const at = Math.round(villageNoonSeconds() + (d - 0.5 + DELIVERY_H / 24) * GAME_DAY_SECONDS);
    if (at <= after || at > now) continue;
    const qty = surplusOf(d)[good] ?? 0;
    if (qty > 0) out.push({ at, qty });
  }
  return out;
}
