/**
 * Creator Vault Custody — real coin custody for the Profile User Markets.
 *
 * Nothing is burned. Every deposit (deployment fee, market buy, creator
 * top-up) is a real on-chain transfer from the payer into the vault's
 * deterministic address, and every payout (buyback, earnings withdrawal,
 * market-close dissolve) is a real transfer back out of that address.
 *
 * Each vault also has a physical container: a locked SwarmCoin
 * (`vault-coin:creator:{tokenId}`, status "vaulted") whose append-only
 * custodyChain engraves every movement and its 40/40/15/5 layer split.
 * The coin can never be spent, transferred, or withdrawn — it is the
 * vault's permanent archival record.
 */

import { get, put } from "../store";
import { CREATOR_VAULT_PREFIX } from "./creatorMarketLedger";
import type { SwarmCoin } from "./types";
import { COIN_MAX_WEIGHT } from "./types";

function nowIso() {
  return new Date().toISOString();
}

/** Deterministic on-chain address that physically holds a vault's SWARM. */
export function creatorVaultAddress(tokenId: string): string {
  return `${CREATOR_VAULT_PREFIX}${tokenId}`;
}

/** Deterministic coin id of the vault's locked container coin. */
export function creatorVaultCoinId(tokenId: string): string {
  return `vault-coin:creator:${tokenId}`;
}

/** Fetch the vault's container coin, if it exists. */
export async function getCreatorVaultCoin(tokenId: string): Promise<SwarmCoin | null> {
  return (await get<SwarmCoin>("swarmCoins", creatorVaultCoinId(tokenId))) ?? null;
}

/**
 * Ensure the vault's locked container coin exists. Idempotent.
 * The coin is owned by the vault address, vaulted and locked — it is an
 * engraving plate, never a spendable wallet coin.
 */
export async function ensureCreatorVaultCoin(
  tokenId: string,
  creatorUserId: string,
): Promise<SwarmCoin> {
  const existing = await getCreatorVaultCoin(tokenId);
  if (existing) return existing;
  const coin: SwarmCoin = {
    coinId: creatorVaultCoinId(tokenId),
    weight: 0,
    maxWeight: COIN_MAX_WEIGHT,
    wrappedTokens: [],
    ownerId: creatorVaultAddress(tokenId),
    status: "vaulted",
    checkedForWrap: false,
    minedAt: nowIso(),
    fillState: "sealed",
    sealedAt: nowIso(),
    kind: "fungible",
    vaultAddress: creatorVaultAddress(tokenId),
    locked: true,
    custodyChain: [
      {
        at: nowIso(),
        from: creatorUserId,
        to: creatorVaultAddress(tokenId),
        reason: "Creator Vault coin engraved — permanent market custody container",
      },
    ],
  };
  await put("swarmCoins", coin);
  return coin;
}

export interface VaultCustodySplit {
  buyback: number;
  stability: number;
  creator: number;
  community: number;
}

/**
 * Lock SWARM into a Creator Vault: a real transfer from the payer to the
 * vault address, engraved onto the vault coin with its layer split.
 * Throws on insufficient balance (via transferSwarm) — nothing is burned.
 */
export async function lockIntoCreatorVault(params: {
  fromId: string;
  tokenId: string;
  creatorUserId: string;
  amount: number;
  split: VaultCustodySplit;
  reason: string;
  /** Credits exchanged for already-mined pool SWARM; never user SWARM. */
  creditsLocked?: number;
  /** The release for the Credits a deployment was paid with (see `creatorMarketOf`): made once, by this id. */
  openingId?: string;
  /** Ties this payment to the entry it pays for, so the ledger takes both or neither. */
  operationId?: string;
  /** Creator tokens this payment buys. Peers hold it to the token's maximum supply. */
  tokens?: number;
  /** For a payment made once per account: see `transferSwarm`. */
  onceId?: string;
}): Promise<void> {
  const { fromId, tokenId, creatorUserId, amount, split, reason } = params;
  if (!(amount > 0) || !Number.isFinite(amount)) throw new Error("Amount must be > 0");

  if (params.creditsLocked !== undefined) {
    const { CREDIT_TO_SWARM_RATIO } = await import("./types");
    if (fromId !== "community-pool" || !Number.isSafeInteger(params.creditsLocked) || params.creditsLocked < amount * CREDIT_TO_SWARM_RATIO) {
      throw new Error("Invalid Creator credit funding");
    }
    const { releaseMinedPoolSwarm } = await import("./creditWrapping");
    await releaseMinedPoolSwarm({
      to: creatorVaultAddress(tokenId), amount, creditsLocked: params.creditsLocked, reason,
      meta: { vaultCustody: true, direction: "lock", tokenId, split, ...(params.openingId ? { opening: true } : {}), ...(params.operationId ? { operationId: params.operationId } : {}) },
      ...(params.openingId ? { transactionId: params.openingId } : {}),
    });
  } else {
    const { transferSwarm } = await import("./token");
    await transferSwarm({
      from: fromId,
      to: creatorVaultAddress(tokenId),
      amount,
      meta: { vaultCustody: true, direction: "lock", tokenId, split, reason, ...(params.tokens ? { tokens: params.tokens } : {}), ...(params.operationId ? { operationId: params.operationId } : {}) },
      ...(params.onceId ? { onceId: params.onceId } : {}),
    });
  }

  const coin = await ensureCreatorVaultCoin(tokenId, creatorUserId);
  coin.custodyChain = [
    ...(coin.custodyChain ?? []),
    { at: nowIso(), from: fromId, to: creatorVaultAddress(tokenId), reason },
  ];
  await put("swarmCoins", coin);
}

/**
 * Release SWARM from a Creator Vault to a recipient (buyback, earnings
 * withdrawal, close dissolve). Refuses when the vault address does not
 * physically hold enough — legacy vaults whose deposits predate custody
 * have no engraved funds to release.
 */
export async function releaseFromCreatorVault(params: {
  tokenId: string;
  creatorUserId: string;
  toId: string;
  amount: number;
  layer: string;
  reason: string;
  /** Creator tokens handed back for this payout. Peers check it against the ledger. */
  tokens?: number;
  /** Ties this payout to the entry that notes it, so the ledger lets go of both or neither. */
  operationId?: string;
  /** SWARM coming back to the pool that no other entry counts for it (see `poolDeltaFromTx`). */
  poolContribution?: number;
  /** For a payout made once: see `transferSwarm`. */
  onceId?: string;
}): Promise<void> {
  const { tokenId, creatorUserId, toId, amount, layer, reason } = params;
  if (!(amount > 0) || !Number.isFinite(amount)) throw new Error("Amount must be > 0");

  const vaultAddress = creatorVaultAddress(tokenId);
  const { getSwarmBalance, transferSwarm } = await import("./token");
  const held = await getSwarmBalance(vaultAddress);
  // The last SWARM of a vault can differ from its layers by what rounding left over many trades.
  const paid = held < amount && amount - held <= 1e-4 ? Math.floor(held * 1e6) / 1e6 : amount;
  if (held < paid || !(paid > 0)) {
    throw new Error(
      `Vault custody holds ${held.toFixed(4)} SWARM, cannot release ${amount.toFixed(4)}. ` +
        `Markets created before coin custody have no engraved funds to pay out.`,
    );
  }

  await transferSwarm({
    from: vaultAddress,
    to: toId,
    amount: paid,
    meta: { vaultCustody: true, direction: "release", tokenId, layer, reason, ...(params.tokens ? { tokens: params.tokens } : {}), ...(params.operationId ? { operationId: params.operationId } : {}), ...(params.poolContribution ? { poolContribution: params.poolContribution } : {}) },
    ...(params.onceId ? { onceId: params.onceId } : {}),
  });

  const coin = await ensureCreatorVaultCoin(tokenId, creatorUserId);
  coin.custodyChain = [
    ...(coin.custodyChain ?? []),
    { at: nowIso(), from: vaultAddress, to: toId, reason: `${reason} (${layer})` },
  ];
  await put("swarmCoins", coin);

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("creator-vault-update", { detail: { tokenId } }));
  }
}
