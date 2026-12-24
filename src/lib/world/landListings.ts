/**
 * landListings — land its owner has put up for sale.
 *
 * A listing is the seller's signed offer: these blocks, at this price, to
 * whoever pays it. The signature is given when the land is listed, so a sale
 * can finish while the seller is away (`landSales.ts`). Its id is the hash of
 * everything in it, so nobody, the seller included, can change what a buyer
 * paid for. A new price is a new listing.
 *
 * Each block names the title it is sold under (`landSales.landTitle`): an old
 * listing says nothing about land the same person bought back later.
 *
 * A cancellation is signed too, and final. It takes the listing down
 * everywhere, but it cannot undo a payment the ledger already holds, or a
 * seller could cancel after being paid.
 */
import { sha256 } from '@/lib/crypto';
import { networkNow } from '@/lib/time/networkClock';
import { canonicalJsonBytes } from '@/lib/utils/canonicalJson';
import { signWithIdentity, signedByOwner } from '@/lib/world/landClaimsStore';

export const LAND_LISTING_TYPE = 'land_listing';
export const LAND_LISTING_CANCEL_TYPE = 'land_listing_cancel';
const STORAGE_KEY = 'brain-land-listings-v1';
/** A listing comes down by itself after this long. */
export const LISTING_MS = 14 * 24 * 60 * 60_000;
/** A payment made in time may wait this long for a block to carry it. */
export const SETTLE_GRACE_MS = 7 * 24 * 60 * 60_000;
export const MAX_LISTING_BLOCKS = 400;
export const MIN_LISTING_PRICE = 0.01;
export const MAX_LISTING_PRICE = 1_000_000;
const MAX_LISTINGS = 2000;
const MAX_LISTINGS_PER_SELLER = 100;
const FUTURE_SLACK_MS = 5 * 60_000;

export interface ListedBlock { cx: number; cz: number; title: string }

export interface UnsignedListing {
  type: typeof LAND_LISTING_TYPE;
  sellerId: string;
  blocks: ListedBlock[];
  /** SWARM asked for all of it. */
  priceSwarm: number;
  /** What the market price was when it was listed. */
  marketSwarm: number;
  createdAt: number;
  expiresAt: number;
}

export interface LandListing extends UnsignedListing {
  /** Hash of the unsigned listing. */
  id: string;
  signerPublicKey: string;
  signature: string;
}

export interface UnsignedCancel {
  type: typeof LAND_LISTING_CANCEL_TYPE;
  listingId: string;
  sellerId: string;
  cancelledAt: number;
  /** The listing's own end, so the note can be dropped after it. */
  expiresAt: number;
}

export interface ListingCancel extends UnsignedCancel { signerPublicKey: string; signature: string }

export type ListingRecord = LandListing | ListingCancel;
export interface SigningIdentity { id: string; publicKey: string; privateKey: string }

const listings = new Map<string, LandListing>();
const cancels = new Map<string, ListingCancel>();
const listeners = new Set<() => void>();
let gossip: ((r: ListingRecord) => void) | null = null;
let hydrated = false;
let version = 0;

const cancelKey = (listingId: string, sellerId: string) => `${listingId}:${sellerId}`;
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

function unsignedListing(l: UnsignedListing): UnsignedListing {
  return {
    type: LAND_LISTING_TYPE,
    sellerId: l.sellerId,
    blocks: l.blocks.map(({ cx, cz, title }) => ({ cx, cz, title })),
    priceSwarm: l.priceSwarm,
    marketSwarm: l.marketSwarm,
    createdAt: l.createdAt,
    expiresAt: l.expiresAt,
  };
}

function unsignedCancel(c: UnsignedCancel): UnsignedCancel {
  return {
    type: LAND_LISTING_CANCEL_TYPE, listingId: c.listingId, sellerId: c.sellerId,
    cancelledAt: c.cancelledAt, expiresAt: c.expiresAt,
  };
}

export async function signListing(l: Omit<UnsignedListing, 'type' | 'sellerId'>, who: SigningIdentity): Promise<LandListing> {
  const unsigned = unsignedListing({ ...l, type: LAND_LISTING_TYPE, sellerId: who.id });
  const bytes = canonicalJsonBytes(unsigned);
  return {
    ...unsigned,
    id: await sha256(bytes),
    signerPublicKey: who.publicKey,
    signature: await signWithIdentity(bytes, who.privateKey),
  };
}

export async function signCancel(listing: LandListing, who: SigningIdentity, now = networkNow()): Promise<ListingCancel> {
  const unsigned = unsignedCancel({
    type: LAND_LISTING_CANCEL_TYPE, listingId: listing.id, sellerId: who.id, cancelledAt: now, expiresAt: listing.expiresAt,
  });
  return {
    ...unsigned,
    signerPublicKey: who.publicKey,
    signature: await signWithIdentity(canonicalJsonBytes(unsigned), who.privateKey),
  };
}

export function isListingShape(v: unknown): v is LandListing {
  const l = v as LandListing | null;
  return !!l && l.type === LAND_LISTING_TYPE
    && text(l.id, 64) && text(l.sellerId, 200) && text(l.signerPublicKey, 1024) && text(l.signature, 1024)
    && Number.isFinite(l.priceSwarm) && l.priceSwarm >= MIN_LISTING_PRICE && l.priceSwarm <= MAX_LISTING_PRICE
    && Number.isFinite(l.marketSwarm) && l.marketSwarm >= 0
    && Number.isFinite(l.createdAt) && l.createdAt > 0
    && Number.isFinite(l.expiresAt) && l.expiresAt > l.createdAt && l.expiresAt - l.createdAt <= LISTING_MS
    && Array.isArray(l.blocks) && l.blocks.length > 0 && l.blocks.length <= MAX_LISTING_BLOCKS
    && l.blocks.every((b) => !!b && Number.isInteger(b.cx) && Number.isInteger(b.cz) && text(b.title, 80))
    && new Set(l.blocks.map((b) => `${b.cx}:${b.cz}`)).size === l.blocks.length;
}

/** Is it whole, and did its seller sign exactly this? */
export async function verifyListing(v: unknown): Promise<boolean> {
  if (!isListingShape(v)) return false;
  const bytes = canonicalJsonBytes(unsignedListing(v));
  if ((await sha256(bytes)) !== v.id) return false;
  return signedByOwner(bytes, v.signature, v.signerPublicKey, v.sellerId);
}

function isCancelShape(v: unknown): v is ListingCancel {
  const c = v as ListingCancel | null;
  return !!c && c.type === LAND_LISTING_CANCEL_TYPE
    && text(c.listingId, 64) && text(c.sellerId, 200) && text(c.signerPublicKey, 1024) && text(c.signature, 1024)
    && Number.isFinite(c.cancelledAt) && c.cancelledAt > 0 && Number.isFinite(c.expiresAt);
}

/** Past the point where it could still matter to a sale. */
const spent = (expiresAt: number, now: number) => now > expiresAt + SETTLE_GRACE_MS;

function hydrate(): void {
  if (hydrated) return;
  hydrated = true;
  try {
    const list = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? '[]') as unknown;
    if (!Array.isArray(list)) return;
    const now = networkNow();
    // Stored records were verified when they arrived; shape-check only.
    for (const r of list) {
      if (isListingShape(r) && !spent(r.expiresAt, now)) listings.set(r.id, r);
      else if (isCancelShape(r) && !spent(r.expiresAt, now)) cancels.set(cancelKey(r.listingId, r.sellerId), r);
    }
  } catch { /* storage blocked or corrupt */ }
}

function changed(): void {
  version += 1;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify([...listings.values(), ...cancels.values()]));
  } catch { /* storage blocked or full */ }
  for (const fn of listeners) {
    try { fn(); } catch { /* noop */ }
  }
}

function prune(now: number): void {
  for (const [id, l] of listings) if (spent(l.expiresAt, now)) listings.delete(id);
  for (const [k, c] of cancels) if (spent(c.expiresAt, now)) cancels.delete(k);
}

function wanted(r: ListingRecord, now: number): boolean {
  if (spent(r.expiresAt, now)) return false;
  if (r.type === LAND_LISTING_CANCEL_TYPE) {
    return r.expiresAt - now <= LISTING_MS + FUTURE_SLACK_MS
      && !cancels.has(cancelKey(r.listingId, r.sellerId)) && cancels.size < MAX_LISTINGS;
  }
  if (listings.has(r.id) || r.createdAt - now > FUTURE_SLACK_MS || listings.size >= MAX_LISTINGS) return false;
  let mine = 0;
  for (const l of listings.values()) if (l.sellerId === r.sellerId) mine += 1;
  return mine < MAX_LISTINGS_PER_SELLER;
}

/** Take in listings and cancellations, from here or from a peer. Returns how many were new and kept. */
export async function acceptListingRecords(payload: unknown, now = networkNow()): Promise<number> {
  hydrate();
  prune(now);
  const fresh: ListingRecord[] = [];
  for (const raw of (Array.isArray(payload) ? payload : [payload]).slice(0, 2 * MAX_LISTINGS)) {
    if (isListingShape(raw)) {
      if (!wanted(raw, now) || !(await verifyListing(raw)) || !wanted(raw, now)) continue;
      const l: LandListing = { ...unsignedListing(raw), id: raw.id, signerPublicKey: raw.signerPublicKey, signature: raw.signature };
      listings.set(l.id, l);
      fresh.push(l);
    } else if (isCancelShape(raw)) {
      const c: ListingCancel = { ...unsignedCancel(raw), signerPublicKey: raw.signerPublicKey, signature: raw.signature };
      if (!wanted(c, now)) continue;
      if (!(await signedByOwner(canonicalJsonBytes(unsignedCancel(c)), c.signature, c.signerPublicKey, c.sellerId))) continue;
      cancels.set(cancelKey(c.listingId, c.sellerId), c);
      fresh.push(c);
    }
  }
  if (fresh.length > 0) {
    changed();
    for (const r of fresh) {
      try { gossip?.(r); } catch { /* noop */ }
    }
  }
  return fresh.length;
}

export function getListing(id: string): LandListing | null {
  hydrate();
  return listings.get(id) ?? null;
}

/** When its own seller took it down, or null. */
export function cancelledAt(l: Pick<LandListing, 'id' | 'sellerId'>): number | null {
  hydrate();
  return cancels.get(cancelKey(l.id, l.sellerId))?.cancelledAt ?? null;
}

/** Listings still up: not cancelled and not run out. Whether the land is still the seller's is for the market to say. */
export function listUpListings(now = networkNow()): LandListing[] {
  hydrate();
  return [...listings.values()].filter((l) => now <= l.expiresAt && cancelledAt(l) === null);
}

/** Everything held, for a newcomer. */
export function listListingRecords(): ListingRecord[] {
  hydrate();
  return [...listings.values(), ...cancels.values()];
}

export function listingsVersion(): number {
  hydrate();
  return version;
}

export function subscribeListings(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function attachListingGossip(fn: (r: ListingRecord) => void): void {
  gossip = fn;
}

export function _resetListingsForTest(): void {
  listings.clear();
  cancels.clear();
  gossip = null;
  hydrated = false;
  version += 1;
}
