/**
 * Market Vault trades of native MINTME and ETH. Pure rules over the ledger, so
 * every peer checks a trade the same way.
 *
 *  - Paying in: a `custom_token_transfer` signed by the member moves the coins to
 *    the vault, and a `credit_lock` with the same `operationId` pays the SWARM.
 *  - Taking out: one signed SWARM `token_transfer` to the vault names the coins it
 *    buys. Payment and payout are one entry, so neither can land without the other.
 *
 * The vault's coins are the ones members paid in plus, for MINTME, the community
 * vault's balance on MintMe (`communityLiquidity.ts`), less what it has sold.
 */
import { formatUnits, parseUnits } from "ethers";
import type { SwarmTransaction } from "./types";
import { MARKET_VAULT_FLOOR_SHARE, MARKET_VAULT_MAX_TRADE_SHARE, NATIVE_COINS_PER_SWARM, type NativeVaultCoin } from "./marketVaultPricing";

const POOL = "community-pool";
const MEMBER = /^[a-f0-9]{16}$/;
const UNITS = /^[1-9]\d{0,40}$/;

/** Prices are quoted from mined blocks, so other trades may land first. A trade further off than this is refused. */
export const NATIVE_TRADE_SLIPPAGE = 1.25;

export const isNativeVaultCoin = (value: unknown): value is NativeVaultCoin => value === "MINTME" || value === "ETH";
export const nativeCoinUnits = (amount: number): bigint => parseUnits(amount.toFixed(18), 18);
export const nativeCoinAmount = (units: bigint): number => Number(formatUnits(units, 18));

export interface NativeVaultMove { coin: NativeVaultCoin; from: string; to: string; units: bigint }

/** The coins a vault trade moves, or null when `tx` is not one. */
export function nativeVaultMove(tx: SwarmTransaction): NativeVaultMove | null {
  const m = tx.meta;
  if (m?.marketVault !== true || tx.to !== POOL || !MEMBER.test(tx.from)) return null;
  if (tx.type === "custom_token_transfer" && m.direction === "vault-buy" && isNativeVaultCoin(m.currency)
    && typeof m.amountUnits === "string" && UNITS.test(m.amountUnits)) {
    const units = BigInt(m.amountUnits);
    return tx.amount === nativeCoinAmount(units) ? { coin: m.currency, from: tx.from, to: POOL, units } : null;
  }
  if (tx.type === "token_transfer" && m.direction === "vault-sell" && isNativeVaultCoin(m.receivedAsset)
    && typeof m.receivedUnits === "string" && UNITS.test(m.receivedUnits)) {
    return { coin: m.receivedAsset, from: POOL, to: tx.from, units: BigInt(m.receivedUnits) };
  }
  return null;
}

/** What vault trades change in `holder`'s balance of `coin`. */
export function nativeVaultDelta(tx: SwarmTransaction, holder: string, coin: NativeVaultCoin): bigint {
  const move = nativeVaultMove(tx);
  if (move?.coin !== coin) return 0n;
  return (move.to === holder ? move.units : 0n) - (move.from === holder ? move.units : 0n);
}

/** Coins the ledger records for the vault. Below zero once it has sold from the community vault's own coins. */
export function vaultNativeUnits(ledger: Iterable<SwarmTransaction>, coin: NativeVaultCoin): bigint {
  let units = 0n;
  for (const tx of ledger) units += nativeVaultDelta(tx, POOL, coin);
  return units;
}

/** A member's MINTME or ETH payment to the vault. */
export const isNativeVaultPayment = (tx: SwarmTransaction): boolean =>
  tx.type === "custom_token_transfer" && nativeVaultMove(tx) !== null;

/** A member's SWARM sale to the vault for MINTME or ETH. */
export const isNativeVaultSale = (tx: SwarmTransaction): boolean =>
  tx.type === "token_transfer" && nativeVaultMove(tx) !== null;

/** SWARM the vault pays for MINTME or ETH. */
export const isNativeVaultPayout = (tx: SwarmTransaction): boolean =>
  tx.type === "credit_lock" && tx.from === POOL && tx.meta?.marketVault === true
  && tx.meta?.direction === "vault-buy" && isNativeVaultCoin(tx.meta?.paidAsset);

/**
 * Whether a payout answers a payment already on `ledger`, once, for about what
 * the vault's curve gives. `poolSwarm` is the pool's SWARM before the payout.
 */
export function payoutMatchesPayment(ledger: readonly SwarmTransaction[], tx: SwarmTransaction, poolSwarm: number): boolean {
  const operationId = tx.meta?.operationId;
  if (typeof operationId !== "string" || !operationId) return false;
  if (ledger.some((t) => isNativeVaultPayout(t) && t.meta?.operationId === operationId)) return false;
  const paid = ledger.map((t) => (t.meta?.operationId === operationId && isNativeVaultPayment(t) ? nativeVaultMove(t) : null)).find(Boolean);
  if (!paid || paid.from !== tx.to || paid.coin !== tx.meta?.paidAsset) return false;
  const liquid = Math.max(0, poolSwarm) * (1 - MARKET_VAULT_FLOOR_SHARE);
  const qty = nativeCoinAmount(paid.units);
  const held = Math.max(0, nativeCoinAmount(vaultNativeUnits(ledger, paid.coin)) - qty);
  const fair = (liquid * qty) / (liquid * NATIVE_COINS_PER_SWARM[paid.coin] + held + qty);
  return Number(tx.amount) > 0 && Number(tx.amount) <= fair * NATIVE_TRADE_SLIPPAGE;
}

/**
 * Whether the vault holds what a sale takes and the price is about what its
 * curve gives. `communityUnits` is the community vault's MINTME on MintMe; that
 * balance only grows, so a sale that was covered once stays covered.
 */
export function saleFitsVault(ledger: Iterable<SwarmTransaction>, tx: SwarmTransaction, poolSwarm: number, communityUnits = 0n): boolean {
  const move = nativeVaultMove(tx);
  if (!move || !isNativeVaultSale(tx)) return false;
  const held = vaultNativeUnits(ledger, move.coin) + communityUnits;
  if (move.units > held) return false;
  const liquid = Math.max(0, poolSwarm) * (1 - MARKET_VAULT_FLOOR_SHARE);
  const swarm = Number(tx.amount), reserve = nativeCoinAmount(held), out = nativeCoinAmount(move.units);
  const fair = ((liquid * NATIVE_COINS_PER_SWARM[move.coin] + reserve) * swarm) / (liquid + swarm);
  return out <= fair * NATIVE_TRADE_SLIPPAGE && out <= reserve * MARKET_VAULT_MAX_TRADE_SHARE * NATIVE_TRADE_SLIPPAGE;
}
