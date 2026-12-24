/**
 * SWARM Market Vault pricing — pure rules, no I/O.
 * The community pool is the vault. 40% of it is a protected floor that trades
 * never touch; only the liquid 60% can be released. Prices are in Credits and
 * never drop below the base wrap rate (100 Credits = 1 SWARM).
 */
import { CREDIT_TO_SWARM_RATIO } from "./types";

export const MARKET_VAULT_FLOOR_SHARE = 0.4;
/** One trade may take at most this share of the liquid layer. */
export const MARKET_VAULT_MAX_TRADE_SHARE = 0.1;

export interface MarketVaultState {
  poolBalance: number;
  /** Mined SWARM known among this device and its connected peers. */
  knownMined: number;
}

export function marketVaultLayers(state: MarketVaultState) {
  const pool = Math.max(0, Number.isFinite(state.poolBalance) ? state.poolBalance : 0);
  const floor = pool * MARKET_VAULT_FLOOR_SHARE;
  const liquid = Math.max(0, pool - floor);
  const mined = Math.max(pool, Number.isFinite(state.knownMined) ? state.knownMined : 0);
  // Scarcity 0..1: the thinner the liquid layer against known mined supply, the dearer.
  const scarcity = mined > 0 ? 1 - liquid / mined : 1;
  return { pool, floor, liquid, scarcity: Math.min(1, Math.max(0, scarcity)) };
}

/** Credits per SWARM for the first unit (spot). */
export function spotCreditsPerSwarm(state: MarketVaultState): number {
  const { scarcity } = marketVaultLayers(state);
  return CREDIT_TO_SWARM_RATIO * (1 + scarcity);
}

export interface BuyQuote {
  swarm: number;
  credits: number;
  avgCreditsPerSwarm: number;
  maxSwarm: number;
  error: string | null;
}

/**
 * Integrated curve: price(x) = spot · (1 + x / liquid), so the average over a
 * buy of `swarm` is spot · (1 + swarm / (2·liquid)). Rounded up to whole Credits.
 */
export function quoteVaultBuy(state: MarketVaultState, swarm: number, userCredits: number): BuyQuote {
  const { liquid } = marketVaultLayers(state);
  const spot = spotCreditsPerSwarm(state);
  const tradeCap = liquid * MARKET_VAULT_MAX_TRADE_SHARE;
  // Credits throttle: what the user's engagement balance can afford at spot.
  const affordable = Math.max(0, userCredits) / spot;
  const maxSwarm = Math.floor(Math.min(tradeCap, affordable) * 1e6) / 1e6;
  const qty = Number.isFinite(swarm) && swarm > 0 ? swarm : 0;
  const avg = liquid > 0 ? spot * (1 + qty / (2 * liquid)) : spot;
  const credits = Math.ceil(qty * avg);
  let error: string | null = null;
  if (qty <= 0) error = "Enter an amount of SWARM.";
  else if (liquid <= 0) error = "The vault has no liquid SWARM above its protected floor.";
  else if (qty > tradeCap + 1e-9) error = `One trade can take at most ${tradeCap.toFixed(4)} SWARM (10% of the liquid layer).`;
  else if (credits > userCredits) error = "Not enough Credits for this amount.";
  return { swarm: qty, credits, avgCreditsPerSwarm: avg, maxSwarm, error };
}

/**
 * Native token trades — no outside price. Each deposited token is valued
 * against the vault's liquid SWARM using its 5,000,000 per-contract ceiling
 * as a virtual reserve plus what the vault already holds:
 *   SWARM out = liquid · amount / (ceiling + held + amount)
 * The more of a token the vault holds, the less each extra unit buys.
 */
export const TOKEN_VIRTUAL_RESERVE = 5_000_000;

export interface TokenQuote { out: number; error: string | null }

/** Creator payments use the same current SWARM-per-token spot as the profile market. */
export function quoteCreatorTokenForSwarm(state: MarketVaultState, rate: number, amount: number, available: number): TokenQuote {
  const { liquid } = marketVaultLayers(state);
  const out = Math.floor(amount * rate * 1e6) / 1e6;
  let error: string | null = null;
  if (!Number.isFinite(amount) || amount <= 0) error = "Enter an amount.";
  else if (Math.abs(amount * 1e6 - Math.round(amount * 1e6)) > 1e-6) error = "Creator tokens support up to six decimal places.";
  else if (!Number.isFinite(rate) || rate <= 0) error = "Creator market rate is unavailable.";
  else if (!Number.isFinite(available) || amount > available) error = "More than your available Native balance.";
  else if (liquid <= 0) error = "The vault has no liquid SWARM above its protected floor.";
  else if (out <= 0) error = "Amount too small to receive any SWARM.";
  else if (out > liquid * MARKET_VAULT_MAX_TRADE_SHARE) error = `One trade can take at most ${(liquid * MARKET_VAULT_MAX_TRADE_SHARE).toFixed(4)} SWARM.`;
  return { out: Number.isFinite(out) && out > 0 ? out : 0, error };
}

export function quoteTokenForSwarm(state: MarketVaultState, vaultHeld: number, amount: number, userAvailable: number): TokenQuote {
  const { liquid } = marketVaultLayers(state);
  const qty = Number.isFinite(amount) && amount > 0 ? amount : 0;
  const reserve = TOKEN_VIRTUAL_RESERVE + Math.max(0, vaultHeld);
  const out = Math.floor(((liquid * qty) / (reserve + qty)) * 1e6) / 1e6;
  const cap = liquid * MARKET_VAULT_MAX_TRADE_SHARE;
  let error: string | null = null;
  if (qty <= 0) error = "Enter an amount.";
  else if (qty > userAvailable + 1e-9) error = "More than your available (synced) balance.";
  else if (liquid <= 0) error = "The vault has no liquid SWARM above its protected floor.";
  else if (out <= 0) error = "Amount too small to receive any SWARM.";
  else if (out > cap + 1e-9) error = `One trade can take at most ${cap.toFixed(4)} SWARM.`;
  return { out, error };
}

/** Sell SWARM for a token the vault actually holds: out = held · swarm / (liquid + swarm). */
export function quoteSwarmForToken(state: MarketVaultState, vaultHeld: number, swarm: number, userSwarm: number): TokenQuote {
  const { liquid } = marketVaultLayers(state);
  const qty = Number.isFinite(swarm) && swarm > 0 ? swarm : 0;
  const held = Math.max(0, vaultHeld);
  const out = Math.floor(((held * qty) / (liquid + qty)) * 1e6) / 1e6;
  let error: string | null = null;
  if (qty <= 0) error = "Enter an amount of SWARM.";
  else if (qty > userSwarm + 1e-9) error = "Not enough SWARM in your wallet.";
  else if (held <= 0) error = "The vault holds none of this token yet.";
  else if (out <= 0) error = "Amount too small to receive any tokens.";
  else if (out > held * MARKET_VAULT_MAX_TRADE_SHARE + 1e-9) error = "One trade can take at most 10% of the vault's holding.";
  return { out, error };
}

export type NativeVaultCoin = "MINTME" | "ETH";
/** The coin market's base rate: what one SWARM is worth before the vault holds any of the coin. */
export const NATIVE_COINS_PER_SWARM: Record<NativeVaultCoin, number> = { MINTME: 0.1, ETH: 0.0001 };

/**
 * MINTME and ETH trade both ways on one curve. The vault's liquid SWARM faces the
 * coins it holds plus the coins that SWARM is worth at the base rate:
 *   reserve = liquid · rate + held
 *   coins in:  SWARM out = liquid · coins / (reserve + coins)
 *   SWARM in:  coins out = reserve · swarm / (liquid + swarm)
 * Going round never pays back more than went in. A sale takes at most 10% of what is held.
 */
export function quoteNativeForSwarm(state: MarketVaultState, coin: NativeVaultCoin, vaultHeld: number, amount: number, available: number): TokenQuote {
  const { liquid } = marketVaultLayers(state);
  const qty = Number.isFinite(amount) && amount > 0 ? amount : 0;
  const reserve = liquid * NATIVE_COINS_PER_SWARM[coin] + Math.max(0, vaultHeld);
  const out = liquid > 0 ? Math.floor(((liquid * qty) / (reserve + qty)) * 1e6) / 1e6 : 0;
  const cap = liquid * MARKET_VAULT_MAX_TRADE_SHARE;
  let error: string | null = null;
  if (qty <= 0) error = "Enter an amount.";
  else if (qty > available) error = `More than the ${coin} you can trade.`;
  else if (liquid <= 0) error = "The vault has no liquid SWARM above its protected floor.";
  else if (out <= 0) error = "Amount too small to receive any SWARM.";
  else if (out > cap) error = `One trade can take at most ${cap.toFixed(4)} SWARM.`;
  return { out, error };
}

export function quoteSwarmForNative(state: MarketVaultState, coin: NativeVaultCoin, vaultHeld: number, swarm: number, userSwarm: number): TokenQuote {
  const { liquid } = marketVaultLayers(state);
  const qty = Number.isFinite(swarm) && swarm > 0 ? swarm : 0;
  const held = Math.max(0, vaultHeld);
  const reserve = liquid * NATIVE_COINS_PER_SWARM[coin] + held;
  const out = qty > 0 ? Math.floor(((reserve * qty) / (liquid + qty)) * 1e8) / 1e8 : 0;
  const cap = held * MARKET_VAULT_MAX_TRADE_SHARE;
  let error: string | null = null;
  if (qty <= 0) error = "Enter an amount of SWARM.";
  else if (qty > userSwarm + 1e-9) error = "Not enough SWARM in your wallet.";
  else if (held <= 0) error = `The vault holds no ${coin} yet.`;
  else if (out <= 0) error = `Amount too small to receive any ${coin}.`;
  else if (out > cap) error = `One trade can take at most ${Number(cap.toFixed(8))} ${coin} (10% of what the vault holds).`;
  return { out, error };
}

/** Kept by the vault when it sells creator tokens, so buying and paying them straight back never gains. */
export const CREATOR_TOKEN_SPREAD = 0.01;

/** Sell SWARM for a creator token the vault holds, at the token's live profile rate plus the spread. */
export function quoteSwarmForCreatorToken(rate: number, vaultHeld: number, swarm: number, userSwarm: number): TokenQuote {
  const qty = Number.isFinite(swarm) && swarm > 0 ? swarm : 0;
  const held = Math.max(0, vaultHeld);
  const known = Number.isFinite(rate) && rate > 0;
  const out = known ? Math.floor((qty / (rate * (1 + CREATOR_TOKEN_SPREAD))) * 1e6) / 1e6 : 0;
  let error: string | null = null;
  if (qty <= 0) error = "Enter an amount of SWARM.";
  else if (!known) error = "Creator market rate is unavailable.";
  else if (qty > userSwarm + 1e-9) error = "Not enough SWARM in your wallet.";
  else if (held <= 0) error = "The vault holds none of this token yet.";
  else if (out <= 0) error = "Amount too small to receive any tokens.";
  else if (out > held * MARKET_VAULT_MAX_TRADE_SHARE + 1e-9) error = `One trade can take at most ${Number((held * MARKET_VAULT_MAX_TRADE_SHARE).toFixed(6))} tokens (10% of the vault's holding).`;
  return { out, error };
}

/**
 * Sell SWARM to the vault for Credits from its Credits reserve (Credits paid for vault
 * buys plus donated Credits). Valued at the base wrap rate against that reserve:
 *   Credits out = reserve · value / (reserve + value), value = swarm · 100
 * so a sale never pays more than the base rate, which never exceeds the buy price,
 * and the reserve can never be emptied. One trade takes at most 10% of the reserve.
 */
export function quoteSwarmForCredits(creditReserve: number, swarm: number, userSwarm: number): TokenQuote {
  const reserve = Math.max(0, Number.isFinite(creditReserve) ? creditReserve : 0);
  const qty = Number.isFinite(swarm) && swarm > 0 ? swarm : 0;
  const value = qty * CREDIT_TO_SWARM_RATIO;
  const out = reserve > 0 ? Math.floor((reserve * value) / (reserve + value)) : 0;
  const cap = Math.floor(reserve * MARKET_VAULT_MAX_TRADE_SHARE);
  let error: string | null = null;
  if (qty <= 0) error = "Enter an amount of SWARM.";
  else if (qty > userSwarm + 1e-9) error = "Not enough SWARM in your wallet.";
  else if (reserve <= 0) error = "The vault holds no Credits yet.";
  else if (out <= 0) error = "Amount too small to receive any Credits.";
  else if (out > cap) error = `One trade can take at most ${cap.toLocaleString()} Credits (10% of the vault's Credits).`;
  return { out, error };
}
