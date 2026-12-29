/** ETH held on the SWARM ledger. The MetaMask deposits it once recorded still count. */
import { _allTransactionsForExternalLedger as allTransactions } from "../wallets/walletLink";
import { ethAmount, nativeEthBalanceUnits } from "../wallets/nativeEth";

export const ETH = "ETH";
const round8 = (n: number) => Math.round(n * 1e8) / 1e8;

/** ETH recorded on the SWARM ledger: legacy MetaMask records plus native custody. */
export function getChainEthBalance(swarmId: string): number {
  if (!swarmId) return 0;
  let total = 0;
  for (const tx of allTransactions()) {
    const meta = (tx.meta ?? {}) as Record<string, unknown>;
    // Native ETH custody (cold-key deposits) is counted separately, with tips, by nativeEth.
    if (meta.currency !== ETH || meta.custody !== undefined) continue;
    if (tx.type === "external_deposit" && tx.to === swarmId) total += Number(tx.amount ?? 0);
    else if (tx.type === "external_withdraw" && tx.from === swarmId) total -= Number(tx.amount ?? 0);
  }
  // Plus ETH deposited to the cold-key receiving address, net of tips and withdrawals.
  total += ethAmount(nativeEthBalanceUnits(allTransactions(), swarmId));
  return Math.max(0, round8(total));
}
