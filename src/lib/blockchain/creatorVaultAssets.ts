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

export type StagedVault = CreatorVault & {
  stagedCredits?: number;
  /** A release for some of those Credits that was started. They stay staged until it is known to be queued. */
  wrapping?: { id: string; swarm: number };
};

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
  const { getCreatorVault, saveCreatorVault } = await import("./creatorVault");
  const vault = (await getCreatorVault(tokenId)) as StagedVault | null;
  if (!vault) throw new Error("Vault not initialized");
  if (vault.closed) throw new Error("This market has been closed.");
  const decision = evaluateVaultInflow({ stagedCredits: vault.stagedCredits ?? 0 }, asset, amount);
  if (decision.action === "refund") throw new Error(`Refused — stays in your wallet: ${decision.reason}`);

  // Credits: take from the sender, stage on the vault.
  const { deductCredits } = await import("../credits");
  await deductCredits(fromId, amount, `Credits held in Creator Vault ${tokenId}`);
  await saveCreatorVault({ ...vault, stagedCredits: round6((vault.stagedCredits ?? 0) + amount) } as StagedVault);
  // One cut short earlier is finished first, under its own id, so its Credits can't be wrapped again.
  let liquid = vault.wrapping ? await finishWrap(tokenId) : 0;
  let now = (await getCreatorVault(tokenId)) as StagedVault;
  let wraps = now.wrapping ? 0 : Math.floor((now.stagedCredits ?? 0) / CREDIT_TO_SWARM_RATIO);
  if (wraps > 0) {
    const { assertRoomForCredits, getMinedPoolBalance } = await import("./creditWrapping");
    wraps = Math.min(wraps, Math.floor(await getMinedPoolBalance()));
    // Past the day's limit the Credits stay staged, and wrap with a later deposit.
    if (wraps > 0) await assertRoomForCredits(wraps).catch(() => { wraps = 0; });
    if (wraps > 0) {
      await saveCreatorVault({ ...now, wrapping: { id: `credit-wrap:${crypto.randomUUID()}`, swarm: wraps } } as StagedVault);
      liquid += await finishWrap(tokenId);
      now = (await getCreatorVault(tokenId)) as StagedVault;
    }
  }
  const staged = now.stagedCredits ?? 0;
  window?.dispatchEvent?.(new CustomEvent("creator-vault-update", { detail: { tokenId } }));
  return {
    action: liquid > 0 ? "accept" : "hold", liquidSwarm: liquid, stagedCredits: staged,
    message: liquid > 0
      ? `${liquid} SWARM wrapped into the vault layers; ${staged} credits held`
      : `${staged} / ${CREDIT_TO_SWARM_RATIO} credits held — not liquid until they can wrap`,
  };
}

/**
 * Release the SWARM for the wrap noted on a vault, unless that release is
 * already queued or mined, and take its Credits out of the staged ones.
 * Returns the SWARM that came in: 0 when it can't be released now.
 */
async function finishWrap(tokenId: string): Promise<number> {
  const { getCreatorVault, saveCreatorVault, computeTier } = await import("./creatorVault");
  const vault = (await getCreatorVault(tokenId)) as StagedVault;
  const { id, swarm } = vault.wrapping!;
  const vaultAddress = creatorVaultAddress(tokenId);
  const { getSwarmChain } = await import("./chain");
  const chain = getSwarmChain();
  await chain.whenReady();
  if (!chain.hasTransaction(id)) {
    const { assertRoomForCredits, releaseMinedPoolSwarm } = await import("./creditWrapping");
    try {
      await assertRoomForCredits(swarm);
      await releaseMinedPoolSwarm({ to: vaultAddress, amount: swarm, creditsLocked: swarm * CREDIT_TO_SWARM_RATIO, transactionId: id, reason: `Wrapped ${swarm * CREDIT_TO_SWARM_RATIO} vault credits → ${swarm} SWARM` });
    } catch (error) {
      if (!chain.hasTransaction(id)) {
        console.warn("[CreatorVault] Credits stay staged:", error);
        return 0;
      }
    }
  }
  const { splitTopUp } = await import("./creatorVaultLiquidity");
  const split = splitTopUp(swarm);
  delete vault.wrapping;
  vault.stagedCredits = round6(Math.max(0, (vault.stagedCredits ?? 0) - swarm * CREDIT_TO_SWARM_RATIO));
  vault.buybackReserve = round6(vault.buybackReserve + split.buyback);
  vault.stabilityFloor = round6(vault.stabilityFloor + split.stability);
  vault.creatorEarnings = round6(vault.creatorEarnings + split.creator);
  vault.communityContributed = round6(vault.communityContributed + split.community);
  vault.totalDeposited = round6(vault.totalDeposited + swarm);
  vault.currentTier = computeTier(vault);
  await saveCreatorVault(vault);
  const { passOnCommunityShare, reconcileCreatorVaultUnlocked } = await import("./creatorVaultLedger");
  const passedOn = await passOnCommunityShare(tokenId, vault.creatorUserId, { fromPool: split.community });
  if (passedOn > 0) await saveCreatorVault({ ...vault, communityForwarded: round6((vault.communityForwarded ?? 0) + passedOn) } as StagedVault);
  // The ledger has the last word: a screen may already have counted a release that was cut short.
  await reconcileCreatorVaultUnlocked(tokenId);
  const coin = await ensureCreatorVaultCoin(tokenId, vault.creatorUserId);
  coin.custodyChain = [...(coin.custodyChain ?? []), { at: nowIso(), from: "community-pool", to: vaultAddress, reason: `Wrapped ${swarm * CREDIT_TO_SWARM_RATIO} credits → ${swarm} SWARM (40/40/15/5)` }];
  await put("swarmCoins", coin);
  return swarm;
}
