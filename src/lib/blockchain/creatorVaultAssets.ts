/**
 * Creator Vault inflows of game credits. Every other asset goes in through
 * `addLiquidityWith` (creatorMarketAssets.ts), which swaps it for SWARM.
 *
 * Safe holders are only the native wallet and the Coin Vault:
 *  - Refused inflows never leave the sender's native wallet (the "refund"
 *    is that nothing moves).
 *  - Credits are taken from the sender and staged on the vault record. Every
 *    full 100 wraps into 1 SWARM through the existing pool-backed credit wrap
 *    (paid from the reward pool, same as wallet wraps) straight into vault
 *    custody, then splits 40/40/15/5. Below 100 — or when the pool cannot
 *    cover a wrap — credits stay staged and add no liquid value.
 */
import { networkIso } from "@/lib/time/networkStamp";
import type { CreatorVault } from "./types";
import { CREDIT_TO_SWARM_RATIO } from "./types";
import { evaluateVaultInflow, type VaultInflowAsset } from "./creatorVaultInflow";
import { creatorVaultAddress, ensureCreatorVaultCoin } from "./creatorVaultCustody";
import { withCreatorMarketOperation } from "./creatorMarketOperation";
import { put } from "../store";

export type StagedVault = CreatorVault & { stagedCredits?: number };

function round6(n: number) { return Math.round(n * 1_000_000) / 1_000_000; }
const nowIso = () => networkIso();

export interface VaultAssetResult {
  action: "accept" | "hold";
  liquidSwarm: number;
  stagedCredits: number;
  message: string;
}

export async function depositAssetToCreatorVault(params: {
  fromId: string;
  tokenId: string;
  asset: Extract<VaultInflowAsset, { kind: "credits" }>;
  amount: number;
}): Promise<VaultAssetResult> {
  return withCreatorMarketOperation(params.tokenId, () => depositUnlocked(params));
}

async function depositUnlocked(params: {
  fromId: string; tokenId: string; asset: Extract<VaultInflowAsset, { kind: "credits" }>; amount: number;
}): Promise<VaultAssetResult> {
  const { fromId, tokenId, asset, amount } = params;
  const { getCreatorVault, saveCreatorVault, computeTier } = await import("./creatorVault");
  const vault = (await getCreatorVault(tokenId)) as StagedVault | null;
  if (!vault) throw new Error("Vault not initialized");
  if (vault.closed) throw new Error("This market has been closed.");
  const vaultAddress = creatorVaultAddress(tokenId);
  const decision = evaluateVaultInflow({ stagedCredits: vault.stagedCredits ?? 0 }, asset, amount);
  if (decision.action === "refund") throw new Error(`Refused — stays in your wallet: ${decision.reason}`);

  // Credits: take from the sender, stage on the vault.
  const { deductCredits } = await import("../credits");
  await deductCredits(fromId, amount, `Credits held in Creator Vault ${tokenId}`);
  let staged = round6((vault.stagedCredits ?? 0) + amount);
  let wraps = Math.floor(staged / CREDIT_TO_SWARM_RATIO);
  let liquid = 0;
  if (wraps > 0) {
    const { assertRoomForCredits, getMinedPoolBalance, releaseMinedPoolSwarm } = await import("./creditWrapping");
    wraps = Math.min(wraps, Math.floor(await getMinedPoolBalance()));
    // Past the day's limit the Credits stay staged, and wrap with a later deposit.
    if (wraps > 0) await assertRoomForCredits(wraps).catch(() => { wraps = 0; });
    if (wraps > 0) {
      // Saved as staged first: a release that fails, or a tab that closes, leaves them in the vault to wrap later.
      await saveCreatorVault({ ...vault, stagedCredits: staged } as StagedVault);
      const wrapId = `credit-wrap:${crypto.randomUUID()}`;
      try {
        await releaseMinedPoolSwarm({ to: vaultAddress, amount: wraps, creditsLocked: wraps * CREDIT_TO_SWARM_RATIO, transactionId: wrapId, reason: `Wrapped ${wraps * CREDIT_TO_SWARM_RATIO} vault credits → ${wraps} SWARM` });
      } catch (error) {
        const { getSwarmChain } = await import("./chain");
        if (!getSwarmChain().hasTransaction(wrapId)) { console.warn("[CreatorVault] Credits stay staged:", error); wraps = 0; }
      }
    }
    if (wraps > 0) {
      const { splitTopUp } = await import("./creatorVaultLiquidity");
      const split = splitTopUp(wraps);
      vault.buybackReserve = round6(vault.buybackReserve + split.buyback);
      vault.stabilityFloor = round6(vault.stabilityFloor + split.stability);
      vault.creatorEarnings = round6(vault.creatorEarnings + split.creator);
      vault.communityContributed = round6(vault.communityContributed + split.community);
      vault.totalDeposited = round6(vault.totalDeposited + wraps);
      vault.currentTier = computeTier(vault);
      const { passOnCommunityShare } = await import("./creatorVaultLedger");
      vault.communityForwarded = round6((vault.communityForwarded ?? 0) + await passOnCommunityShare(tokenId, vault.creatorUserId, { fromPool: split.community }));
      staged = round6(staged - wraps * CREDIT_TO_SWARM_RATIO);
      liquid = wraps;
      const coin = await ensureCreatorVaultCoin(tokenId, vault.creatorUserId);
      coin.custodyChain = [...(coin.custodyChain ?? []), { at: nowIso(), from: "community-pool", to: vaultAddress, reason: `Wrapped ${wraps * CREDIT_TO_SWARM_RATIO} credits → ${wraps} SWARM (40/40/15/5)` }];
      await put("swarmCoins", coin);
    }
  }
  vault.stagedCredits = staged;
  await saveCreatorVault(vault);
  window?.dispatchEvent?.(new CustomEvent("creator-vault-update", { detail: { tokenId } }));
  return {
    action: liquid > 0 ? "accept" : "hold", liquidSwarm: liquid, stagedCredits: staged,
    message: liquid > 0
      ? `${liquid} SWARM wrapped into the vault layers; ${staged} credits held`
      : `${staged} / ${CREDIT_TO_SWARM_RATIO} credits held — not liquid until they can wrap`,
  };
}
