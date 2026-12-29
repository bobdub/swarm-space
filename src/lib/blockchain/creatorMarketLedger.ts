/**
 * A creator market as the ledger alone shows it: who opened it, what its vault
 * took in and paid out, and how many tokens each member holds. Pure, so every
 * peer computes the same figures.
 *
 * Only tokens the ledger can account for count: the creator's opening tokens
 * once they have put the opening price in the vault, tokens bought with SWARM that
 * reached the vault, and moves of either. What a holder merely states does not.
 *
 * From `CREATOR_BACKED_PRICE_CUTOFF_MS` a purchase is counted at the vault-backed
 * price (see creatorPricing.ts): the tokens its backing share pays for, given
 * what was behind the tokens before it. Earlier entries keep the curve, so
 * history reads as it did.
 *
 * A deployment paid with Credits is a paid deployment (bobdub, 29 December
 * 2026): its creator is never asked for SWARM as well. The Market Vault
 * releases the SWARM for those Credits, within its daily limit, and until it
 * has, a market deployed under the vault-backed price holds that liquidity in
 * Credits: it counts in the price and the supply from the first moment. No
 * peer can check Credits, so the opening tokens are paid out only once the
 * SWARM is there. The others can always be: their own payments cover them.
 */
import { backedPrice, backedTokensFor, CREATOR_BACKING_SHARE, integratedBuyCost, usesBackedPrice } from "./creatorPricing";
import { CREATOR_TOKEN_INITIAL_CREATOR_SEED, CREATOR_TOKEN_MAX_SUPPLY, CREATOR_TOKEN_SWARM_DEPLOY_COST, CREDIT_TO_SWARM_RATIO, type SwarmTransaction } from "./types";
import { creatorTipMove } from "./wallets/creatorTokenTips";

/** Layer named on the community's 5% of a vault's deposits when it goes to the pool. */
export const COMMUNITY_LAYER = "community";
export const CREATOR_VAULT_PREFIX = "vault:creator:";
export const CREATOR_CURRENCY_PREFIX = "CREATOR:";
/** Quotes read mined blocks, so other trades may land first. Further off than this is refused. */
export const PAYOUT_SLIPPAGE = 1.25;
/** Layer named on a creator's withdrawal of their share. */
export const CREATOR_EARNINGS_LAYER = "creator-earnings";

const EPS = 1e-6;
const round6 = (n: number) => Math.round(n * 1_000_000) / 1_000_000;

/** The share of a payment into a vault that backs tokens, rounded as the vault's layers are. */
const backingOf = (amount: number): number =>
  round6(amount * (CREATOR_BACKING_SHARE / 2)) * 2;

/**
 * A purchase or a vault payout stamped before the vault-backed price began.
 * A block from the fork on may not carry one: its time is the member's own
 * word, and the curve would hand out tokens for less than their backing.
 */
export const isStaleCreatorTrade = (tx: SwarmTransaction): boolean =>
  (tx.type === "creator_token_buy" || (typeof tx.from === "string" && tx.from.startsWith(CREATOR_VAULT_PREFIX)))
  && !usesBackedPrice(tx.timestamp);

/** A member's payment into a creator vault that names the tokens it buys. */
export const isCreatorPurchase = (tx: SwarmTransaction): boolean =>
  tx.type === "token_transfer" && typeof tx.to === "string" && tx.to.startsWith(CREATOR_VAULT_PREFIX) && positive(tx.meta?.tokens) > 0;

/**
 * Whether a purchase leaves the token at or under its 10,000 (every peer checks
 * this from the fork on, before the payment enters the vault). Payments that
 * came first and still wait for their purchase have their tokens set aside. How
 * much of the supply a creator has unlocked depends on Credits, which stay on
 * their device, so that limit is one the app keeps and not one peers can check.
 */
export const purchaseFitsSupply = (ledger: Iterable<SwarmTransaction>, tx: SwarmTransaction): boolean =>
  creatorMarketOf(ledger, tx.to.slice(CREATOR_VAULT_PREFIX.length)).room + EPS >= positive(tx.meta?.tokens);

export interface CreatorMarket {
  creator: string | null;
  circulating: number;
  /** SWARM that ever entered the vault. */
  deposited: number;
  earningsPaid: number;
  buybacksPaid: number;
  /**
   * SWARM in the Buyback Reserve and Stability Floor that backs the tokens out.
   * A payment made under the vault-backed price counts once what it pays for has arrived.
   */
  backing: number;
  /** Backing left behind when no tokens were out, which a later purchase handed to the creator. */
  orphaned: number;
  /** The vault-backed price of one token now. */
  price: number;
  /** Opening tokens whose price never reached the vault. They count for nobody until it does. */
  openingUnpaid: number;
  /** SWARM the creator still has to pay in for them to count. Nothing where they paid Credits. */
  openingDue: number;
  /** SWARM the Market Vault still has to release into the vault for the Credits a deployment was paid with. */
  creditsDue: number;
  /** Backing the market holds in Credits until that SWARM arrives. Part of the price, never paid out. */
  creditBacking: number;
  /** Tokens that purchases named and their payments no longer bought, because another trade came first. */
  trimmed: number;
  /** Tokens that can still be sold before the token reaches its maximum supply, less those already paid for. */
  room: number;
  held(member: string): number;
  /** Opening tokens a member has that can't be sold yet. */
  waiting(member: string): number;
}

/** Marks the Market Vault's release for the Credits a deployment was paid with. */
export const OPENING_CREDITS_ID = "creator-credits:";
/** What a purchase and its payment share as their `operationId`. */
export const CREATOR_PURCHASE_ID = "creator-buy:";
/** A creator's own payment that completed an opening price, by its id. */
export const OPENING_SWARM_ID = "creator-opening:";

/** Whether a deployment says it was paid in full with Credits. */
export const paidWithCredits = (deploy: Pick<SwarmTransaction, "meta">): boolean =>
  deploy.meta?.paymentAsset === "credits"
  && Number(deploy.meta.paidAmount) >= CREATOR_TOKEN_SWARM_DEPLOY_COST * CREDIT_TO_SWARM_RATIO;

const positive = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export function creatorMarketOf(ledger: Iterable<SwarmTransaction>, tokenId: string): CreatorMarket {
  const vault = `${CREATOR_VAULT_PREFIX}${tokenId}`;
  const currency = `${CREATOR_CURRENCY_PREFIX}${tokenId}`;
  const held = new Map<string, number>();
  /**
   * Payments into the vault that no purchase has used yet, by payer. One made
   * under the vault-backed price (`fresh`) backs nothing until the purchase,
   * opening or top-up it pays for arrives: counted at once, it would read as
   * added liquidity to a purchase by someone else that lands in between.
   */
  const unspent = new Map<string, Array<{ amount: number; fresh: boolean; opening: boolean; tokens: number }>>();
  const unsettled = (): number => {
    let sum = 0;
    for (const payments of unspent.values()) for (const p of payments) if (p.fresh) sum += backingOf(p.amount);
    return sum;
  };
  const market = { creator: null as string | null, circulating: 0, deposited: 0, earningsPaid: 0, buybacksPaid: 0, backing: 0, orphaned: 0, trimmed: 0 };
  let seedDue = 0;
  /** Who has the opening tokens while their price is unpaid: they may have been passed on, and count where they are once it is. */
  const owed = new Map<string, number>();
  /** SWARM released into the vault for the creator's Credits. */
  let fromCredits = 0;
  /** The part of it released for the deployment itself, whichever of the two is on the ledger first. */
  let openingCredits = 0;
  /** The deployment was paid with Credits; `onCredits` when it counts from the start, on the liquidity they hold. */
  let byCredits = false;
  let onCredits = false;

  const give = (who: string, n: number) => held.set(who, (held.get(who) ?? 0) + n);
  const take = (who: string, n: number): number => {
    const moved = Math.min(n, held.get(who) ?? 0);
    give(who, -moved);
    return moved;
  };
  const pass = (from: string, to: string, n: number) => {
    const moved = take(from, n);
    give(to, moved);
    const unpaid = Math.min(n - moved, owed.get(from) ?? 0);
    if (unpaid <= 0) return;
    owed.set(from, (owed.get(from) ?? 0) - unpaid);
    owed.set(to, (owed.get(to) ?? 0) + unpaid);
  };
  const openingDue = (): number => {
    if (!market.creator || !seedDue) return 0;
    const paid = (unspent.get(market.creator) ?? []).reduce((sum, p) => sum + (byCredits && !p.opening ? 0 : p.amount), fromCredits);
    return Math.max(0, round6(CREATOR_TOKEN_SWARM_DEPLOY_COST - paid));
  };
  const seed = () => {
    if (!market.creator || !seedDue || openingDue() > EPS) return;
    const payments = unspent.get(market.creator) ?? [];
    // The opening price is used up here, so it can't also pay for a purchase.
    let due = CREATOR_TOKEN_SWARM_DEPLOY_COST - fromCredits;
    unspent.set(market.creator, payments.flatMap((p) => {
      if (byCredits && !p.opening) return [p];
      const used = Math.min(p.amount, Math.max(0, due));
      due -= used;
      return p.amount - used > EPS ? [{ ...p, amount: p.amount - used }] : [];
    }));
    for (const [who, n] of owed) give(who, n);
    owed.clear();
    if (!onCredits) market.circulating += seedDue;
    seedDue = 0;
  };
  /** Backing held in Credits until the SWARM for them arrives. */
  const creditBacking = (): number => (onCredits && seedDue ? backingOf(openingDue()) : 0);

  for (const tx of ledger) {
    const m = tx.meta ?? {};
    const amount = positive(tx.amount);
    if (tx.type === "profile_token_deploy") {
      if (tx.tokenId !== tokenId || market.creator) continue;
      market.creator = tx.from;
      seedDue = Math.min(amount, CREATOR_TOKEN_INITIAL_CREATOR_SEED);
      owed.set(market.creator, seedDue);
      byCredits = paidWithCredits(tx);
      onCredits = byCredits && usesBackedPrice(tx.timestamp);
      if (onCredits) {
        market.circulating += seedDue;
        // Only a release made for this opening settles it; other Credits a member put in are liquidity.
        fromCredits = openingCredits;
      }
      seed();
    } else if ((tx.type === "token_transfer" || tx.type === "credit_lock") && tx.to === vault) {
      market.deposited += amount;
      // Set aside no more than the payment buys, so a small one can't hold the rest of the supply.
      const tokens = isCreatorPurchase(tx) && usesBackedPrice(tx.timestamp)
        ? Math.min(positive(m.tokens), backedTokensFor({ backing: market.backing - unsettled() + creditBacking(), circulating: market.circulating }, amount)) : 0;
      market.backing += backingOf(amount);
      if (tx.type === "token_transfer") unspent.set(tx.from, [...(unspent.get(tx.from) ?? []), { amount, fresh: usesBackedPrice(tx.timestamp), opening: String(tx.id).startsWith(OPENING_SWARM_ID), tokens }]);
      else {
        const opening = m.opening === true;
        if (opening) openingCredits += amount;
        if (opening || !onCredits) fromCredits += amount;
      }
      seed();
    } else if (tx.type === "token_transfer" && tx.from === vault) {
      if (m.layer === CREATOR_EARNINGS_LAYER) market.earningsPaid += amount;
      else if (positive(m.tokens)) {
        market.buybacksPaid += amount;
        market.backing -= amount;
        market.circulating -= take(tx.to, positive(m.tokens));
      } else if (m.layer === "market-close-dissolve") market.backing -= amount;
    } else if (tx.type === "creator_token_buy" && m.tokenId === tokenId && m.liquidityTopUp === true) {
      // A top-up's payment starts backing the tokens out once the top-up itself is on the ledger.
      const payments = unspent.get(tx.from) ?? [];
      const paid = payments.findIndex((p) => p.fresh && Math.abs(p.amount - amount) <= EPS);
      if (paid >= 0 && usesBackedPrice(tx.timestamp)) payments.splice(paid, 1);
    } else if (tx.type === "creator_token_buy" && m.tokenId === tokenId) {
      const payments = unspent.get(tx.from) ?? [];
      const paid = payments.findIndex((p) => Math.abs(p.amount - amount) <= EPS);
      const tokens = positive(m.tokens);
      if (paid < 0 || !tokens) continue;
      payments.splice(paid, 1);
      let bought: number;
      if (usesBackedPrice(tx.timestamp)) {
        // The payment is already in the backing; price by what was there before it.
        let before = market.backing - unsettled() - backingOf(amount);
        if (market.circulating <= EPS && before > EPS) {
          // Nobody holds a token, so nobody owns what was left: it is the creator's, not the next buyer's.
          market.orphaned += before;
          market.backing -= before;
          before = 0;
        }
        bought = Math.min(tokens, backedTokensFor({ backing: before + creditBacking(), circulating: market.circulating }, amount) * (1 + 1e-9) + 1e-9,
          Math.max(0, CREATOR_TOKEN_MAX_SUPPLY - market.circulating));
        market.trimmed += tokens - bought;
      } else {
        const fair = integratedBuyCost(market.circulating, tokens);
        bought = fair > amount * PAYOUT_SLIPPAGE ? tokens * (amount * PAYOUT_SLIPPAGE / fair) : tokens;
      }
      give(tx.from, bought);
      market.circulating += bought;
    } else if (tx.type === "custom_token_transfer" && m.currency === currency) {
      pass(tx.from, tx.to, amount);
    } else if (tx.type === "wallet_tip") {
      const move = creatorTipMove(tx);
      if (move?.tokenId === tokenId) pass(move.from, move.to, move.amount);
    }
  }
  market.backing = Math.max(0, market.backing - unsettled());
  const due = openingDue();
  const inCredits = creditBacking();
  let setAside = 0;
  for (const payments of unspent.values()) for (const p of payments) setAside += p.tokens;
  return {
    ...market,
    openingUnpaid: onCredits ? 0 : seedDue,
    openingDue: byCredits ? 0 : due,
    creditsDue: byCredits ? due : 0,
    creditBacking: inCredits,
    price: backedPrice({ backing: market.backing + inCredits, circulating: market.circulating }),
    room: Math.max(0, CREATOR_TOKEN_MAX_SUPPLY - market.circulating - setAside),
    held: (member) => held.get(member) ?? 0,
    waiting: (member) => owed.get(member) ?? 0,
  };
}
