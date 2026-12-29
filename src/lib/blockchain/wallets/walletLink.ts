/**
 * Every entry this device's ledger holds, mined or waiting, oldest first.
 *
 * MetaMask wallet linking lived here once. Its `wallet_link` entries stay on
 * the chain as history; nothing writes them any more.
 */
import { getSwarmChain } from "../chain";
import type { SwarmTransaction } from "../types";

export function _allTransactionsForExternalLedger(): SwarmTransaction[] {
  const chain = getSwarmChain();
  const out: SwarmTransaction[] = [];
  for (const block of chain.getChain()) {
    for (const tx of block.transactions ?? []) out.push(tx);
  }
  for (const tx of chain.getPendingTransactions()) out.push(tx);
  return out.sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
  );
}
