/**
 * What the village's community chest may pay out, checked by every peer from
 * the ledger alone (`payoutRules.ts`).
 *
 * The chest is the vault of the village's Trading Stand (`villageStand.ts`).
 * What the villagers spend, on drinks and arcade games or as a gift, goes to
 * the Market Vault like a player's does, so that is the only account a spend
 * may pay: nobody can carry the chest off. Any member's device may write a
 * spend, so each purpose is paid once in a stretch of three hours (a village
 * day is a little longer) and takes at most half of what the chest holds.
 */
import type { SwarmTransaction } from '@/lib/blockchain/types';
import { COMMUNITY_POOL, VAULT_CREDITS_CURRENCY } from '@/lib/blockchain/poolLedger';
import { STAND_ADDRESS_PREFIX, standTotalsOf } from './standTotals';

/** Ledger account of the chest. No player's stand can have it: theirs start `stand:`. */
export const VILLAGE_CHEST_ADDRESS = `${STAND_ADDRESS_PREFIX}village`;

/** A drink at the bar, a round for the table, games in the arcade, a gift to the vault. */
export const CHEST_PURPOSES = ['bar', 'drinks', 'arcade', 'gift'] as const;
export type ChestPurpose = (typeof CHEST_PURPOSES)[number];

/** Most of the chest one spend may take. */
export const CHEST_SPEND_SHARE = 0.5;
const SLOT_MS = 3 * 60 * 60 * 1000;
/** The stretch of three hours (since 1970) a moment falls in. */
export const chestSlot = (ms: number): number => Math.floor(ms / SLOT_MS);

/** The id every device gives one spend, so the ledger holds it once. */
export const chestSpendId = (purpose: ChestPurpose, slot: number): string => `village-${purpose}-${slot}`;

/** The marks a spend carries. The Market Vault counts what comes in by the first two. */
export const chestSpendMeta = (purpose: ChestPurpose, slot: number) => ({
  marketVault: true, direction: 'vault-sell', villageSpend: purpose, slot, operationId: chestSpendId(purpose, slot),
});

export function chestSpendStands(tx: SwarmTransaction, c: { ledger: readonly SwarmTransaction[]; balance: number; at: number }): boolean {
  if (tx.to !== COMMUNITY_POOL) return false;
  const m = tx.meta ?? {};
  const slot = Number(m.slot);
  const age = chestSlot(c.at) - slot;
  if (m.marketVault !== true || m.direction !== 'vault-sell' || !Number.isInteger(slot) || age < 0 || age > 1) return false;
  if (!CHEST_PURPOSES.includes(m.villageSpend as ChestPurpose)) return false;
  if (c.ledger.some((t) => t.from === tx.from && t.meta?.villageSpend === m.villageSpend && Number(t.meta?.slot) === slot)) return false;
  let held = 0;
  if (tx.type === 'token_transfer') held = c.balance;
  else if (tx.type === 'custom_token_transfer' && m.currency === VAULT_CREDITS_CURRENCY) held = standTotalsOf(c.ledger, tx.from).credits;
  return Number(tx.amount) <= held * CHEST_SPEND_SHARE + 1e-6;
}
