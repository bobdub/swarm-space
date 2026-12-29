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

export async function provenHolding(member: string, tokenId: string, heldHere: number): Promise<number> {
  const { getSwarmChain } = await import("./chain");
  const chain = getSwarmChain();
  await chain.whenReady();
  const ledger = [...chain.getChain().flatMap((b) => b.transactions ?? []), ...chain.getPendingTransactions()];
  const market = creatorMarketOf(ledger, tokenId);
  if (!proofRequiredNow() && !market.openingUnpaid) return heldHere;
  return Math.min(heldHere, Math.floor(market.held(member) * 1e6 + 1e-6) / 1e6);
}
