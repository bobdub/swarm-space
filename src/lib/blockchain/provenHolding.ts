/**
 * Creator tokens this device may sell. From the entry-proof fork on, peers pay
 * only for tokens the ledger can account for, so a quote uses the smaller of
 * that and what is held here, before anything is taken. Where the opening price
 * never reached the vault the same holds at once: the opening tokens back
 * nothing, and selling them would pay out other holders' SWARM.
 */
import { networkNow } from "@/lib/time/networkClock";
import { creatorMarketOf } from "./creatorMarketLedger";
import { blockRequiresProof } from "./issuance";

/** Whether a block mined now must prove every entry. */
export const proofRequiredNow = (): boolean => blockRequiresProof({ timestamp: new Date(networkNow()).toISOString() });

/** Every entry this device knows of, waiting ones included. */
export async function ledgerNow() {
  const { getSwarmChain } = await import("./chain");
  const chain = getSwarmChain();
  await chain.whenReady();
  return [...chain.getChain().flatMap((b) => b.transactions ?? []), ...chain.getPendingTransactions()];
}

const marketNow = async (tokenId: string) => creatorMarketOf(await ledgerNow(), tokenId);

export async function provenHolding(member: string, tokenId: string, heldHere: number): Promise<number> {
  const market = await marketNow(tokenId);
  if (!proofRequiredNow() && !market.openingUnpaid) return heldHere;
  return Math.min(heldHere, Math.floor(market.held(member) * 1e6 + 1e-6) / 1e6);
}

/**
 * What to show as a member's holding. A purchase is counted at the price its
 * payment meets on the ledger, so when another trade came first it is a little
 * less than this device wrote down. Opening tokens that can't be sold yet are theirs too.
 */
export async function shownHolding(member: string, tokenId: string, heldHere: number): Promise<number> {
  if (!proofRequiredNow() || !(heldHere > 0)) return heldHere;
  const market = await marketNow(tokenId);
  return market.creator ? Math.min(heldHere, market.held(member) + market.waiting(member)) : heldHere;
}
