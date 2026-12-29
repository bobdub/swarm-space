/**
 * Sealed coins on sale, read from the SWARM ledger alone, so every peer sees
 * the same coins at the same price.
 *
 * A sale is two locked amounts, each in a sale escrow without a key:
 *   1. The seller locks the coin: 1 SWARM, with the size and fingerprints of its data.
 *   2. A buyer locks the price.
 *   3. The seller's device releases the coin to that buyer.
 *   4. The data arrives, is checked against the fingerprints, and the buyer's
 *      device releases the price. The seller is paid then and not before.
 * Until step 3 either side takes its own back. After it, only the seller can
 * hand the price back, and only the buyer can pay it out.
 *
 * Price: the 1 SWARM in the coin, plus its data by weight on the curve the
 * Market Vault uses for MINTME and ETH. The vault's liquid SWARM faces the
 * weight that SWARM could seal (a coin is one SWARM and holds 1 GiB) plus the
 * weight on sale, so the more weight is waiting, the less each MB is worth.
 * Weight here is the sealed data (Lmin). Transfer times are a device's own
 * word, so they never set a price.
 */
import { COIN_WEIGHT_MB, coinWeight } from "./coinWeight";
import { ENGRAVING_CAPACITY_BYTES, ENGRAVING_MANUAL_MIN_BYTES } from "./engravingTiers";
import { isMemberAddress } from "./issuance";
import { marketVaultLayers } from "./marketVaultPricing";
import { poolDeltaFromTx } from "./poolLedger";
import type { SwarmTransaction } from "./types";

export const SALE_ESCROW_PREFIX = "market_escrow:";
export const SEALED_COIN_SALE = "sealed-coin";
export const SEALED_COIN_ORDER = "sealed-coin-order";
/** SWARM in a sealed coin. */
export const SEALED_COIN_SWARM = 1;
/** MB one SWARM can seal. */
export const SEALABLE_MB = ENGRAVING_CAPACITY_BYTES / COIN_WEIGHT_MB;
/** The pool moves between a buyer reading the price and paying it. */
const PRICE_SLACK = 0.98;

export interface SealedCoinSale {
  id: string;
  seller: string;
  coinId: string;
  bytes: number;
  entries: number;
  merkleRoot: string;
  /** Fingerprint of everything engraved, so what arrives can be checked. */
  recordHash: string;
  at: string;
  state: "open" | "sold" | "withdrawn";
  /** The order it was released to. */
  orderId?: string;
  buyer?: string;
}

export interface SealedCoinOrder {
  id: string;
  buyer: string;
  saleId: string;
  price: number;
  at: string;
  state: "open" | "paid" | "returned";
  /** Whether what it pays was the coin's price when it was made. */
  fair: boolean;
}

export interface SealedCoinMarket { sales: Map<string, SealedCoinSale>; orders: Map<string, SealedCoinOrder> }

const kindOf = (tx: SwarmTransaction) => tx.meta?.kind;
const isHash = (v: unknown): v is string => typeof v === "string" && /^[\da-f]{64}$/.test(v);

/** A sealed coin or the price of one leaving its escrow. */
export const isSealedCoinExit = (tx: SwarmTransaction): boolean =>
  (tx.type === "coin_market_settle" || tx.type === "coin_market_cancel") && tx.from.startsWith(SALE_ESCROW_PREFIX)
  && (kindOf(tx) === SEALED_COIN_SALE || kindOf(tx) === SEALED_COIN_ORDER);

/** SWARM for `bytes` of sealed data while `heldBytes` (these included) are on sale. */
export function sealedCoinPrice(pool: number, bytes: number, heldBytes: number): number {
  const { liquid } = marketVaultLayers({ poolBalance: pool, knownMined: 0 });
  const held = coinWeight(Math.max(bytes, heldBytes));
  const data = liquid > 0 ? (liquid * coinWeight(bytes)) / (liquid * SEALABLE_MB + held) : 0;
  return Math.round((SEALED_COIN_SWARM + data) * 1e6) / 1e6;
}

/** Sealed data on sale. */
export function weightOnSale(market: SealedCoinMarket): number {
  let bytes = 0;
  for (const s of market.sales.values()) if (s.state === "open") bytes += s.bytes;
  return bytes;
}

function readSale(tx: SwarmTransaction, id: string): SealedCoinSale | null {
  const m = tx.meta ?? {};
  const bytes = Number(m.bytes);
  const entries = Number(m.entries);
  if (Math.abs(Number(tx.amount) - SEALED_COIN_SWARM) > 1e-9 || typeof m.coinId !== "string" || !m.coinId) return null;
  if (!Number.isInteger(bytes) || bytes < ENGRAVING_MANUAL_MIN_BYTES || bytes > ENGRAVING_CAPACITY_BYTES) return null;
  if (!Number.isInteger(entries) || entries < 1 || !isHash(m.merkleRoot) || !isHash(m.recordHash)) return null;
  return { id, seller: tx.from, coinId: m.coinId, bytes, entries, merkleRoot: m.merkleRoot, recordHash: m.recordHash, at: tx.timestamp, state: "open" };
}

/** A fold over the ledger that can be resumed with later entries. */
export interface SealedCoinFold {
  market: SealedCoinMarket;
  used: Set<string>;
  /** SWARM in the Market Vault so far, as `stepVaultTotals` counts it. */
  pool: number;
}
export const newSealedCoinFold = (): SealedCoinFold => ({ market: { sales: new Map(), orders: new Map() }, used: new Set(), pool: 0 });

export function stepSealedCoins(fold: SealedCoinFold, tx: SwarmTransaction): void {
  readEntry(fold, tx);
  const delta = poolDeltaFromTx(tx);
  if (Number.isFinite(delta)) fold.pool = Math.max(0, fold.pool + delta);
}

/** Every sealed coin put on sale and every order for one, in ledger order. */
export function sealedCoinMarketOf(ledger: readonly SwarmTransaction[]): SealedCoinMarket {
  const fold = newSealedCoinFold();
  for (const tx of ledger) stepSealedCoins(fold, tx);
  return fold.market;
}

function readEntry({ market, used, pool }: SealedCoinFold, tx: SwarmTransaction): void {
  if (tx.type === "coin_market_list" && tx.to.startsWith(SALE_ESCROW_PREFIX) && isMemberAddress(tx.from)) {
    const id = tx.to.slice(SALE_ESCROW_PREFIX.length);
    // The first entry into an escrow says what it is for.
    if (used.has(id)) return;
    used.add(id);
    if (kindOf(tx) === SEALED_COIN_SALE) {
      const sale = readSale(tx, id);
      if (sale) market.sales.set(id, sale);
    } else if (kindOf(tx) === SEALED_COIN_ORDER && Number(tx.amount) > 0) {
      const saleId = String(tx.meta?.saleId ?? "");
      const sale = market.sales.get(saleId);
      market.orders.set(id, {
        id, buyer: tx.from, saleId, price: Number(tx.amount), at: tx.timestamp, state: "open",
        fair: !!sale && sale.state === "open" && sale.seller !== tx.from
          && Number(tx.amount) >= sealedCoinPrice(pool, sale.bytes, weightOnSale(market)) * PRICE_SLACK,
      });
    }
    return;
  }
  if (typeof tx.from !== "string" || !tx.from.startsWith(SALE_ESCROW_PREFIX) || !(Number(tx.amount) > 0)) return;
  const id = tx.from.slice(SALE_ESCROW_PREFIX.length);
  const sale = market.sales.get(id);
  const order = market.orders.get(id);
  if (tx.type === "coin_market_settle") {
    if (sale?.state === "open") Object.assign(sale, { state: "sold", buyer: tx.to, orderId: String(tx.meta?.orderId ?? "") });
    if (order?.state === "open") order.state = "paid";
  } else if (tx.type === "coin_market_cancel") {
    if (sale?.state === "open") sale.state = "withdrawn";
    if (order?.state === "open") order.state = "returned";
  }
}

/** Whether the order `o` was the one a coin was released to. */
export const wonCoin = (market: SealedCoinMarket, o: SealedCoinOrder): boolean => {
  const sale = market.sales.get(o.saleId);
  return sale?.state === "sold" && sale.orderId === o.id && sale.buyer === o.buyer;
};

/**
 * Whether a sealed coin or its price may leave the escrow it is in. Null when
 * `escrow` holds neither, and the rules of other sales apply.
 */
export function sealedCoinExitStands(tx: SwarmTransaction, ledger: readonly SwarmTransaction[], signer: string): boolean | null {
  const id = tx.from.slice(SALE_ESCROW_PREFIX.length);
  const first = ledger.find((t) => t.type === "coin_market_list" && t.to === tx.from);
  if (!first || (kindOf(first) !== SEALED_COIN_SALE && kindOf(first) !== SEALED_COIN_ORDER)) return null;
  // All of it leaves at once, under the name it came in by.
  if (kindOf(tx) !== kindOf(first) || Math.abs(Number(tx.amount) - Number(first.amount)) > 1e-9) return false;
  const market = sealedCoinMarketOf(ledger);
  const settles = tx.type === "coin_market_settle";
  if (!settles && (tx.type !== "coin_market_cancel" || tx.to !== first.from)) return false;

  const order = market.orders.get(settles && market.sales.has(id) ? String(tx.meta?.orderId ?? "") : id);
  const sale = market.sales.get(id);
  if (sale) {
    if (sale.state !== "open" || signer !== sale.seller) return false;
    // Released only to a buyer whose price is locked for this very coin.
    return !settles || (!!order && order.state === "open" && order.saleId === id && order.buyer === tx.to && order.buyer !== sale.seller);
  }
  if (!order) return !settles && signer === first.from;
  if (order.state !== "open") return false;
  const seller = market.sales.get(order.saleId)?.seller;
  if (settles) return signer === order.buyer && wonCoin(market, order) && tx.to === seller;
  // Once the coin is the buyer's, only its seller can give the price back.
  return signer === (wonCoin(market, order) ? seller : order.buyer);
}
