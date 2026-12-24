/**
 * MINTME in the community vault on MintMe, counted as Market Vault liquidity.
 * Every device reads the same balance from the MintMe chain. The vault has no
 * key, so these coins never leave it: the Market Vault sells them as SWARM
 * wallet balances backed by the coins that stay there. What earlier community
 * rounds already credited to members is theirs and is left out.
 */
import type { SwarmTransaction } from "../types";
import { communityPayouts } from "./communityPayout";
import { getMintMeCommunityVaultAddress } from "./communityCustody";

const CONFIRMATIONS = 12;
const READ_TIMEOUT_MS = 10_000;
const RETRY_MS = 60_000;

export function communityLiquidityUnits(vaultUnits: bigint, transactions: readonly SwarmTransaction[]): bigint {
  const owed = communityPayouts(transactions).reduce((sum, p) => sum + p.perPeerUnits * BigInt(p.recipients.length), 0n);
  return vaultUnits > owed ? vaultUnits - owed : 0n;
}

async function readVaultUnits(confirmations: number): Promise<bigint> {
  const vault = getMintMeCommunityVaultAddress();
  if (!vault) return 0n;
  const { mintMeFallbackProvider } = await import("../wallets/mintmeRpc");
  const provider = mintMeFallbackProvider();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      provider.getBlockNumber().then((height) => provider.getBalance(vault, Math.max(0, height - confirmations))),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("MintMe did not answer")), READ_TIMEOUT_MS); }),
    ]);
  } finally { clearTimeout(timer); provider.destroy(); }
}

/** MINTME the community vault adds to the Market Vault, in units. */
export async function getCommunityMintMeUnits(ledger: readonly SwarmTransaction[]): Promise<bigint> {
  return communityLiquidityUnits(await readVaultUnits(CONFIRMATIONS), ledger);
}

let known = 0n;
let failedAt = 0;

/**
 * Check a sale drawn from the community vault. Nobody can spend from that vault,
 * so its balance only grows: a covered sale stays covered, and the largest
 * balance seen is reused. While MintMe can't be reached the sale is let through,
 * because refusing a block other peers accepted would split the chain.
 */
export async function communityVaultCovers(ledger: readonly SwarmTransaction[], covers: (units: bigint) => boolean): Promise<boolean> {
  if (covers(communityLiquidityUnits(known, ledger))) return true;
  if (Date.now() - failedAt < RETRY_MS) return true;
  try {
    const units = await readVaultUnits(0);
    if (units > known) known = units;
  } catch { failedAt = Date.now(); return true; }
  return covers(communityLiquidityUnits(known, ledger));
}
