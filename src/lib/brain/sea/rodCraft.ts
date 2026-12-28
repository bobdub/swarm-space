/**
 * rodCraft — what a fishing rod drawn in the Lab is good for.
 *
 * A rod keeps the units of each material it was drawn from (`RodMix`).
 * Everything else is worked out from that mix here, on every device, so a
 * rod that arrives from a peer can never claim more than its materials give.
 *
 * Two ratings, 0 to 1:
 * - fish: supple, tempting materials (Fiber, Honey) bring bites sooner and
 *   widen the gold zone.
 * - shark: strong materials (Gold, Gems, Stone) draw sharks from farther
 *   away, haul them in faster and forgive more bad strikes.
 * Each is the average over the materials used, by share, times how much
 * rod there is: a rod is at its full strength from `ROD_FULL_UNITS` units.
 *
 * A rod better for sharks than for fish is a shark rod: its big hook puts
 * fish off, and its bait draws sharks from twice as far.
 */
import type { LabMaterialId } from '@/lib/remix/labMaterials';

export type RodMix = Partial<Record<LabMaterialId, number>>;

export interface RodRatings {
  fish: number;
  shark: number;
}

export const ROD_MATERIALS: Record<LabMaterialId, RodRatings> = {
  wood: { fish: 0.5, shark: 0.4 },
  stone: { fish: 0.3, shark: 0.6 },
  fiber: { fish: 0.9, shark: 0.3 },
  water: { fish: 0.1, shark: 0.05 },
  honey: { fish: 0.8, shark: 0.1 },
  gem: { fish: 0.7, shark: 0.85 },
  gold: { fish: 0.6, shark: 1 },
};

/**
 * The shark rod a villager takes to the beach at night (`npc/nightFishing.ts`):
 * wood, stone and fiber, all things the village gathers itself. It is only ever
 * in a villager's hand, so it is no tool of the catalogue.
 */
export const VILLAGE_SHARK_ROD_ID = 'villager_shark_rod';
export const VILLAGE_SHARK_ROD: RodMix = { wood: 6, stone: 5, fiber: 1 };

const MATERIAL_IDS = Object.keys(ROD_MATERIALS) as LabMaterialId[];

/** Units of material that make a full-size rod; fewer make a flimsy one. */
export const ROD_FULL_UNITS = 12;
/** What even a scrap of a rod keeps of its materials' ratings. */
const SCRAP = 0.15;
const MAX_UNITS = 999;

/** How much longer a fish takes to try a shark rod's big hook, and how much farther its bait draws sharks. */
export const SHARK_ROD_FISH_WAIT = 20;
export const SHARK_ROD_REACH = 2;

/** How a rod behaves on the water; the fishing engine (`fishing.ts`) reads this. */
export interface RodHandling {
  /** A shark rod: fish seldom bite, and it finds the nearest shark however far off. */
  forSharks: boolean;
  /** Times the ordinary wait for a fish. */
  biteWait: number;
  /** Times the ordinary gold zone, and bad strikes before it is lost. */
  fishZone: number;
  fishMisses: number;
  sharkZone: number;
  sharkMisses: number;
  /** Times the ordinary marker's sweep: above 1 it moves slower. */
  sharkSweep: number;
  /** A shark this close to the float (m) comes for the bait. */
  sharkRange: number;
  /** Metres of line a good strike wins back from a shark. */
  sharkHaul: number;
}

/** A sound mix from a saved or received tool, or null when it has none. */
export function readRodMix(raw: unknown): RodMix | null {
  if (!raw || typeof raw !== 'object') return null;
  const mix: RodMix = {};
  for (const id of MATERIAL_IDS) {
    const n = (raw as Record<string, unknown>)[id];
    if (typeof n === 'number' && Number.isFinite(n) && n >= 1) mix[id] = Math.min(MAX_UNITS, Math.floor(n));
  }
  return Object.keys(mix).length ? mix : null;
}

function units(mix: RodMix): number {
  return MATERIAL_IDS.reduce((sum, id) => sum + (mix[id] ?? 0), 0);
}

export function rodRatings(mix: RodMix): RodRatings {
  const total = units(mix);
  if (total <= 0) return { fish: 0, shark: 0 };
  const size = SCRAP + (1 - SCRAP) * Math.min(1, total / ROD_FULL_UNITS);
  const average = (what: keyof RodRatings) =>
    MATERIAL_IDS.reduce((sum, id) => sum + ROD_MATERIALS[id][what] * (mix[id] ?? 0), 0) / total;
  return { fish: average('fish') * size, shark: average('shark') * size };
}

/** How far off (m) a bait draws sharks by its rod's shark rating alone. */
export function sharkReach(shark: number): number {
  return 20 + 35 * shark;
}

export function rodHandling(mix: RodMix): RodHandling {
  const { fish, shark } = rodRatings(mix);
  const forSharks = shark > fish;
  return {
    forSharks,
    biteWait: (1.2 - 0.7 * fish) * (forSharks ? SHARK_ROD_FISH_WAIT : 1),
    fishZone: 0.85 + 0.6 * fish,
    fishMisses: fish >= 0.7 ? 3 : 2,
    sharkZone: 0.7 + 0.8 * shark,
    sharkMisses: shark < 0.25 ? 1 : shark < 0.55 ? 2 : shark < 0.85 ? 3 : 4,
    sharkSweep: 0.8 + 0.6 * shark,
    sharkRange: sharkReach(shark) * (forSharks ? SHARK_ROD_REACH : 1),
    sharkHaul: 5 + 10 * shark,
  };
}

/** A rating as shown to the player: 0 to 10. */
export function rodScore(rating: number): number {
  return Math.round(rating * 10);
}

/** The materials of a rod, most used first (ties: palette order). */
export function rodMaterialsByUse(mix: RodMix): LabMaterialId[] {
  return MATERIAL_IDS.filter((id) => (mix[id] ?? 0) > 0).sort((a, b) => (mix[b] ?? 0) - (mix[a] ?? 0));
}
