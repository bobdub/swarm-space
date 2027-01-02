/**
 * mediaCoinWrapSweep — the vault engraver.
 *
 * Only files the user created, or peer files the user explicitly chose to
 * support (`supportedByUser`), are engraved; any other content received from
 * peers never spends a wallet coin. Files never fabricate coins. Awaiting-engraver files sit in each
 * vault's `files[]` list until a free mined wallet coin is available
 * in the user's wallet. When one is, we engrave the file's metadata
 * onto that real coin (`kind = "media"`), then route the sealed coin
 * ref into the correct peer vault. This is the single writer.
 *
 * Backwards-compat: the exported names `runWrapSweep` / `startWrapSweep`
 * are preserved so existing boot / reconnect callers keep working.
 */
import { isCitizenCoin } from "@/lib/agents/citizenship/boundCoin";
import { CHAIN_ID } from "@/lib/blockchain/network";
import { getAll, put } from "@/lib/store";
import type { SwarmCoin } from "./types";
import { hydrateMinedWalletCoins } from './minedWalletCoins';
import {
  engraveFileOntoCoin,
  findVaultEntry,
  markVaultFileSupported,
  listAwaitingFiles,
  vaultAddressForFile,
  peerVaultAddress,
  ARCHIVE_VAULT_ADDRESS,
  isValidPeerId,
} from "./syncVault";

let started = false;
let followUpTimer: ReturnType<typeof setTimeout> | null = null;

const ENGRAVE_BATCH_SIZE = 24;

async function hydrateMissingMinedWalletCoins(limit: number): Promise<number> {
  if (limit <= 0 || typeof window === "undefined") return 0;
  const { getCurrentUser } = await import('@/lib/auth');
  const user = getCurrentUser();
  return user ? hydrateMinedWalletCoins(user.id, limit) : 0;
}

/**
 * A truly free mined wallet coin: nothing wrapped, engraved, loaded,
 * sealed or spent. Coins carrying tokens, chemicals, first artifacts,
 * media or payloads are not free containers.
 */
export function isHollowWalletCoin(c: SwarmCoin, userId: string): boolean {
  return (
    c.ownerId === userId &&
    c.status === "wallet" &&
    !isCitizenCoin(c) &&
    !c.locked &&
    !c.vaultAddress &&
    c.kind !== "media" &&
    c.fillState !== "spent" &&
    (c.wrappedTokens?.length ?? 0) === 0 &&
    (c.wrappedChemicals?.length ?? 0) === 0 &&
    !c.firstArtifactNftId &&
    !c.wrappedChat && !c.wrappedGame &&
    (c.payloadEntries?.length ?? 0) === 0 &&
    (c.sealBytes ?? 0) === 0 &&
    (c.weight ?? 0) <= 0
  );
}

/**
 * Hollow (free) mined wallet coins of the signed-in user, least loaded
 * first. Shared with Media Coin Support (mediaCoinRuntime.ts).
 */
export async function freeMinedWalletCoins(): Promise<SwarmCoin[]> {
  try {
    const { getCurrentUser } = await import("@/lib/auth");
    const user = getCurrentUser();
    if (!user) return [];
    const all = await getAll<SwarmCoin>("swarmCoins");
    // Only truly free mined wallet coins may be engraved. Coins already
    // carrying wrapped tokens, chemicals, first artifacts, media payloads,
    // or spent state are not free containers.
    const usable = all.filter((c) => isHollowWalletCoin(c, user.id));
    usable.sort((a, b) => (a.wrappedTokens?.length ?? 0) - (b.wrappedTokens?.length ?? 0));
    return usable;
  } catch {
    return [];
  }
}

/**
 * Vault Transfer Protocol — an engraved coin is immediately transferred
 * out of the wallet into its designated vault address (Peer-ID verified)
 * and locked there forever as the archival record of that media.
 */
async function transferEngravedCoinToVault(
  coin: SwarmCoin,
  peerId: string,
  file: { contentHash: string; size: number; ownerPeerId?: string },
): Promise<void> {
  const now = new Date().toISOString();

  // Peer-ID gate: the destination must resolve from the file's owning
  // peer (falling back to the vault the file was queued in). Anything
  // unverifiable routes to the global archive vault protocol.
  const candidate = file.ownerPeerId ?? peerId;
  const vaultAddress = isValidPeerId(candidate)
    ? peerVaultAddress(candidate)
    : vaultAddressForFile({ ownerPeerId: undefined });
  const verified =
    vaultAddress === ARCHIVE_VAULT_ADDRESS ||
    vaultAddress === peerVaultAddress(candidate);
  const destination = verified ? vaultAddress : ARCHIVE_VAULT_ADDRESS;

  let ownerId = coin.ownerId;
  try {
    const { getCurrentUser } = await import("@/lib/auth");
    ownerId = getCurrentUser()?.id ?? coin.ownerId;
  } catch { /* keep existing owner */ }

  // 1) Engrave the media identity onto the real mined coin.
  coin.kind = "media";
  coin.sealBytes = Math.max(coin.sealBytes ?? 0, file.size);
  coin.mediaTargets = [
    ...(coin.mediaTargets ?? []),
    { peerId, contentHashes: [file.contentHash] },
  ];
  coin.mediaRole = coin.mediaRole ?? "primary";
  coin.fillState = "sealed";
  coin.sealedAt = coin.sealedAt ?? now;

  // 2) Transfer custody into the vault protocol and lock it.
  coin.ownerId = destination;
  coin.status = "vaulted";
  coin.vaultAddress = destination;
  coin.locked = true;
  coin.custodyChain = [
    ...(coin.custodyChain ?? []),
    { at: now, from: ownerId, to: destination, reason: "vault_transfer" },
  ];
  try { await put("swarmCoins", coin); } catch { /* best-effort */ }

  // 3) Record the transfer on chain. This debits the wallet balance —
  //    no burn required; the value moves into the vault address.
  try {
    const { getSwarmChain } = await import("./chain");
    const { recordEntry } = await import("./memberSignature");
    await recordEntry(getSwarmChain(), {
      id: `vault-transfer-${coin.coinId}`,
      type: "coin_transfer",
      from: ownerId,
      to: destination,
      amount: 1,
      fee: 0,
      nonce: 0,
      timestamp: now,
      signature: "",
      publicKey: "",
      chainId: CHAIN_ID,
      meta: {
        reason: "vault_transfer",
        coinId: coin.coinId,
        peerId: candidate,
        contentHash: file.contentHash,
      },
    });
  } catch { /* best-effort ledger record */ }
}

/**
 * Engrave as many awaiting files as free mined wallet coins allow.
 * Never allocates coins. Never seals unmet files. Returns counts so
 * callers can surface progress.
 */
export async function runWrapSweep(): Promise<{ engraved: number; waiting: number; wrapped: number }> {
  // Only content this user created, or a peer file they chose to support,
  // may spend one of their wallet coins. Other peer files stay held for free.
  const awaiting = (await listAwaitingFiles()).filter(
    ({ file }) => file.createdBySelf === true || file.supportedByUser === true,
  );
  if (awaiting.length === 0) return { engraved: 0, waiting: 0, wrapped: 0 };

  let free = await freeMinedWalletCoins();
  if (free.length === 0) {
    await hydrateMissingMinedWalletCoins(Math.min(awaiting.length, ENGRAVE_BATCH_SIZE));
    free = await freeMinedWalletCoins();
  }
  if (free.length === 0) return { engraved: 0, waiting: awaiting.length, wrapped: 0 };

  let engraved = 0;
  for (const { peerId, file } of awaiting.slice(0, ENGRAVE_BATCH_SIZE)) {
    const coin = free.shift();
    if (!coin) break;

    const ok = await engraveFileOntoCoin(peerId, {
      contentHash: file.contentHash,
      walletCoinId: coin.coinId,
      size: file.size,
      mime: file.mime,
      name: file.name,
      ref: file.ref,
      reason: "engraved",
    }).catch(() => false);

    if (!ok) {
      // Push the coin back — engraving may have been a no-op because
      // the file was already indexed elsewhere. Try it on the next file.
      free.unshift(coin);
      continue;
    }

    await transferEngravedCoinToVault(coin, peerId, file);
    engraved += 1;
    // Vault files travel by torrent; the coin is their archival record
    // only. Media Coin courier content launches its own coins at post
    // time (mediaCoinRuntime.publishCourierFiles), so nothing here sends
    // bytes or back-fills a torrent.
  }

  const waiting = awaiting.length - engraved;
  if (engraved > 0 && waiting > 0 && typeof window !== "undefined" && !followUpTimer) {
    followUpTimer = setTimeout(() => {
      followUpTimer = null;
      void runWrapSweep().catch(() => {});
    }, 2_000);
  }

  return { engraved, waiting, wrapped: engraved };
}

/**
 * Support an older peer file the user holds: opt it in, then engrave it on
 * one of their free mined coins. Fails closed when no free coin exists, so
 * holding stays free and nothing is queued behind the user's back.
 */
export async function supportVaultFile(peerId: string, contentHash: string): Promise<{ coinId?: string }> {
  let free = await freeMinedWalletCoins();
  if (free.length === 0) {
    await hydrateMissingMinedWalletCoins(1);
    free = await freeMinedWalletCoins();
  }
  if (free.length === 0) {
    throw new Error("Supporting uses one free mined SWARM coin, and you have none right now. Holding this file stays free.");
  }
  if (!(await markVaultFileSupported(peerId, contentHash))) {
    throw new Error("This file is no longer waiting in the vault");
  }
  await runWrapSweep();
  const found = await findVaultEntry(contentHash);
  return { coinId: found?.entry.coinId };
}

export function startWrapSweep(): void {
  if (started) return;
  started = true;
  const tick = () => { void runWrapSweep().catch(() => {}); };
  tick();
  setInterval(tick, 60_000);
  if (typeof window !== "undefined") {
    // Freshly-mined coins are the primary unblocking event.
    window.addEventListener("blockchain-transaction", tick);
    window.addEventListener("swarm-coin-minted", tick);
  }
}