/**
 * realEstateMarket — listing land, buying it, and taking it off the market.
 *
 * The seller signs an offer when they list (`landListings.ts`); the buyer pays
 * the whole price straight to the seller, in SWARM or Credits, and that
 * payment completes the sale (`landSales.ts`). So the seller may be away. All
 * of it goes to the seller: nothing is burned and no fee is taken.
 */
import { NATIVE_ASSET_ID } from "@/lib/blockchain/network";
import { getCachedPrivateKey, getCurrentUser } from '@/lib/auth';
import { VAULT_CREDITS_CURRENCY, sharedMarketVaultState } from '@/lib/blockchain/poolLedger';
import { spotCreditsPerSwarm } from '@/lib/blockchain/marketVaultPricing';
import { CREDIT_TO_SWARM_RATIO, type SwarmTransaction } from '@/lib/blockchain/types';
import { networkNow } from '@/lib/time/networkClock';
import { networkIso } from '@/lib/time/networkStamp';
import { BLANK_BAR_ID, TRADING_STAND_ID, USER_HOUSE_ID } from '@/lib/brain/prefabHouseCatalog';
import { addPurchaseDeeds } from '@/lib/world/boundaryMarker';
import { setBuildHeir } from '@/lib/world/buildOwnership';
import {
  LISTING_MS, MAX_LISTING_BLOCKS, MAX_LISTING_PRICE, MIN_LISTING_PRICE,
  acceptListingRecords, cancelledAt, listUpListings, signCancel, signListing,
  type LandListing, type SigningIdentity,
} from '@/lib/world/landListings';
import {
  LAND_TRANSFER_TYPE, acceptTransfers, anySales, holdingAt, isCreditsPayment, listTransfers, ownerAfterSales, settleSales, titleAt,
} from '@/lib/world/landSales';
import { landClaimsVersion } from '@/lib/world/landClaimsStore';
import { landHoldings } from '@/lib/world/landFences';
import { normalToTangent } from '@/lib/world/landGrid';
import { cellInRect, loadLandPlots, plotKind, tangentToCell } from '@/lib/world/landPlots';
import { placementLocalDir } from '@/lib/world/placementController';
import { offlineSpendProblem } from '@/lib/world/playMode';
import { appraiseLand, type Block } from '@/lib/world/realEstateAppraisal';
import { standingStructures } from '@/lib/world/standingStructures';
import { footprintCells } from '@/lib/world/structureRules';
import { buildingShape } from '@/lib/world/structureShape';
import { isMainBrainScope } from '@/lib/world/placementActivity';
import type { PlacementRecord } from '@/lib/world/worldPlacementsStore';

export type LandCurrency = 'SWARM' | 'CREDITS';

const has = (blocks: readonly Block[], b: Block) => blocks.some((x) => x.cx === b.cx && x.cz === b.cz);

async function identity(verb: string): Promise<SigningIdentity> {
  const user = getCurrentUser();
  if (!user?.publicKey) throw new Error(`Sign in to ${verb} land.`);
  const privateKey = await getCachedPrivateKey().catch(() => null);
  if (!privateKey) throw new Error(`Unlock your account to ${verb} land.`);
  return { id: user.id, publicKey: user.publicKey, privateKey };
}

// ── Reading the market ──────────────────────────────────────────────────

/** Is all of it still the seller's, under the titles they listed? */
export function isForSale(l: LandListing, now = networkNow()): boolean {
  return now <= l.expiresAt && cancelledAt(l) === null
    && l.blocks.every((b) => holdingAt(b.cx, b.cz)?.ownerId === l.sellerId && titleAt(b.cx, b.cz) === b.title);
}

/** Everything that can be bought now, newest first. */
export function openListings(now = networkNow()): LandListing[] {
  return listUpListings(now).filter((l) => isForSale(l, now)).sort((a, b) => b.createdAt - a.createdAt);
}

export interface OwnLand { key: string; blocks: Block[]; centre: { tx: number; tz: number } }

/** Each separate piece of private land `ownerId` holds by signed claim, largest first. */
export function ownLand(ownerId: string): OwnLand[] {
  const plots = loadLandPlots().filter((p) => p.ownerId === ownerId && plotKind(p) === 'private');
  return landHoldings(plots).map((h) => {
    // A holding is known by its edges; walk in from them.
    const own = (b: Block) => plots.some((p) => cellInRect(b.cx, b.cz, p.cellRect));
    const seen = new Map<string, Block>();
    const queue: Block[] = h.edges.map(({ cx, cz }) => ({ cx, cz }));
    for (let b = queue.pop(); b; b = queue.pop()) {
      const k = `${b.cx}:${b.cz}`;
      if (seen.has(k) || !own(b)) continue;
      seen.set(k, b);
      queue.push({ cx: b.cx + 1, cz: b.cz }, { cx: b.cx - 1, cz: b.cz }, { cx: b.cx, cz: b.cz + 1 }, { cx: b.cx, cz: b.cz - 1 });
    }
    return { key: h.key, centre: h.centre, blocks: [...seen.values()].filter((b) => titleAt(b.cx, b.cz) !== null) };
  }).filter((h) => h.blocks.length > 0).sort((a, b) => b.blocks.length - a.blocks.length);
}

// ── Selling ─────────────────────────────────────────────────────────────

/** Why these blocks can't be listed by `ownerId`, or null when they can. */
export function listingProblem(blocks: readonly Block[], ownerId: string): string | null {
  if (blocks.length === 0) return 'Choose some land to sell.';
  if (blocks.length > MAX_LISTING_BLOCKS) return `One listing holds up to ${MAX_LISTING_BLOCKS} blocks.`;
  if (!blocks.every((b) => holdingAt(b.cx, b.cz)?.ownerId === ownerId && titleAt(b.cx, b.cz) !== null)) return 'You can only sell land you own.';
  if (openListings().some((l) => l.blocks.some((b) => has(blocks, b)))) return 'Some of this land is already for sale.';
  for (const s of standingStructures()) {
    const shape = buildingShape(s.prefabId);
    if (!shape) continue;
    const under = footprintCells(s.localNormal, s.yaw, shape, s.world);
    const inside = under.filter((c) => has(blocks, c)).length;
    if (inside > 0 && inside < under.length) {
      return `A ${s.prefabId === BLANK_BAR_ID ? 'bar' : s.prefabId === USER_HOUSE_ID ? 'house' : 'building'} stands partly on this land. Sell all the land under it together.`;
    }
  }
  return null;
}

/** Put land up for sale at the seller's own price; the market price goes with it for buyers to compare. */
export async function listLand(blocks: readonly Block[], priceSwarm: number): Promise<LandListing> {
  const who = await identity('sell');
  const price = Math.round(priceSwarm * 100) / 100;
  if (!(price >= MIN_LISTING_PRICE && price <= MAX_LISTING_PRICE)) throw new Error('Enter a price in SWARM.');
  const problem = listingProblem(blocks, who.id);
  if (problem) throw new Error(problem);
  const now = networkNow();
  const listing = await signListing({
    blocks: blocks.map(({ cx, cz }) => ({ cx, cz, title: titleAt(cx, cz) as string })),
    priceSwarm: price,
    marketSwarm: appraiseLand(blocks).price,
    createdAt: now,
    expiresAt: now + LISTING_MS,
  }, who);
  if ((await acceptListingRecords(listing)) === 0) throw new Error('This land could not be listed.');
  return listing;
}

export async function cancelListing(listing: LandListing): Promise<void> {
  const who = await identity('manage');
  if (listing.sellerId !== who.id) throw new Error('Only the seller can take this down.');
  await acceptListingRecords(await signCancel(listing, who));
}

// ── Buying ──────────────────────────────────────────────────────────────

async function readyChain() {
  const { getSwarmChain } = await import('@/lib/blockchain/chain');
  const chain = getSwarmChain();
  await chain.whenReady();
  return chain;
}

/** Credits for one SWARM at the Market's live rate. */
export async function creditsPerSwarm(): Promise<number> {
  try {
    const spot = spotCreditsPerSwarm(sharedMarketVaultState(await readyChain()));
    if (Number.isFinite(spot) && spot >= CREDIT_TO_SWARM_RATIO) return spot;
  } catch { /* the vault can't be read: the base rate */ }
  return CREDIT_TO_SWARM_RATIO;
}

export const inCredits = (swarm: number, rate: number): number => Math.ceil(swarm * rate - 1e-6);

async function payInCredits(listing: LandListing, who: SigningIdentity, amount: number, message: string): Promise<SwarmTransaction> {
  const [{ transferCreditsForLandSale, getCreditBalance }, { signWalletTip }] = await Promise.all([
    import('@/lib/credits'), import('@/lib/blockchain/wallets/tipSignature'),
  ]);
  if ((await getCreditBalance(who.id)) < amount) throw new Error(`This costs ${amount.toLocaleString()} Credits. Nothing was charged.`);
  // Signed first, so a failed signature never costs Credits.
  const payment = await signWalletTip({
    id: crypto.randomUUID(), type: 'custom_token_transfer', from: who.id, to: listing.sellerId, amount,
    timestamp: networkIso(), signature: '', publicKey: who.publicKey, nonce: Date.now(), fee: 0,
    meta: { currency: VAULT_CREDITS_CURRENCY, landSale: listing.id, message },
  }, who.privateKey);
  const chain = await readyChain();
  await transferCreditsForLandSale(listing.sellerId, amount, { id: payment.id, message });
  chain.addTransaction(payment);
  return payment;
}

let buying = false;

/** Buy a listing: the whole price to the seller, and the land to the signed-in player. */
export async function buyListing(listing: LandListing, currency: LandCurrency, agreedCredits?: number): Promise<void> {
  if (buying) throw new Error('A purchase is already under way.');
  buying = true;
  try {
    const who = await identity('buy');
    const offline = offlineSpendProblem('buy land');
    if (offline) throw new Error(offline);
    if (listing.sellerId === who.id) throw new Error('This land is already yours.');
    // A payment the ledger already holds comes first, even one this device made before a reload.
    await settle();
    if (!isForSale(listing)) throw new Error('This land is no longer for sale. Nothing was charged.');
    // Payments need an account to go to; a seller this device never met has only an id.
    const { hydrateNativeWalletPeer } = await import('@/lib/blockchain/wallets/nativeAddress');
    await hydrateNativeWalletPeer({ userId: listing.sellerId });
    const message = `Land: ${listing.blocks.length} ${listing.blocks.length === 1 ? 'block' : 'blocks'}`;

    let payment: SwarmTransaction;
    if (currency === 'SWARM') {
      const { sendWalletTip } = await import('@/lib/blockchain/wallets/walletTips');
      const sent = await sendWalletTip({
        recipient: listing.sellerId, assetId: NATIVE_ASSET_ID, amount: listing.priceSwarm, intent: 'transfer', message, landSale: listing.id,
      });
      if (!sent) throw new Error('The payment was not made. Nothing was charged.');
      payment = sent;
    } else {
      const amount = inCredits(listing.priceSwarm, await creditsPerSwarm());
      if (agreedCredits !== undefined && amount > agreedCredits) {
        throw new Error(`The rate just moved: this is now ${amount.toLocaleString()} Credits. Nothing was charged.`);
      }
      payment = await payInCredits(listing, who, amount, message);
    }
    // From here the land is paid for: the deed keeps it, or a block in its place.
    addPurchaseDeeds(who.id, listing.blocks, {
      payment: payment.signature, paidAt: Date.parse(payment.timestamp), priceSwarm: listing.priceSwarm,
    });
    await acceptTransfers({ type: LAND_TRANSFER_TYPE, listing, payment });
    await settle();
  } finally {
    buying = false;
  }
}

// ── Keeping up with the ledger ──────────────────────────────────────────

/** Put a payment this ledger hasn't seen on it, through the same checks as any other. */
async function offerPayment(tx: SwarmTransaction): Promise<boolean> {
  if (!isCreditsPayment(tx)) return (await import('@/lib/blockchain/wallets/walletTips')).receiveWalletTip(tx);
  const chain = await readyChain();
  chain.addTransaction(tx);
  return true;
}

/**
 * Credits reach a seller by a message peers keep for a day. The sale itself
 * stays, so a seller who was away longer is credited from it, once: the
 * listener knows a transfer by its id.
 */
function collectCredits(): void {
  const me = getCurrentUser()?.id;
  if (!me || typeof BroadcastChannel === 'undefined') return;
  const due = listTransfers().filter((s) => s.listing.sellerId === me && isCreditsPayment(s.payment));
  if (due.length === 0) return;
  const channel = new BroadcastChannel('swarm-credit-transfers');
  for (const { payment } of due) {
    channel.postMessage({
      type: 'credit-transfer',
      transaction: {
        id: payment.id, fromUserId: payment.from, toUserId: payment.to, amount: payment.amount, type: 'transfer',
        createdAt: payment.timestamp, meta: { description: String(payment.meta?.message ?? 'Land') },
      },
    });
  }
  channel.close();
}

export async function settle(): Promise<void> {
  const chain = await readyChain();
  if (await settleSales(chain, offerPayment)) collectCredits();
}

/** Whose a building is now: it goes with the land under it, sale by sale. A Trading Stand holds its keeper's stock and stays theirs. */
function heirOf(record: { actorId: string }): string {
  if (!anySales()) return record.actorId;
  const rec = record as PlacementRecord;
  if (!rec.placementId || !Array.isArray(rec.hitPoint) || rec.prefabId === TRADING_STAND_ID || !isMainBrainScope(rec)) return rec.actorId;
  const known = heirs.get(rec);
  if (known?.version === landClaimsVersion()) return known.ownerId;
  const t = normalToTangent(placementLocalDir(rec), rec.world);
  const { cx, cz } = tangentToCell(t.tx, t.tz);
  const ownerId = ownerAfterSales(cx, cz, rec.actorId, rec.createdAt);
  heirs.set(rec, { version: landClaimsVersion(), ownerId });
  return ownerId;
}
const heirs = new WeakMap<object, { version: number; ownerId: string }>();

const LOOK_MS = 15_000;
let started = false;

/** Follow the ledger, so payments that reach a block settle their sales. */
export function startRealEstateMarket(): void {
  if (started) return;
  started = true;
  setBuildHeir(heirOf);
  let seen = '';
  const look = () => {
    void readyChain().then(async (chain) => {
      const blocks = chain.getChain();
      const now = `${blocks.length}:${blocks[blocks.length - 1]?.hash}:${chain.getPendingTransactions().length}:${listTransfers().length}`;
      if (now === seen) return;
      await settle();
      seen = now;
    }).catch(() => undefined);
  };
  look();
  collectCredits();
  setInterval(look, LOOK_MS);
  window.addEventListener('swarm-block-mined', look);
  window.addEventListener('blockchain-transaction', look);
  window.addEventListener('user-login', collectCredits);
}

/** A peer's sales: kept, then judged against the ledger. */
export async function acceptPeerTransfers(payload: unknown): Promise<void> {
  if ((await acceptTransfers(payload)) > 0) await settle();
}
