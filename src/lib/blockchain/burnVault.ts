/**
 * burnVault — retire an older (torrent-era) peer vault file.
 *
 * Nothing is destroyed on the ledger. When the file was engraved on a real
 * wallet coin that carries nothing else, that coin's custody moves to
 * `vault:burn:global` (vaulted, locked) with one recorded `coin_transfer`.
 * A file that was only held (never on a coin) moves no coin and records no
 * transaction. Either way the local copy is released and this device stops
 * accepting or seeding the content (burnVaultStore).
 */
import { isCitizenCoin } from "@/lib/agents/citizenship/boundCoin";
import { CHAIN_ID } from "@/lib/blockchain/network";
import { get, put, remove } from "@/lib/store";
import type { SwarmCoin } from "./types";
import { findVaultEntry, getVault, removeVaultContent } from "./syncVault";
import {
  BURN_VAULT_ADDRESS,
  forgetBurnedContent,
  recordBurnedContent,
} from "./burnVaultStore";

export interface BurnResult {
  contentHash: string;
  /** Coin moved into the Burn Vault, when the file was the coin's only content. */
  burnedCoinId?: string;
  /** Coin the file was on that still carries other files, so it stayed. */
  keptCoinId?: string;
  /** False when the local bytes could not be released (the record still holds). */
  localCopyReleased: boolean;
}

async function moveCoinToBurnVault(coinId: string, contentHash: string): Promise<boolean> {
  const coin = await get<SwarmCoin>("swarmCoins", coinId).catch(() => undefined);
  if (!coin || isCitizenCoin(coin)) return false;
  if (coin.vaultAddress === BURN_VAULT_ADDRESS) return true;
  const now = new Date().toISOString();
  const from = coin.vaultAddress ?? coin.ownerId;
  coin.ownerId = BURN_VAULT_ADDRESS;
  coin.status = "vaulted";
  coin.vaultAddress = BURN_VAULT_ADDRESS;
  coin.locked = true;
  coin.custodyChain = [
    ...(coin.custodyChain ?? []),
    { at: now, from, to: BURN_VAULT_ADDRESS, reason: "burn_vault" },
  ];
  await put("swarmCoins", coin);
  try {
    const { getSwarmChain } = await import("./chain");
    const { recordEntry } = await import("./memberSignature");
    await recordEntry(getSwarmChain(), {
      id: `burn-vault-${coin.coinId}`,
      type: "coin_transfer",
      from,
      to: BURN_VAULT_ADDRESS,
      amount: 1,
      fee: 0,
      nonce: 0,
      timestamp: now,
      signature: "",
      publicKey: "",
      chainId: CHAIN_ID,
      meta: { reason: "burn_vault", coinId: coin.coinId, contentHash },
    });
  } catch { /* best-effort ledger record; the coin's custody trail holds it */ }
  return true;
}

async function releaseLocalCopy(ref: string): Promise<boolean> {
  let ok = true;
  try {
    const { getSwarmMeshStandalone } = await import("@/lib/p2p/swarmMesh.standalone");
    const deleted = await getSwarmMeshStandalone().deleteFile?.(ref);
    if (deleted === false) ok = false;
  } catch { ok = false; }
  try { await remove("meta", `torrent-manifest:${ref}`); } catch { /* no saved torrent record */ }
  return ok;
}

export async function burnVaultContent(peerId: string, contentHash: string): Promise<BurnResult> {
  const vault = await getVault(peerId);
  const held = vault?.files.find((f) => f.contentHash === contentHash);
  const onCoin = vault?.index[contentHash];
  if (!held && !onCoin) throw new Error("This file is no longer in the vault");
  const ref = held?.ref ?? onCoin?.ref ?? contentHash;

  // A file engraved into a content coin belongs to that coin: fail closed
  // before anything changes.
  const manifest = await get<{ _coinId?: string }>("manifests", ref).catch(() => undefined);
  if (manifest?._coinId) {
    throw new Error("This file is engraved into one of your content coins and stays with it");
  }

  // Record first so a vault re-scan between steps cannot enrol it again.
  await recordBurnedContent({
    contentHash,
    name: held?.name ?? onCoin?.name,
    size: held?.size ?? onCoin?.length ?? 0,
    mime: held?.mime ?? onCoin?.mime,
    fromPeerId: peerId,
    burnedAt: Date.now(),
  });

  const removed = await removeVaultContent(peerId, contentHash);
  if (!removed) {
    await forgetBurnedContent(contentHash);
    throw new Error("This file is no longer in the vault");
  }

  const result: BurnResult = { contentHash, localCopyReleased: false };
  if (removed.coinId) {
    // Another vault may index the same coin; only an emptied coin moves.
    if (removed.coinEmptied && !(await findVaultEntry(contentHash))) {
      if (await moveCoinToBurnVault(removed.coinId, contentHash)) {
        result.burnedCoinId = removed.coinId;
        await recordBurnedContent({
          contentHash,
          name: removed.name,
          size: removed.size,
          mime: removed.mime,
          fromPeerId: peerId,
          coinId: removed.coinId,
          burnedAt: Date.now(),
        });
      }
    } else {
      result.keptCoinId = removed.coinId;
    }
  }

  result.localCopyReleased = await releaseLocalCopy(ref);
  return result;
}
