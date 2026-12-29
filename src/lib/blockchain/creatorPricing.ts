/** The creator-token price curve. Pure, so the ledger's rules and the market quote alike. */
import { CREATOR_TOKEN_BASE_PRICE, CREATOR_TOKEN_PRICE_SLOPE } from "./types";

const round6 = (n: number) => Math.round(n * 1_000_000) / 1_000_000;

/** Instantaneous per-token price given a circulating supply. */
export function priceAtSupply(circulating: number): number {
  return CREATOR_TOKEN_BASE_PRICE + CREATOR_TOKEN_PRICE_SLOPE * Math.max(0, circulating);
}

/** Integrated buy cost for `n` tokens starting at supply `s0`. Closed form. */
export function integratedBuyCost(s0: number, n: number): number {
  if (n <= 0) return 0;
  // ∫[s0..s0+n] (base + slope*x) dx
  const a = CREATOR_TOKEN_BASE_PRICE;
  const k = CREATOR_TOKEN_PRICE_SLOPE;
  return round6(a * n + k * (n * s0 + (n * n) / 2));
}

// ── The vault-backed price, from the fork on ─────────────────────────
//
// bobdub's spec (29 December 2026): a creator token is worth the vault's
// backing over the tokens in circulation. A buy puts its backing share in the
// vault and mints exactly the tokens that share pays for; a sell takes its
// tokens' share of the backing out. So no trade moves the price: only added
// liquidity does. Decided by bobdub the same day, for every token, existing
// ones included, from the entry-proof fork on.

/** From here on a creator token is priced by its vault's backing, not by the curve. Same day as the entry-proof fork. */
export const CREATOR_BACKED_PRICE_CUTOFF_MS = Date.parse("2027-01-05T00:00:00Z");

/** Share of a payment into the vault that backs tokens: the Buyback Reserve and the Stability Floor. */
export const CREATOR_BACKING_SHARE = 0.8;

/** Price of a market that has no tokens out: what a deployment's backing gives its opening tokens. */
export const CREATOR_OPENING_PRICE = 0.8;

/** Never price a token at nothing, however thin its backing. */
const MIN_BACKED_PRICE = 1e-6;

/** Whether an entry or a moment falls under the vault-backed price. */
export const usesBackedPrice = (at: number | string): boolean =>
  (typeof at === "number" ? at : Date.parse(at)) >= CREATOR_BACKED_PRICE_CUTOFF_MS;

/** What one token is worth: the backing shared over the tokens out. */
export function backedPrice(backing: number, circulating: number): number {
  if (!(circulating > 1e-6)) return CREATOR_OPENING_PRICE;
  const price = backing / circulating;
  return Number.isFinite(price) && price > MIN_BACKED_PRICE ? price : MIN_BACKED_PRICE;
}

/** SWARM to pay for `tokens`, so that the backing share of it backs each one at `price`. Rounded up. */
export function backedBuyCost(price: number, tokens: number): number {
  if (!(tokens > 0)) return 0;
  return Math.ceil((tokens * price / CREATOR_BACKING_SHARE) * 1_000_000 - 1e-6) / 1_000_000;
}

/** Tokens a payment of `amount` SWARM backs at `price`. */
export const backedTokensFor = (price: number, amount: number): number =>
  amount > 0 ? (amount * CREATOR_BACKING_SHARE) / price : 0;

/** SWARM `tokens` are worth at `price`. Rounded down, so a sell never takes another holder's backing. */
export function backedSellProceeds(price: number, tokens: number): number {
  if (!(tokens > 0)) return 0;
  return Math.floor(tokens * price * 1_000_000 + 1e-6) / 1_000_000;
}
