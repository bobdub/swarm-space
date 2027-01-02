/**
 * What an account without a key may pay out, from the entry-proof fork on
 * (`ENTRY_PROOF_CUTOFF_MS`). The Market Vault, creator vaults, sale escrows,
 * pub tables and Trading Stands can't sign, so each payout has to match what
 * the ledger says is owed: who it goes to, what it answers, how much, once.
 * A payout no rule here knows is refused.
 *
 * Pure over the ledger so far, so every peer decides alike. That the SWARM or
 * token is there to move is checked in chain.ts.
 */
import { backedSellProceeds } from "./creatorPricing";
import { COMMUNITY_LAYER, CREATOR_CURRENCY_PREFIX, CREATOR_EARNINGS_LAYER, CREATOR_VAULT_PREFIX, creatorMarketOf, PAYOUT_SLIPPAGE, type CreatorMarket } from "./creatorMarketLedger";
import { vaultFromLedger } from "./creatorVaultLedger";
import { tokenRefFromCurrency } from "./deposits/tokenNetworks";
import { blockRequiresProof, COMMUNITY_POOL, isMemberAddress } from "./issuance";
import { isKeylessAccount } from "./ledgerRules";
import { MARKET_VAULT_FLOOR_SHARE, MARKET_VAULT_MAX_TRADE_SHARE, TOKEN_VIRTUAL_RESERVE } from "./marketVaultPricing";
import { isNativeVaultPayment, isNativeVaultPayout, isNativeVaultSale } from "./nativeVaultTrades";
import { SALE_ESCROW_PREFIX, sealedCoinExitStands } from "./sealedCoinLedger";
import { sharedPoolBalance, vaultCredits, vaultTokenHeld, vaultTotalsOf, VAULT_CREDITS_CURRENCY, type VaultLedgerSource } from "./poolLedger";
import { CREATOR_VAULT_CREATOR_SHARE, CREDIT_TO_SWARM_RATIO, type SwarmBlock, type SwarmTransaction } from "./types";
import { standPayoutStands } from "@/lib/world/tradingStand/standPayouts";
import { STAND_ADDRESS_PREFIX } from "@/lib/world/tradingStand/standTotals";
import { chestSpendStands, VILLAGE_CHEST_ADDRESS } from "@/lib/world/tradingStand/villageChest";
import { chestMayEnter, isKitty, kittyPays } from "@/lib/pub/quiz/quizLedger";

export const MARKET_ESCROW_PREFIX = SALE_ESCROW_PREFIX;
export const PUB_ESCROW_PREFIX = "pub-escrow:";

/**
 * Credits are kept on each member's device, so no peer can check that Credits
 * offered for SWARM were earned. What the Market Vault releases for Credits is
 * therefore limited: this share of its liquid SWARM a day, for everyone together.
 */
export const CREDIT_RELEASE_DAY_SHARE = 0.1;
export const CREDIT_RELEASE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** SWARM released for Credits, stamped with its block's time. */
export interface CreditRelease { at: number; amount: number }

export interface PayoutContext {
  /** Every entry before this one. */
  ledger: readonly SwarmTransaction[];
  /** SWARM in the Market Vault before this entry. */
  pool: number;
  /** SWARM in the paying account before this entry. */
  balance: number;
  /** Who signed the entry. */
  signer: string;
  /** Time of the block carrying it. */
  at: number;
  creditReleases: readonly CreditRelease[];
}

const EPS = 1e-6;
const PAYOUT_TYPES = new Set(["token_transfer", "custom_token_transfer", "credit_lock", "coin_transfer", "coin_market_settle", "coin_market_cancel"]);

/** An entry that leaves an account without a key and has no rule of its own elsewhere. */
export const isKeylessPayout = (tx: SwarmTransaction): boolean =>
  PAYOUT_TYPES.has(tx.type) && isKeylessAccount(tx.from) && !isNativeVaultPayout(tx);

/** SWARM the Market Vault releases for Credits, rather than for a payment on the ledger. */
export const isCreditRelease = (tx: SwarmTransaction): boolean =>
  tx.type === "credit_lock" && tx.from === COMMUNITY_POOL && !isNativeVaultPayout(tx) && Number(tx.meta?.creditsLocked) > 0;

const liquidOf = (pool: number) => Math.max(0, pool) * (1 - MARKET_VAULT_FLOOR_SHARE);

/** SWARM the Market Vault may still release for Credits at `at`. */
export function creditReleaseRoom(releases: readonly CreditRelease[], pool: number, at: number): number {
  const recent = releases.reduce((sum, r) => sum + (r.at > at - CREDIT_RELEASE_WINDOW_MS ? r.amount : 0), 0);
  return Math.max(0, liquidOf(pool + recent) * CREDIT_RELEASE_DAY_SHARE - recent);
}

/** Keep only what still counts towards the day's limit. */
export const recentReleases = (releases: readonly CreditRelease[], at: number): CreditRelease[] =>
  releases.filter((r) => r.at > at - CREDIT_RELEASE_WINDOW_MS);

/**
 * Refuse a release for Credits the ledger won't carry today, before any Credits
 * are taken. Counts this device's unmined releases too.
 */
export function assertCreditReleaseRoom(chain: Pick<VaultLedgerSource, "getChain" | "getPendingTransactions"> & VaultLedgerSource, swarm: number, now: number): void {
  if (!blockRequiresProof({ timestamp: new Date(now).toISOString() } as SwarmBlock)) return;
  const releases: CreditRelease[] = [];
  const blocks = chain.getChain();
  for (let i = blocks.length - 1; i >= 0; i--) {
    const at = Date.parse(blocks[i].timestamp);
    if (at <= now - CREDIT_RELEASE_WINDOW_MS) break;
    for (const tx of blocks[i].transactions ?? []) if (isCreditRelease(tx)) releases.push({ at, amount: Number(tx.amount) || 0 });
  }
  const mined = creditReleaseRoom(releases, sharedPoolBalance(chain), now);
  const waiting = chain.getPendingTransactions().reduce((sum, tx) => sum + (isCreditRelease(tx) ? Number(tx.amount) || 0 : 0), 0);
  const room = Math.max(0, mined - waiting);
  if (swarm > room + EPS) {
    throw new Error(`The Market Vault can release ${Math.floor(room * 1e4) / 1e4} more SWARM for Credits today. Nothing was charged. Try a smaller amount, or again tomorrow.`);
  }
}

/** The payment a vault payout answers: made by the member being paid, to the account paying. */
function paymentFor(ledger: readonly SwarmTransaction[], tx: SwarmTransaction): SwarmTransaction | null {
  const operationId = tx.meta?.operationId;
  if (typeof operationId !== "string" || !operationId || tx.meta?.tradeLeg !== "payout") return null;
  let payment: SwarmTransaction | null = null;
  for (const t of ledger) {
    if (t.meta?.operationId !== operationId) continue;
    // One payment is answered once, whatever it is answered with.
    if (t.from === tx.from && t.meta?.tradeLeg === "payout") return null;
    if (t.from === tx.to && t.to === tx.from && t.meta?.tradeLeg === "payment" && !isNativeVaultPayment(t) && !isNativeVaultSale(t)
      && (t.type === "token_transfer" || t.type === "custom_token_transfer")) payment ??= t;
  }
  return payment;
}

/** SWARM that this many of a market's tokens take out of what is behind them, after those the Market Vault bought. */
const worthOf = (market: CreatorMarket, tokens: number): number =>
  backedSellProceeds({ backing: market.backing + market.creditBacking, circulating: market.circulating, atMarket: market.held(COMMUNITY_POOL) }, tokens);

/** What a payment in a creator token is worth, if its payer held that much on the ledger. */
function creatorTokensPaid(ledger: readonly SwarmTransaction[], payment: SwarmTransaction): { worth: number } | null {
  const currency = String(payment.meta?.currency ?? "");
  if (!currency.startsWith(CREATOR_CURRENCY_PREFIX)) return null;
  const market = creatorMarketOf(ledger.slice(0, ledger.indexOf(payment)), currency.slice(CREATOR_CURRENCY_PREFIX.length));
  if (!market.creator || market.held(payment.from) + EPS < Number(payment.amount)) return null;
  // By what the vault would pay for them: at the price of a single token a large purchase could be sold here for more than it cost.
  return { worth: worthOf(market, Number(payment.amount)) };
}

function marketVaultPayoutStands(tx: SwarmTransaction, c: PayoutContext): boolean {
  const amount = Number(tx.amount);
  if (tx.type === "credit_lock" && isCreditRelease(tx)) {
    const credits = Number(tx.meta?.creditsLocked);
    // To the member spending the Credits, or into a creator vault they fund.
    if (tx.to !== c.signer && !tx.to.startsWith(CREATOR_VAULT_PREFIX)) return false;
    if (!Number.isFinite(credits) || credits + EPS < amount * CREDIT_TO_SWARM_RATIO) return false;
    // The vault's Credits grow by what a buy says it paid, so that can't run past the dearest price.
    if (tx.meta?.marketVault === true && (Number(tx.meta.paidAmount) !== credits
      || credits > Math.ceil(amount * CREDIT_TO_SWARM_RATIO * 2 * (1 + MARKET_VAULT_MAX_TRADE_SHARE / 2) * PAYOUT_SLIPPAGE))) return false;
    return amount <= creditReleaseRoom(c.creditReleases, c.pool, c.at) + 1e-5;
  }
  if (tx.type !== "credit_lock" && tx.type !== "custom_token_transfer") return false;
  if (tx.to !== c.signer) return false;
  const payment = paymentFor(c.ledger, tx);
  if (!payment) return false;
  const paid = Number(payment.amount);

  if (tx.type === "credit_lock") {
    // SWARM for a token paid in.
    if (payment.type !== "custom_token_transfer") return false;
    const liquid = liquidOf(c.pool);
    if (amount > liquid * MARKET_VAULT_MAX_TRADE_SHARE * PAYOUT_SLIPPAGE) return false;
    const currency = String(payment.meta?.currency ?? "");
    if (tokenRefFromCurrency(currency)) {
      const held = Math.max(0, vaultTokenHeld(vaultTotalsOf(c.ledger), currency) - paid);
      return amount <= (liquid * paid) / (TOKEN_VIRTUAL_RESERVE + held + paid) * PAYOUT_SLIPPAGE;
    }
    const creator = creatorTokensPaid(c.ledger, payment);
    return !!creator && amount <= creator.worth * PAYOUT_SLIPPAGE + EPS;
  }

  // Credits or a token for SWARM paid in.
  if (payment.type !== "token_transfer") return false;
  const totals = vaultTotalsOf(c.ledger);
  const currency = String(tx.meta?.currency ?? "");
  if (currency === VAULT_CREDITS_CURRENCY) {
    const reserve = vaultCredits(totals);
    const value = paid * CREDIT_TO_SWARM_RATIO;
    return amount <= reserve && amount <= (reserve * value) / (reserve + value) * PAYOUT_SLIPPAGE;
  }
  const held = vaultTokenHeld(totals, currency);
  if (amount > held * MARKET_VAULT_MAX_TRADE_SHARE * PAYOUT_SLIPPAGE) return false;
  if (tokenRefFromCurrency(currency)) {
    const liquid = liquidOf(c.pool - paid);
    return amount <= (held * paid) / (liquid + paid) * PAYOUT_SLIPPAGE;
  }
  if (!currency.startsWith(CREATOR_CURRENCY_PREFIX)) return false;
  const market = creatorMarketOf(c.ledger, currency.slice(CREATOR_CURRENCY_PREFIX.length));
  return !!market.creator && market.held(COMMUNITY_POOL) + EPS >= amount
    && amount <= paid / market.price * PAYOUT_SLIPPAGE;
}

/** Layer named on the Buyback Reserve a closing market gives to the community pool. */
export const MARKET_CLOSE_LAYER = "market-close-dissolve";

/**
 * SWARM a creator vault may still pass to the community pool: what is left of
 * the community share of its deposits, or, once, the Buyback Reserve when the
 * market closes. The Stability Floor and the creator's share never go there,
 * and a vault the ledger can't account for passes on nothing.
 */
export function creatorPoolPayoutLimit(ledger: readonly SwarmTransaction[], tokenId: string, layer: unknown): number {
  const { vault, explained } = vaultFromLedger(ledger, tokenId);
  if (!explained) return 0;
  if (layer === COMMUNITY_LAYER) return Math.max(0, vault.communityContributed - (vault.communityForwarded ?? 0));
  return layer === MARKET_CLOSE_LAYER && !vault.closed ? vault.buybackReserve : 0;
}

/** A closing market's payout to the pool. Its amount was right when it was signed; a sell-back that came first may have changed it. */
export const isMarketCloseDissolve = (tx: SwarmTransaction): boolean =>
  tx.type === "token_transfer" && tx.from.startsWith(CREATOR_VAULT_PREFIX) && tx.to === COMMUNITY_POOL && tx.meta?.layer === MARKET_CLOSE_LAYER;

/** The community's share leaving a creator vault. It follows a deposit, and one that has to wait never holds that deposit back. */
export const isCommunityShare = (tx: SwarmTransaction): boolean =>
  tx.type === "token_transfer" && tx.from.startsWith(CREATOR_VAULT_PREFIX) && tx.to === COMMUNITY_POOL && tx.meta?.layer === COMMUNITY_LAYER;

function creatorVaultPayoutStands(tx: SwarmTransaction, c: PayoutContext): boolean {
  if (tx.type !== "token_transfer") return false;
  const amount = Number(tx.amount);
  const market = creatorMarketOf(c.ledger, tx.from.slice(CREATOR_VAULT_PREFIX.length));
  if (!market.creator) return false;
  if (tx.to === COMMUNITY_POOL) {
    // The community's share can only go to the community, so whoever paid into the vault may pass it on. Closing is the creator's.
    return (tx.meta?.layer === COMMUNITY_LAYER || c.signer === market.creator) && amount <= creatorPoolPayoutLimit(c.ledger, tx.from.slice(CREATOR_VAULT_PREFIX.length), tx.meta?.layer) + EPS / 2;
  }
  if (tx.to !== c.signer) return false;
  if (tx.meta?.layer === CREATOR_EARNINGS_LAYER) {
    return c.signer === market.creator && market.earningsPaid + amount <= market.deposited * CREATOR_VAULT_CREATOR_SHARE + market.orphaned + 1e-4;
  }
  const tokens = Number(tx.meta?.tokens);
  if (!(tokens > 0) || market.held(tx.to) + EPS < tokens) return false;
  // What the tokens take out of the backing and no more: a dearer payout would come out of other holders' tokens.
  return amount <= worthOf(market, tokens) + EPS && amount <= market.backing + EPS;
}

/**
 * A sell-back to a creator vault. Its price was right when the seller signed
 * it; where another trade came first it may no longer be, and it is called
 * off, never paid at the old price or left waiting for a better one.
 */
export const isCreatorSellBack = (tx: SwarmTransaction): boolean =>
  tx.type === "token_transfer" && tx.from.startsWith(CREATOR_VAULT_PREFIX) && Number(tx.meta?.tokens) > 0 && tx.meta?.layer !== CREATOR_EARNINGS_LAYER;

function saleEscrowPayoutStands(tx: SwarmTransaction, c: PayoutContext): boolean {
  const sealed = sealedCoinExitStands(tx, c.ledger, c.signer);
  if (sealed !== null) return sealed;
  const listing = c.ledger.find((t) => t.type === "coin_market_list" && t.to === tx.from && Number(t.amount) > 0);
  if (!listing || Number(tx.amount) > Number(listing.amount) + EPS) return false;
  // The seller releases what they listed to the buyer.
  if (tx.type === "coin_market_settle") return c.signer === listing.from && isMemberAddress(tx.to);
  if (tx.type !== "coin_market_cancel" || tx.to !== listing.from) return false;
  // It goes back to the seller, on their word or the reserving buyer's.
  const listingId = tx.from.slice(MARKET_ESCROW_PREFIX.length);
  return c.signer === listing.from
    || c.ledger.some((t) => t.type === "coin_market_reserve" && t.from === c.signer && t.meta?.listingId === listingId);
}

/**
 * A pub pot goes to someone who bought in, on the word of someone else who
 * did. Who won is decided at the table, not on the ledger.
 */
function pubPayoutStands(tx: SwarmTransaction, c: PayoutContext): boolean {
  if (tx.type !== "token_transfer") return false;
  const players = new Set(c.ledger.filter((t) => t.type === "token_transfer" && t.to === tx.from && t.meta?.kind === "pub_buyin").map((t) => t.from));
  return players.has(tx.to) && players.has(c.signer) && (c.signer !== tx.to || players.size === 1);
}

/** Whether an entry out of an account without a key matches what the ledger says is owed. */
export function payoutStands(tx: SwarmTransaction, c: PayoutContext): boolean {
  // A coin container changing hands moves no SWARM.
  if (tx.type === "coin_transfer") return !tx.amount && !tx.fee;
  if (!(Number(tx.amount) > 0) || tx.fee) return false;
  if (tx.from === COMMUNITY_POOL) return marketVaultPayoutStands(tx, c);
  if (tx.from.startsWith(CREATOR_VAULT_PREFIX)) return creatorVaultPayoutStands(tx, c);
  if (tx.from.startsWith(MARKET_ESCROW_PREFIX)) return saleEscrowPayoutStands(tx, c);
  if (isKitty(tx.from)) return kittyPays(tx, c);
  if (tx.from.startsWith(PUB_ESCROW_PREFIX)) return pubPayoutStands(tx, c);
  // Which villager may enter, and when, is checked with every other quiz entry (`kittyTakes`).
  if (tx.from === VILLAGE_CHEST_ADDRESS && isKitty(tx.to)) return chestMayEnter(tx, c.balance);
  if (tx.from === VILLAGE_CHEST_ADDRESS && tx.to === COMMUNITY_POOL) return chestSpendStands(tx, c);
  if (tx.from.startsWith(STAND_ADDRESS_PREFIX)) return standPayoutStands(tx, c);
  return false;
}
