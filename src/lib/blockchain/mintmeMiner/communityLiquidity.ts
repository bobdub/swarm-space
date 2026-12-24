/**
 * MINTME in the community vault, counted as Market Vault liquidity. It is read
 * from the MintMe chain, so every device sees the same figure and nobody holds
 * or needs a key. What earlier community rounds already credited to members is
 * theirs and is left out.
 */
import type { SwarmTransaction } from "../types";
import { communityPayouts } from "./communityPayout";
import { getMintMeCommunityVaultAddress } from "./communityCustody";

const CONFIRMATIONS = 12;

export function communityLiquidityUnits(vaultUnits: bigint, transactions: readonly SwarmTransaction[]): bigint {
  const owed = communityPayouts(transactions).reduce((sum, p) => sum + p.perPeerUnits * BigInt(p.recipients.length), 0n);
  return vaultUnits > owed ? vaultUnits - owed : 0n;
}

export async function getCommunityMintMeLiquidity(): Promise<number> {
  const vault = getMintMeCommunityVaultAddress();
  if (!vault) return 0;
  const [{ getSwarmChain }, { mintMeFallbackProvider }, { mintMeAmount }] = await Promise.all([
    import("../chain"), import("../wallets/mintmeRpc"), import("../wallets/nativeMintmeLedger"),
  ]);
  const chain = getSwarmChain();
  await chain.whenReady();
  const provider = mintMeFallbackProvider();
  try {
    const height = await provider.getBlockNumber();
    const held = await provider.getBalance(vault, Math.max(0, height - CONFIRMATIONS));
    return mintMeAmount(communityLiquidityUnits(held, chain.getChain().flatMap((block) => block.transactions ?? [])));
  } finally { provider.destroy(); }
}
