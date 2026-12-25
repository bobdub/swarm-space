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
