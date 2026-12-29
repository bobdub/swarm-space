/** The creator-token price curve. Pure, so the ledger's rules and the market quote alike. */
import { CREATOR_TOKEN_BASE_PRICE, CREATOR_TOKEN_INITIAL_CREATOR_SEED, CREATOR_TOKEN_PRICE_SLOPE, CREATOR_TOKEN_SWARM_DEPLOY_COST } from "./types";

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
// bobdub's spec (29 December 2026): a creator token is worth what its vault
// holds behind it, and "buying and selling fall through the liquidity layers,
// therefore it must raise or lower the price of the token". So a trade walks
// the backing: with L SWARM behind C tokens, L grows with the square of C, as
// it did on the straight-line curve before the fork. The price of the next
// token is then 2 · L / C. A buy puts its backing share in the vault and
// raises it, a sell takes the same path back and lowers it, and liquidity
// added without minting raises it for every token. The order of trades never
// makes a difference to what the vault can pay: it always holds enough for
// every token out.

/** From here on a creator token is priced by its vault's backing, not by the curve. Same day as the entry-proof fork. */
export const CREATOR_BACKED_PRICE_CUTOFF_MS = Date.parse("2027-01-05T00:00:00Z");

/** Share of a payment into the vault that backs tokens: the Buyback Reserve and the Stability Floor. */
export const CREATOR_BACKING_SHARE = 0.8;

/**
 * Backing of the first token of a market with none out: the same path that a
 * deployment lands on, whose 80 SWARM of backing stand behind 100 tokens.
 */
export const CREATOR_FIRST_TOKEN_BACKING =
  (CREATOR_TOKEN_SWARM_DEPLOY_COST * CREATOR_BACKING_SHARE) / CREATOR_TOKEN_INITIAL_CREATOR_SEED ** 2;

/** Never price a token at nothing, however thin its backing. */
const MIN_BACKED_PRICE = 1e-6;
/** Fewer tokens than this are none. */
const NO_TOKENS = 1e-6;

/** Whether an entry or a moment falls under the vault-backed price. */
export const usesBackedPrice = (at: number | string): boolean =>
  (typeof at === "number" ? at : Date.parse(at)) >= CREATOR_BACKED_PRICE_CUTOFF_MS;

/** The SWARM behind a market's tokens, and how many are out. */
export interface TokenBacking { backing: number; circulating: number }

const behind = ({ backing, circulating }: TokenBacking): number => {
  const least = (circulating * MIN_BACKED_PRICE) / 2;
  return Number.isFinite(backing) && backing > least ? backing : least;
};

/** What the next token is worth. */
export function backedPrice(market: TokenBacking): number {
  if (!(market.circulating > NO_TOKENS)) return CREATOR_FIRST_TOKEN_BACKING;
  return (2 * behind(market)) / market.circulating;
}

/** SWARM to pay for `tokens`: its backing share takes the market along its path to the new supply. Rounded up. */
export function backedBuyCost(market: TokenBacking, tokens: number): number {
  if (!(tokens > 0)) return 0;
  const grown = tokens / market.circulating;
  const added = market.circulating > NO_TOKENS ? behind(market) * grown * (2 + grown) : CREATOR_FIRST_TOKEN_BACKING * tokens * tokens;
  return Math.ceil((added / CREATOR_BACKING_SHARE) * 1_000_000 - 1e-6) / 1_000_000;
}

/** Tokens a payment of `amount` SWARM backs. */
export function backedTokensFor(market: TokenBacking, amount: number): number {
  if (!(amount > 0)) return 0;
  const added = amount * CREATOR_BACKING_SHARE;
  if (!(market.circulating > NO_TOKENS)) return Math.sqrt(added / CREATOR_FIRST_TOKEN_BACKING);
  const share = added / behind(market);
  return (market.circulating * share) / (Math.sqrt(1 + share) + 1);
}

/** SWARM that `tokens` take out of the backing. Rounded down, so a sell never takes another holder's. */
export function backedSellProceeds(market: TokenBacking, tokens: number): number {
  if (!(tokens > 0) || !(market.circulating > NO_TOKENS)) return 0;
  const share = Math.min(1, tokens / market.circulating);
  return Math.floor(Math.max(0, market.backing) * share * (2 - share) * 1_000_000 + 1e-6) / 1_000_000;
}

/** Tokens that take `swarm` out of the backing, or null when all of them take less. */
export function backedTokensWorth(market: TokenBacking, swarm: number): number | null {
  if (!(swarm > 0)) return 0;
  if (!(market.circulating > NO_TOKENS) || !(swarm <= market.backing)) return null;
  const share = swarm / market.backing;
  return (market.circulating * share) / (1 + Math.sqrt(1 - share));
}
