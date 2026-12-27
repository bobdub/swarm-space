/**
 * bartenderTip — a bartender's 2% (Game pick).
 *
 * When a player buys a drink while a villager is really standing behind the
 * counter, 2% of the price goes to that villager and the rest to the Market
 * Vault as always. The player pays the menu price either way. Villagers have
 * no wallets: a tip is an ordinary signed SWARM transfer into the community
 * chest they all share, marked with the bartender's name, and what a villager
 * has earned is counted from those marks. With nobody at the counter there is
 * no tip.
 *
 * Villagers buying from one of their own pay out of that same chest, so they
 * don't tip: they get 2% off (`villageTab.ts`).
 */
import { getEarthPoseTime } from '@/lib/brain/earth';
import { getBuilderRenderMode } from '@/lib/brain/builderRenderModeStore';
import { listNpcs } from '@/lib/brain/npc/npcRegistry';
import { CRATE_LIFT } from '@/lib/brain/npc/villagePub';
import { pubNow, villagePlan } from '@/lib/brain/npc/villageSchedule';
import type { SwarmBlock, SwarmTransaction } from '@/lib/blockchain/types';
import { networkIso } from '@/lib/time/networkStamp';
import { VILLAGE_CHEST_ADDRESS } from '@/lib/world/tradingStand/villageChest';

/** The bartender's share of a player's order, and what a villager saves at the bar. */
export const BARTENDER_SHARE = 0.02;

/** A pace (m/s) no walk takes any time at: `villagePlan` then gives the place itself. */
const AT_ONCE = 1e6;

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** The villager serving at the counter right now, or null: nobody on duty, still on the way, or gone to eat. */
export function servingBartender(seconds = getEarthPoseTime()): string | null {
  if (getBuilderRenderMode() !== 'game') return null;
  const npc = listNpcs().find((n) => {
    if (!n.atPub || n.up !== CRATE_LIFT.bar || pubNow(n, seconds)?.role.kind !== 'bartender') return false;
    // The routine can be ahead of the villager (a clock put right, someone in the way): it serves once it stands there itself.
    const counter = villagePlan(n, seconds, AT_ONCE);
    return Math.hypot(counter.tx - n.tx, counter.tz - n.tz) <= 1;
  });
  return npc?.name ?? null;
}

/** How an order of `cost` is shared out: `tip` to the bartender, `vault` to the Market Vault. */
export function shareOrder(cost: number, bartender: string | null): { tip: number; vault: number } {
  const tip = bartender ? round6(cost * BARTENDER_SHARE) : 0;
  return { tip, vault: round6(cost - tip) };
}

/** Put the tip on the ledger, signed by the player who bought the drink. */
export async function payTip(userId: string, bartender: string, amount: number): Promise<void> {
  const [{ getSwarmChain }, { generateTransactionId }, { recordEntry }] = await Promise.all([
    import('@/lib/blockchain/chain'), import('@/lib/blockchain/crypto'), import('@/lib/blockchain/memberSignature'),
  ]);
  await recordEntry(getSwarmChain(), {
    id: generateTransactionId(), type: 'token_transfer', from: userId, to: VILLAGE_CHEST_ADDRESS, amount,
    timestamp: networkIso(), signature: '', publicKey: '', nonce: Date.now(), fee: 0,
    meta: { barTip: bartender },
  });
}

interface Ledger { getChain(): SwarmBlock[]; getPendingTransactions(): SwarmTransaction[] }

/** SWARM each villager has earned in tips, by name. An entry both mined and pending counts once. */
export function tipsEarned(ledger: Ledger): Map<string, number> {
  const out = new Map<string, number>();
  const seen = new Set<string>();
  const add = (tx: SwarmTransaction) => {
    const name = tx?.meta?.barTip;
    if (typeof name !== 'string' || !name || tx.type !== 'token_transfer' || tx.to !== VILLAGE_CHEST_ADDRESS || seen.has(tx.id)) return;
    const amount = Number(tx.amount);
    if (!(amount > 0)) return;
    seen.add(tx.id);
    out.set(name, round6((out.get(name) ?? 0) + amount));
  };
  for (const block of ledger.getChain()) for (const tx of block.transactions ?? []) add(tx);
  for (const tx of ledger.getPendingTransactions()) add(tx);
  return out;
}
