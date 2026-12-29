/**
 * Creator Vault Liquidity — lets a creator top up their own vault from
 * their SWARM balance without buying tokens (which would inflate supply).
 *
 * Top-ups follow the vault layers: every contribution splits 40% Buyback
 * Reserve / 40% Stability Floor / 15% Creator Earnings / 5% Community Pool,
 * exactly like a purchase. SWARM moves into real vault custody,
 * with its layers recorded on the chain
 * for transparency.
 */

import { networkIso } from "@/lib/time/networkStamp";
import type { CreatorVault, SwarmTransaction } from "./types";
import {
  CREATOR_VAULT_BUYBACK_SHARE,
  CREATOR_VAULT_STABILITY_SHARE,
  CREATOR_VAULT_CREATOR_SHARE,
} from "./types";
import { getSwarmChain } from "./chain";
import { generateTransactionId } from "./crypto";
import { getCreatorVault, saveCreatorVault, computeTier } from "./creatorVault";
import { withCreatorMarketOperation } from "./creatorMarketOperation";

function round6(n: number) { return Math.round(n * 1_000_000) / 1_000_000; }
function nowIso() { return networkIso(); }

export interface VaultTopUpSplit {
  buyback: number;
  stability: number;
  creator: number;
  community: number;
}

/** Split a top-up amount across the four vault layers (40/40/15/5). */
export function splitTopUp(amount: number): VaultTopUpSplit {
  const buyback = round6(amount * CREATOR_VAULT_BUYBACK_SHARE);
  const stability = round6(amount * CREATOR_VAULT_STABILITY_SHARE);
  const creator = round6(amount * CREATOR_VAULT_CREATOR_SHARE);
  const community = round6(amount - buyback - stability - creator); // absorbs FP drift
  return { buyback, stability, creator, community };
}

/** The vault, or why this member can't add liquidity to it. */
export function takesLiquidityFrom(creatorId: string, vault: CreatorVault | null | undefined): CreatorVault {
  if (!vault) throw new Error("Vault not initialized");
  if (vault.creatorUserId !== creatorId) throw new Error("Only the creator can add liquidity");
  if (vault.closed) throw new Error("This market has been closed.");
  return vault;
}

/**
 * Add SWARM liquidity to a Creator Vault, split across all four layers.
 * Only the creator can top up their own vault (peer-owned, no custodian).
 */
export async function addVaultLiquidity(params: {
  creatorId: string;
  tokenId: string;
  amount: number;
}): Promise<{ vault: CreatorVault; split: VaultTopUpSplit }> {
  return withCreatorMarketOperation(params.tokenId, () => addVaultLiquidityUnlocked(params));
}

async function addVaultLiquidityUnlocked(params: {
  creatorId: string; tokenId: string; amount: number;
}): Promise<{ vault: CreatorVault; split: VaultTopUpSplit }> {
  const { creatorId, tokenId, amount } = params;
  if (!(amount > 0) || !Number.isFinite(amount)) throw new Error("Amount must be > 0");
  const { reconcileCreatorVaultUnlocked } = await import("./creatorVaultLedger");
  const vault = takesLiquidityFrom(creatorId, await reconcileCreatorVaultUnlocked(tokenId).catch(() => getCreatorVault(tokenId)));

  const { getSwarmBalance } = await import("./token");
  const bal = await getSwarmBalance(creatorId);
  if (bal < amount) throw new Error(`Insufficient SWARM. Have ${bal.toFixed(4)}, need ${amount.toFixed(4)}.`);

  const split = splitTopUp(amount);

  // Real custody: transfer the SWARM into the vault address and engrave the
  // layer split onto the vault's locked container coin. Nothing is burned.
  const { lockIntoCreatorVault, releaseFromCreatorVault } = await import("./creatorVaultCustody");
  await lockIntoCreatorVault({
    fromId: creatorId,
    tokenId,
    creatorUserId: creatorId,
    amount,
    split,
    reason: `Vault liquidity top-up (${tokenId})`,
  });
  if (split.community > 0) {
    await releaseFromCreatorVault({
      tokenId, creatorUserId: creatorId, toId: "community-pool",
      amount: split.community, layer: "community", reason: `Creator top-up community share (${tokenId})`,
    });
  }
  vault.buybackReserve = round6(vault.buybackReserve + split.buyback);
  vault.stabilityFloor = round6(vault.stabilityFloor + split.stability);
  vault.creatorEarnings = round6(vault.creatorEarnings + split.creator);
  vault.communityContributed = round6(vault.communityContributed + split.community);
  vault.communityForwarded = round6((vault.communityForwarded ?? 0) + split.community);
  vault.totalDeposited = round6(vault.totalDeposited + amount);
  vault.currentTier = computeTier(vault);
  await saveCreatorVault(vault);

  const chain = getSwarmChain();
  const tx: SwarmTransaction = {
    id: generateTransactionId(),
    type: "creator_token_buy",
    from: creatorId,
    to: creatorId,
    amount,
    timestamp: nowIso(),
    signature: "",
    publicKey: creatorId,
    nonce: Date.now(),
    fee: 0,
    meta: { tokenId, liquidityTopUp: true, split, communityForwarded: split.community, marketVaultFunding: "creator-top-up" },
  };
  const { recordEntry } = await import("./memberSignature");
  await recordEntry(chain, tx);
  // Shares of earlier deposits that older versions left in the vault go along.
  const { passOnCommunityShare } = await import("./creatorVaultLedger");
  const earlier = await passOnCommunityShare(tokenId, creatorId);
  if (earlier > 0) {
    vault.communityForwarded = round6((vault.communityForwarded ?? 0) + earlier);
    await saveCreatorVault(vault);
  }
  const { derivePoolFromChain } = await import("./storage");
  await derivePoolFromChain();

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("creator-vault-update", { detail: { tokenId } }));
  }
  return { vault, split };
}

/** @deprecated Use addVaultLiquidity — top-ups split across all vault layers. */
export const addBuybackLiquidity = async (params: {
  creatorId: string;
  tokenId: string;
  amount: number;
}): Promise<CreatorVault> => (await addVaultLiquidity(params)).vault;

// Re-export helper so callers don't need to reach through creatorVault module.
export { getCreatorVault } from "./creatorVault";
