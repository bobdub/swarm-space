/**
 * landSales — who land belongs to once it can change hands.
 *
 * A fresh claim is still settled by `landClaimsStore`: the earliest wins. A
 * sale never touches that claim. It is a `land_transfer` laid on top of it,
 * made of two signatures: the seller's on the listing (these blocks, at this
 * price, to whoever pays) and the buyer's on the payment, which names the
 * listing. Each block's owner is found by starting at its claim and following
 * the sales made under each title in turn (`holdingAt`).
 *
 * A payment counts only once this device's ledger holds it. When two people
 * pay for the same land, the payment in the earlier block wins, so nobody can
 * take land back with a payment dated in the past; until a block carries one,
 * the earlier stamp stands for the time being. The one who lost out has a
 * deed (`boundaryMarker.ts`) and gets the nearest free block for each block lost.
 *
 * Land its owner has paved is a road, public for good (`landRoads.ts`), and has
 * no title to sell. Only a sale already under way goes ahead of the paving: one
 * paid before it, or whose payment a block holds, so no buyer pays for nothing.
 *
 * SWARM payments are signed, funded wallet transfers every peer checks.
 * Credits live on each member's device, so peers can check only the buyer's
 * signature and the amount, as with every other Credits record.
 */
import { NATIVE_ASSET_ID } from "@/lib/blockchain/network";
import { VAULT_CREDITS_CURRENCY } from '@/lib/blockchain/poolLedger';
import { CREDIT_TO_SWARM_RATIO, type SwarmBlock, type SwarmTransaction } from '@/lib/blockchain/types';
import { networkNow } from '@/lib/time/networkClock';
import {
  bumpLandClaims, getLandClaim, landCellKey, landClaimsVersion, listLandClaims, type LandClaim, type LandHolding,
} from '@/lib/world/landClaimsStore';
import {
  SETTLE_GRACE_MS, cancelledAt, getListing, isListingShape, subscribeListings, verifyListing, type LandListing,
} from '@/lib/world/landListings';
import { anyLandRoads, pavingBroken, roadLaidAt } from '@/lib/world/landRoads';

export const LAND_TRANSFER_TYPE = 'land_transfer';
const STORAGE_KEY = 'brain-land-sales-v1';
const MAX_SALES = 10_000;
/** Sales whose payment this ledger doesn't hold (yet). */
const MAX_UNPAID = 500;

export interface LandTransfer {
  type: typeof LAND_TRANSFER_TYPE;
  listing: LandListing;
  /** The buyer's signed ledger entry; `meta.landSale` is the listing's id. */
  payment: SwarmTransaction;
}

/** Where the ledger holds a payment: in a block, still waiting for one, or nowhere. */
export type PaymentSpot = { block: number; order: number; at: number } | 'pending' | null;

interface HeldSale { sale: LandTransfer; spot: PaymentSpot }

export interface SaleStep {
  from: string;
  to: string;
  /** When it was paid (ms). */
  paidAt: number;
  /** This block's share of the price (SWARM). */
  priceSwarm: number;
  title: string;
  /** False while the payment waits for a block. */
  settled: boolean;
}

export interface LedgerView {
  getChain(): SwarmBlock[];
  getPendingTransactions(): SwarmTransaction[];
}

/** Keyed by the payment's signature, which nobody else can make. */
const sales = new Map<string, HeldSale>();
let byCell = new Map<string, HeldSale[]>();
let gossip: ((s: LandTransfer) => void) | null = null;
let hydrated = false;
let steps = new Map<string, SaleStep[]>();
let stepsFor = -1;

const paidAtOf = (tx: SwarmTransaction) => Date.parse(tx.timestamp);
export const landTitle = (claim: Pick<LandClaim, 'claimedAt'>) => `claim:${claim.claimedAt}`;
export const saleTitle = (tx: Pick<SwarmTransaction, 'signature'>) => `sale:${tx.signature.slice(0, 40)}`;

// ── Checking ────────────────────────────────────────────────────────────

export function isCreditsPayment(tx: SwarmTransaction): boolean {
  return tx.type === 'custom_token_transfer' && tx.meta?.currency === VAULT_CREDITS_CURRENCY;
}

/** Does this payment name the listing, go to its seller and cover its price? Signatures are checked apart. */
function coversListing(tx: SwarmTransaction, l: LandListing): boolean {
  if (!tx || typeof tx !== 'object' || tx.meta?.landSale !== l.id) return false;
  if (tx.to !== l.sellerId || !tx.from || tx.from === l.sellerId || tx.fee !== 0) return false;
  if (typeof tx.id !== 'string' || !tx.id || tx.id.length > 128 || typeof tx.signature !== 'string' || !tx.signature) return false;
  const paidAt = paidAtOf(tx);
  if (!Number.isFinite(paidAt) || paidAt > l.expiresAt) return false;
  const amount = Number(tx.amount);
  if (isCreditsPayment(tx)) {
    // The rate moves with the Market, never below this (`spotCreditsPerSwarm`).
    return Number.isSafeInteger(amount) && amount >= Math.ceil(l.priceSwarm * CREDIT_TO_SWARM_RATIO - 1e-6);
  }
  return tx.type === 'wallet_tip' && tx.meta?.assetId === NATIVE_ASSET_ID && amount >= l.priceSwarm - 1e-9;
}

export async function verifyTransfer(v: unknown): Promise<boolean> {
  const s = v as LandTransfer | null;
  if (!s || s.type !== LAND_TRANSFER_TYPE || !isListingShape(s.listing) || !coversListing(s.payment, s.listing)) return false;
  if (!(await verifyListing(s.listing))) return false;
  const { verifyLedgerSignature, verifyWalletTip } = await import('@/lib/blockchain/wallets/tipSignature');
  return isCreditsPayment(s.payment) ? verifyLedgerSignature(s.payment) : verifyWalletTip(s.payment);
}

// ── Storage ─────────────────────────────────────────────────────────────

function hydrate(): void {
  if (hydrated) return;
  hydrated = true;
  try {
    const list = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? '[]') as unknown;
    // Stored sales were verified when they arrived; shape-check only.
    if (Array.isArray(list)) {
      for (const h of list as HeldSale[]) {
        if (isListingShape(h?.sale?.listing) && coversListing(h.sale.payment, h.sale.listing)) sales.set(h.sale.payment.signature, h);
      }
    }
  } catch { /* storage blocked or corrupt */ }
  index();
}

function index(): void {
  byCell = new Map();
  for (const h of sales.values()) {
    for (const b of h.sale.listing.blocks) {
      const k = landCellKey(b.cx, b.cz);
      const at = byCell.get(k);
      if (at) at.push(h); else byCell.set(k, [h]);
    }
  }
}

function changed(): void {
  try { globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify([...sales.values()])); } catch { /* storage blocked or full */ }
  index();
  // Ownership changed for everything that reads the claims.
  bumpLandClaims();
}

// ── Ownership ───────────────────────────────────────────────────────────

/** May this sale count? A payment in a block beats a cancellation; one still waiting does not. */
function counts(h: HeldSale): boolean {
  const { listing, payment } = h.sale;
  if (h.spot === null) return false;
  if (h.spot !== 'pending') return h.spot.at <= listing.expiresAt + SETTLE_GRACE_MS;
  const off = cancelledAt(listing);
  return off === null || paidAtOf(payment) < off;
}

/** Which of two sales of the same land stands. */
function before(a: HeldSale, b: HeldSale): number {
  const settled = (h: HeldSale) => (h.spot && h.spot !== 'pending' ? h.spot : null);
  const sa = settled(a), sb = settled(b);
  if (sa && sb) return sa.block - sb.block || sa.order - sb.order;
  if (sa || sb) return sa ? -1 : 1;
  const pa = a.sale.payment, pb = b.sale.payment;
  return paidAtOf(pa) - paidAtOf(pb) || (pa.signature < pb.signature ? -1 : 1);
}

/** Every sale that stands on a block, in the order it changed hands. */
export function salesOf(cx: number, cz: number): readonly SaleStep[] {
  hydrate();
  if (stepsFor !== landClaimsVersion()) { steps = new Map(); stepsFor = landClaimsVersion(); }
  const key = landCellKey(cx, cz);
  const held = byCell.get(key);
  const claim = held && getLandClaim(cx, cz);
  if (!held || !claim || claim.kind === 'road') return [];
  const known = steps.get(key);
  if (known) return known;

  const out: SaleStep[] = [];
  const left = new Set(held.filter(counts));
  let owner = claim.ownerId;
  let title = landTitle(claim);
  for (;;) {
    const next = [...left].filter((h) => h.sale.listing.sellerId === owner
      && h.sale.listing.blocks.some((b) => b.cx === cx && b.cz === cz && b.title === title)).sort(before)[0];
    if (!next) break;
    const laidAt = roadLaidAt(cx, cz, owner, title);
    if (laidAt !== null && next.spot === 'pending' && paidAtOf(next.sale.payment) >= laidAt) break;
    left.delete(next);
    const { listing, payment } = next.sale;
    title = saleTitle(payment);
    out.push({
      from: owner, to: payment.from, paidAt: paidAtOf(payment), title,
      priceSwarm: listing.priceSwarm / listing.blocks.length,
      settled: next.spot !== 'pending',
    });
    owner = payment.from;
  }
  steps.set(key, out);
  return out;
}

/** The claim on a block with its present owner and what they paid. */
function ownedAt(cx: number, cz: number): LandClaim | null {
  const claim = getLandClaim(cx, cz);
  const last = claim && salesOf(cx, cz).at(-1);
  return claim && last ? { ...claim, ownerId: last.to, priceSwarm: last.priceSwarm } : claim;
}

/** When a block became public ground: its owner paved it, or it was laid as road in the first place. Null when it isn't. */
export function publicSince(cx: number, cz: number): number | null {
  const held = ownedAt(cx, cz);
  if (!held) return null;
  if (held.kind === 'road') return held.claimedAt;
  return roadLaidAt(cx, cz, held.ownerId, salesOf(cx, cz).at(-1)?.title ?? landTitle(held));
}

/** A block as it stands today: its present owner's, or the public ground they made of it. */
export function holdingAt(cx: number, cz: number): LandHolding | null {
  const held = ownedAt(cx, cz);
  const since = publicSince(cx, cz);
  if (!held || since === null) return held;
  return { ...held, kind: 'road', ...(pavingBroken(cx, cz, since) ? { bare: true as const } : null) };
}

/** Did they hold this private block at that time: is it theirs now, or did they sell it afterwards? */
export function heldWhen(cx: number, cz: number, ownerId: string, at: number): boolean {
  const held = holdingAt(cx, cz);
  if (!held || held.kind === 'road') return false;
  return held.ownerId === ownerId || salesOf(cx, cz).some((s) => s.from === ownerId && at <= s.paidAt);
}

export function listHoldings(): LandHolding[] {
  hydrate();
  const claims = listLandClaims();
  return sales.size === 0 && !anyLandRoads() ? claims : claims.map((c) => holdingAt(c.cx, c.cz) ?? c);
}

/** The title a block is held under now, for a new listing. A road has none. */
export function titleAt(cx: number, cz: number): string | null {
  const claim = holdingAt(cx, cz);
  if (!claim || claim.kind === 'road') return null;
  return salesOf(cx, cz).at(-1)?.title ?? landTitle(claim);
}

/** Did `ownerId` sell this block on? `waiting` while the buyer's payment is not in a block. */
export function soldBy(cx: number, cz: number, ownerId: string): 'settled' | 'waiting' | null {
  const all = salesOf(cx, cz);
  if (all.length === 0 || all[all.length - 1].to === ownerId) return null;
  const step = all.find((s) => s.from === ownerId);
  return step ? (step.settled ? 'settled' : 'waiting') : null;
}

/** Whose something built on a block is now: it goes with the land, sale by sale. */
export function ownerAfterSales(cx: number, cz: number, builderId: string, builtAt: number): string {
  let ownerId = builderId;
  for (const s of salesOf(cx, cz)) if (s.from === ownerId && builtAt <= s.paidAt) ownerId = s.to;
  return ownerId;
}

export function anySales(): boolean {
  hydrate();
  return sales.size > 0;
}

/** Where the payment with this signature stands, or undefined when the sale is not known. */
export function saleSpot(paymentSignature: string): PaymentSpot | undefined {
  hydrate();
  return sales.get(paymentSignature)?.spot;
}

export function listTransfers(): LandTransfer[] {
  hydrate();
  return [...sales.values()].filter((h) => h.spot !== null).map((h) => h.sale);
}

// ── The ledger ──────────────────────────────────────────────────────────

interface LandPayments { length: number; tip: string; found: Map<string, { tx: SwarmTransaction; spot: Exclude<PaymentSpot, null> }> }
const scanned = new WeakMap<object, LandPayments>();

/** Every land payment the ledger holds. Mined blocks are read once and carried on from the last tip. */
function landPayments(ledger: LedgerView): LandPayments['found'] {
  const chain = ledger.getChain();
  const last = scanned.get(ledger);
  const goesOn = !!last && last.length > 0 && chain[last.length - 1]?.hash === last.tip;
  const found: LandPayments['found'] = goesOn ? last.found : new Map();
  for (let i = goesOn ? last.length : 0; i < chain.length; i++) {
    (chain[i].transactions ?? []).forEach((tx, order) => {
      if (typeof tx.meta?.landSale !== 'string' || !tx.signature || found.has(tx.signature)) return;
      found.set(tx.signature, { tx, spot: { block: chain[i].index, order, at: Date.parse(chain[i].timestamp) } });
    });
  }
  scanned.set(ledger, { length: chain.length, tip: chain[chain.length - 1]?.hash ?? '', found });
  const all = new Map(found);
  for (const tx of ledger.getPendingTransactions()) {
    if (typeof tx.meta?.landSale === 'string' && tx.signature && !all.has(tx.signature)) all.set(tx.signature, { tx, spot: 'pending' });
  }
  return all;
}

const sameSpot = (a: PaymentSpot, b: PaymentSpot) => a === b
  || (!!a && !!b && a !== 'pending' && b !== 'pending' && a.block === b.block && a.order === b.order && a.at === b.at);

let settling: Promise<void> = Promise.resolve();
/** One at a time, so a sale is never judged by a half-read ledger. */
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const run = settling.then(fn, fn);
  settling = run.then(() => undefined, () => undefined);
  return run;
}

/**
 * Bring every sale into line with the ledger. A payment for a known listing
 * makes its sale here even if the sale itself never arrived, so land that was
 * paid for is never lost to a dropped message or a closed tab. `offer` puts a
 * payment this ledger has not seen on it. Returns true when anything changed.
 */
export function settleSales(ledger: LedgerView, offer?: (tx: SwarmTransaction) => Promise<boolean>): Promise<boolean> {
  return inTurn(async () => {
    hydrate();
    let moved = false;
    const seen = landPayments(ledger);
    for (const [signature, { tx, spot }] of seen) {
      if (sales.has(signature) || sales.size >= MAX_SALES) continue;
      const listing = getListing(String(tx.meta?.landSale));
      const sale: LandTransfer | null = listing && { type: LAND_TRANSFER_TYPE, listing, payment: tx };
      if (!sale || !(await verifyTransfer(sale))) continue;
      sales.set(signature, { sale, spot });
      moved = true;
      tell(sale);
    }
    if (offer) {
      for (const [signature, h] of sales) {
        if (!seen.has(signature)) await offer(h.sale.payment).catch(() => false);
      }
    }
    const now = offer ? landPayments(ledger) : seen;
    for (const [signature, h] of sales) {
      const spot = now.get(signature)?.spot ?? null;
      if (sameSpot(h.spot, spot)) continue;
      h.spot = spot;
      moved = true;
    }
    // Never paid here, and too late to be.
    const cutoff = networkNow() - SETTLE_GRACE_MS;
    for (const [signature, h] of sales) {
      if (h.spot === null && h.sale.listing.expiresAt < cutoff) { sales.delete(signature); moved = true; }
    }
    if (moved) changed();
    return moved;
  });
}

function tell(s: LandTransfer): void {
  try { gossip?.(s); } catch { /* noop */ }
}

/** Take in sales, made here or sent by a peer. They count once `settleSales` finds the payment. Returns how many were new. */
export async function acceptTransfers(payload: unknown): Promise<number> {
  hydrate();
  const fresh: LandTransfer[] = [];
  for (const raw of (Array.isArray(payload) ? payload : [payload]).slice(0, MAX_SALES)) {
    const signature = (raw as LandTransfer | null)?.payment?.signature;
    const room = () => sales.size < MAX_SALES && [...sales.values()].filter((h) => h.spot === null).length < MAX_UNPAID;
    if (typeof signature !== 'string' || sales.has(signature) || !room()) continue;
    if (!(await verifyTransfer(raw)) || sales.has(signature)) continue;
    const { listing, payment } = raw as LandTransfer;
    const sale: LandTransfer = { type: LAND_TRANSFER_TYPE, listing, payment };
    sales.set(signature, { sale, spot: null });
    fresh.push(sale);
  }
  if (fresh.length > 0) {
    changed();
    fresh.forEach(tell);
  }
  return fresh.length;
}

export function attachTransferGossip(fn: (s: LandTransfer) => void): void {
  gossip = fn;
}

// A cancellation can decide a sale whose payment is still waiting.
subscribeListings(() => { if (hydrated && sales.size > 0) bumpLandClaims(); });

export function _resetLandSalesForTest(): void {
  sales.clear();
  byCell = new Map();
  steps = new Map();
  stepsFor = -1;
  gossip = null;
  hydrated = false;
}
