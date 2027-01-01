/**
 * wetWork — the single point of contact between NPCs and the world.
 *
 * Called from npcTickScheduler when an NPC actually reaches a resource
 * site. Mutates inventory, depletes the site, and emits both a
 * `world.mutation` (so labour ledger / scaffold health react) and an
 * `npc.decision` is left to the scheduler.
 *
 * NPC yield goes into the NPC's own stores only. It used to be added to
 * the local player's harvested inventory too, which made the player's
 * Gathered counts climb on their own (and differently on every device
 * running the village), so they never matched what the player harvested.
 *
 * Tools an NPC picked up (see npc/npcTools) make the same work go
 * further: an axe fells 2 wood, a knife dresses 2 food from every
 * catch, a bucket carries 2 water, a fishing rod lands 2 food, a sickle
 * cuts 2 grass and picks 2 vegetables. Only the NPC's own stores grow; the
 * labour weight sent to the ledger is unchanged, so payouts stay as they
 * were.
 *
 * No direct field writes; no Math.random in branching (deterministic
 * skill gate via npcSkills).
 */
import { emitWorldMutation } from './world.bus';
import { harvestSite, type ResourceSite } from './baseResources';
import { deposit, consume, getInventory, type InventoryKind } from '@/lib/brain/npc/npcChemistry';
import type { StationId } from '@/lib/brain/npc/villageCraftYard';
import type { Npc, NpcDrive } from '@/lib/brain/npc/npcTypes';
import type { NpcToolKind } from '@/lib/brain/npc/npcTools';

export interface WetWorkOutcome {
  ok: boolean;
  /** Verb that actually fired (may differ from intent on failure). */
  verb: NpcDrive;
  /** Yield collected this tick, if any. */
  gained?: { kind: 'water' | 'food' | 'wood' | RawKind | CraftedKind; qty: number };
  /** The owned tool kind that did the work, if one did. */
  usedTool?: NpcToolKind;
}

/** Raw stock crafters gather from the world. */
export type RawKind = 'rock' | 'clay' | 'dirt' | 'fiber';
/** Home-building materials made from it at the craft yard. */
export type CraftedKind = 'stone' | 'bricks' | 'thatch' | 'planks';

const NO_TOOLS: ReadonlySet<NpcToolKind> = new Set();

/**
 * Apply one interaction between `npc` and `site` for the chosen drive.
 * Returns ok=true only when the interaction landed (yield was available
 * and the verb made sense for the site kind).
 */
export function interact(
  npc: Npc,
  drive: NpcDrive,
  site: ResourceSite,
  tools: ReadonlySet<NpcToolKind> = NO_TOOLS,
): WetWorkOutcome {
  const huntSkill = npc.skills?.['hunt'] ?? 0.5;

  // Eat is a consumption verb — site is irrelevant beyond proximity.
  if (drive === 'eat') {
    const ok = consume(npc.id, 'food', 1);
    return { ok, verb: 'eat' };
  }

  if (site.kind === 'water' && (drive === 'drink' || drive === 'fish')) {
    if (!harvestSite(site.id)) return { ok: false, verb: drive };
    if (drive === 'drink') {
      const bucket = tools.has('carry');
      const qty = bucket ? 2 : 1;
      deposit(npc.id, 'water', qty);
      emit(npc.id, site, 0.4, 0.2, 1.0);
      return { ok: true, verb: 'drink', gained: { kind: 'water', qty }, ...(bucket ? { usedTool: 'carry' as const } : {}) };
    }
    const rod = tools.has('fish');
    const qty = rod ? 2 : 1;
    deposit(npc.id, 'food', qty);
    emit(npc.id, site, 0.5, 0.5, 1.2);
    return { ok: true, verb: 'fish', gained: { kind: 'food', qty }, ...(rod ? { usedTool: 'fish' as const } : {}) };
  }

  if (drive === 'craft') return craft(npc, site, tools);

  if (site.kind === 'wood' && drive === 'gather') {
    if (!harvestSite(site.id)) return { ok: false, verb: drive };
    const axe = tools.has('chop');
    const qty = axe ? 2 : 1;
    deposit(npc.id, 'wood', qty);
    emit(npc.id, site, 0.8, 0.6, 1.4);
    return { ok: true, verb: drive, gained: { kind: 'wood', qty }, ...(axe ? { usedTool: 'chop' as const } : {}) };
  }

  if (site.kind === 'animal' && drive === 'hunt') {
    // Skill gate — low-skill hunters miss occasionally, but deterministically:
    // we still attempt the harvest, but yield is halved at skill < 0.4.
    if (!harvestSite(site.id)) return { ok: false, verb: 'hunt' };
    const knife = tools.has('whittle');
    const skilledQty = huntSkill < 0.4 ? 1 : 2;
    // A knife dresses the full catch even for a clumsy hunter. Labour
    // follows the skill-based catch, so the knife never changes payouts.
    const qty = knife ? 2 : skilledQty;
    deposit(npc.id, 'food', qty);
    emit(npc.id, site, 1.0, 0.9, 1.6 * skilledQty);
    return { ok: true, verb: 'hunt', gained: { kind: 'food', qty }, ...(knife ? { usedTool: 'whittle' as const } : {}) };
  }

  return { ok: false, verb: drive };
}

/** What gathering for crafting at each site yields, and the tool that doubles it. */
const GATHERED: Partial<Record<ResourceSite['kind'], { kind: RawKind; tools: readonly NpcToolKind[] }>> = {
  stone: { kind: 'rock', tools: ['mine'] },             // broken off a boulder with a pick
  fiber: { kind: 'fiber', tools: ['reap', 'whittle'] }, // grass cut with a sickle or a knife
};

/**
 * Crafting makes home-building materials, not tools (villagers already
 * get tools by picking up ones left lying around). By day a crafter
 * gathers raw stock from the world: rock from one of the biome's
 * boulders, fiber from the grass, clay and dirt dug beside its own home
 * (`digClay`). At a craft-yard station that stock becomes something to
 * build with (`stationWork`).
 */
function craft(npc: Npc, site: ResourceSite, tools: ReadonlySet<NpcToolKind>): WetWorkOutcome {
  const got = GATHERED[site.kind];
  if (!got) return { ok: false, verb: 'craft' };
  if (!harvestSite(site.id)) return { ok: false, verb: 'craft' };
  const withTool = got.tools.find((t) => tools.has(t));
  const qty = withTool ? 2 : 1;
  deposit(npc.id, got.kind, qty);
  emit(npc.id, site, 0.8, 0.6, 1.4);
  return { ok: true, verb: 'craft', gained: { kind: got.kind, qty }, ...(withTool ? { usedTool: withTool } : {}) };
}

/**
 * Dig clay and dirt beside the villager's home (twice as much with a
 * shovel). The yard has no shared site to run dry.
 */
export function digClay(npc: Npc, tools: ReadonlySet<NpcToolKind> = NO_TOOLS): WetWorkOutcome {
  const withTool = tools.has('dig');
  const qty = withTool ? 2 : 1;
  deposit(npc.id, 'clay', qty);
  deposit(npc.id, 'dirt', qty);
  emitWorldMutation({ actorId: npc.id, targetKey: `dig:${npc.name}`, effectiveCut: 0.6, resistance: 0.5, laborWeight: 1.2 });
  return { ok: true, verb: 'craft', gained: { kind: 'clay', qty }, ...(withTool ? { usedTool: 'dig' as const } : {}) };
}

/**
 * One piece of work in the villager's own garden (`villageGarden.ts`):
 * picking ripe vegetables brings in food, tending only keeps them growing.
 */
export function gardenWork(npc: Npc, picking: boolean, tools: ReadonlySet<NpcToolKind> = NO_TOOLS): WetWorkOutcome {
  const sickle = tools.has('reap');
  const qty = sickle ? 2 : 1;
  if (picking) deposit(npc.id, 'food', qty);
  emitWorldMutation({ actorId: npc.id, targetKey: `garden:${npc.name}`, effectiveCut: 0.4, resistance: 0.3, laborWeight: 1.0 });
  return { ok: true, verb: 'grow', ...(picking ? { gained: { kind: 'food' as const, qty }, ...(sickle ? { usedTool: 'reap' as const } : {}) } : {}) };
}

/** What one piece of work at each craft-yard station uses and makes. */
export const STATION_RECIPES: Record<StationId, { uses: Partial<Record<RawKind | 'wood', number>>; makes: CraftedKind }> = {
  sawpit: { uses: { wood: 2 }, makes: 'planks' },
  stonecutter: { uses: { rock: 1 }, makes: 'stone' },
  brickworks: { uses: { clay: 1, dirt: 1 }, makes: 'bricks' },
  thatcher: { uses: { fiber: 2 }, makes: 'thatch' },
};

/**
 * One piece of work at a craft-yard station: turn raw stock from the
 * villager's stores into one unit of the station's material. ok=false
 * when the villager has nothing there to work.
 */
export function stationWork(npc: Npc, id: StationId): WetWorkOutcome {
  const recipe = STATION_RECIPES[id];
  const inv = getInventory(npc.id);
  const uses = Object.entries(recipe.uses) as Array<[InventoryKind, number]>;
  if (uses.some(([k, n]) => inv[k] < n)) return { ok: false, verb: 'craft' };
  for (const [k, n] of uses) consume(npc.id, k, n);
  deposit(npc.id, recipe.makes, 1);
  emitWorldMutation({ actorId: npc.id, targetKey: `station:${id}`, effectiveCut: 0.5, resistance: 0.4, laborWeight: 1.0 });
  return { ok: true, verb: 'craft', gained: { kind: recipe.makes, qty: 1 } };
}

function emit(
  actorId: string,
  site: ResourceSite,
  cut: number,
  resistance: number,
  laborWeight: number,
): void {
  emitWorldMutation({
    actorId,
    targetKey: site.id,
    effectiveCut: cut,
    resistance,
    laborWeight,
  });
}
