/**
 * playerHarvest — the one place a harvest by the local player lands.
 *
 * Every player gather (water, fruit, honey, loose stone and sticks, felled
 * tree drops, hens, fish) goes through `recordPlayerHarvest`, which:
 *   1. adds the atoms to the player's harvested inventory (Gathered tally),
 *   2. credits a `labour:<userId>` coin.fill so the player earns labour
 *      for harvesting just as NPCs do for their work, and
 *   3. journals the harvest so the coin engraving writer can engrave it
 *      onto the player's open coin.
 *
 * A gather in offline play (`playMode.ts`) lands in the offline bag and
 * earns no labour and no engraving: labour coins and engravings sync to the
 * mesh, and offline gathers stay local.
 *
 * NPC harvests do not come through here: NPC yield goes to the NPC's own
 * stores and is credited to `labour:<npcId>` by coin.bus.
 */
import { recordHarvestForResource } from '@/lib/remix/harvestedInventory';
import { journalHarvest } from '@/lib/remix/harvestJournal';
import { emitScaffold } from '@/lib/uqrc/scaffoldBus';
import { getCurrentUser } from '@/lib/auth';
import { currentHarvestOrigin } from './playMode';

/** Labour credited per unit harvested; on the same scale as NPC verbs in coin.bus. */
export const HARVEST_LABOUR_PER_UNIT: Record<string, number> = {
  wood: 0.04,
  stone: 0.05,
  water: 0.01,
  fibre: 0.03,
  food: 0.04,
  animal: 0.05,
  honey: 0.04,
  gem: 0.08,
  egg: 0.04,
  fish: 0.04,
  shark: 0.2,
  chicken: 0.12,
  dirt: 0.03,
  clay: 0.05,
  gold: 0.25,
  salt: 0.03,
  obsidian: 0.05,
  firegem: 0.25,
  copper: 0.05,
  jade: 0.25,
  icecrystal: 0.05,
  silver: 0.25,
};

const listeners = new Set<(kind: string, qty: number) => void>();

/** Told of every gather by the local player, online or offline. Returns the unsubscribe. */
export function onPlayerHarvest(fn: (kind: string, qty: number) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function localUserId(): string | null {
  try { return getCurrentUser()?.id ?? null; } catch { return null; }
}

export function recordPlayerHarvest(kind: string, qty: number, userId: string | null = localUserId()): void {
  if (!Number.isFinite(qty) || qty <= 0) return;
  const origin = currentHarvestOrigin();
  recordHarvestForResource(kind, qty, origin);
  for (const fn of listeners) {
    try { fn(kind, qty); } catch (err) { console.warn('[playerHarvest] listener failed', err); }
  }
  if (!userId || origin === 'offline') return;
  const perUnit = HARVEST_LABOUR_PER_UNIT[kind];
  if (perUnit) {
    try {
      emitScaffold({
        domain: 'coin',
        type: 'fill',
        coinId: `labour:${userId}`,
        ownerId: userId,
        delta: Math.min(1, perUnit * qty),
      });
    } catch (err) { console.warn('[playerHarvest] labour credit failed', err); }
  }
  void journalHarvest(userId, kind, qty).catch(() => { /* engraving catches up next harvest */ });
}
