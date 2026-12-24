/**
 * The land market end to end: signed listings, payments on a ledger, who owns
 * the land afterwards, and what goes with it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { arrayBufferToBase64, computeUserId } from '@/lib/crypto';
import type { SwarmTransaction } from '@/lib/blockchain/types';
import { signWalletTip } from '@/lib/blockchain/wallets/tipSignature';
import { FIRE_PIT_ID, TRADING_STAND_ID, USER_HOUSE_ID } from '@/lib/brain/prefabHouseCatalog';
import { networkIso } from '@/lib/time/networkStamp';

interface Player { id: string; publicKey: string; privateKey: string }
const h = vi.hoisted(() => ({
  user: null as { id: string; publicKey: string; privateKey: string } | null,
  mined: [] as { index: number; hash: string; timestamp: string; transactions: unknown[] }[],
  pending: [] as unknown[],
  credits: 0,
  sentCredits: [] as { to: string; amount: number; id: string }[],
}));
vi.mock('@/lib/auth', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth')>()),
  getCurrentUser: () => h.user,
  getCachedPrivateKey: async () => h.user?.privateKey ?? null,
}));
const chain = {
  whenReady: async () => undefined,
  getChain: () => h.mined,
  getPendingTransactions: () => h.pending,
  addTransaction: (tx: SwarmTransaction) => {
    const known = [...h.pending, ...h.mined.flatMap((b) => b.transactions)] as SwarmTransaction[];
    if (!known.some((t) => t.id === tx.id)) h.pending = [...h.pending, tx];
  },
};
vi.mock('@/lib/blockchain/chain', async (orig) => ({
  ...(await orig<typeof import('@/lib/blockchain/chain')>()), getSwarmChain: () => chain,
}));
vi.mock('@/lib/blockchain/wallets/nativeAddress', async (orig) => ({
  ...(await orig<typeof import('@/lib/blockchain/wallets/nativeAddress')>()), hydrateNativeWalletPeer: async () => undefined,
}));
vi.mock('@/lib/blockchain/wallets/walletTips', () => ({
  sendWalletTip: async (p: { recipient: string; amount: number; landSale?: string }) => {
    const tx = await swarmPayment(h.user as Player, p.recipient, p.amount, p.landSale ?? '');
    chain.addTransaction(tx);
    return tx;
  },
  receiveWalletTip: async (tx: SwarmTransaction) => { chain.addTransaction(tx); return true; },
}));
vi.mock('@/lib/credits', async (orig) => ({
  ...(await orig<typeof import('@/lib/credits')>()),
  getCreditBalance: async () => h.credits,
  transferCreditsForLandSale: async (to: string, amount: number, o: { id: string }) => { h.sentCredits.push({ to, amount, id: o.id }); },
}));

import { buildOwnerId } from '../buildOwnership';
import { loadDeeds, reconcileDeeds, type ClaimDeps } from '../boundaryMarker';
import { LAND_CLAIM_TYPE, _resetLandClaimsForTest, getLandClaim, recordLocalLandClaims, signLandClaim } from '../landClaimsStore';
import { _resetListingsForTest, acceptListingRecords, listListingRecords, signCancel, signListing, verifyListing, type LandListing } from '../landListings';
import { clearLandPlotsCache, canBuildAtCell } from '../landPlots';
import { blocksAcrossJoin, tangentDirection, tangentToSurfaceLocal } from '../landGrid';
import { earthLocalToWorld, getEarthPose } from '@/lib/brain/earth';
import { movedPlacementHandle } from '../placementController';
import {
  LAND_TRANSFER_TYPE, _resetLandSalesForTest, acceptTransfers, holdingAt, listTransfers, settleSales, titleAt, verifyTransfer,
} from '../landSales';
import { _resetLandRoadsForTest, acceptLandRoads, signLandRoad } from '../landRoads';
import { layRoadBlock } from '../roads';
import { buyListing, cancelListing, listLand, listingProblem, openListings, ownLand, settle, startRealEstateMarket } from '../realEstateMarket';
import { appraiseBlock } from '../realEstateAppraisal';
import { _resetCarvedCellsForTest, carveCell, fillCell } from '../carvedCellsStore';
import { blockPitNormal } from '../digPit';
import { firePitDaysLeft } from '../firePitLife';
import { _resetWorldPlacementsForTest, acceptPeerPlacement, listPlacements, updateLocalPlacement } from '../worldPlacementsStore';
import { _resetPlayModeForTest } from '../playMode';

async function newPlayer(): Promise<Player> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = arrayBufferToBase64(await crypto.subtle.exportKey('spki', pair.publicKey));
  return { id: await computeUserId(publicKey), publicKey, privateKey: arrayBufferToBase64(await crypto.subtle.exportKey('pkcs8', pair.privateKey)) };
}

function swarmPayment(who: Player, to: string, amount: number, landSale: string, timestamp = networkIso()): Promise<SwarmTransaction> {
  return signWalletTip({
    id: crypto.randomUUID(), type: 'wallet_tip', from: who.id, to, amount, chainId: 'SWARM', timestamp, nonce: Date.now(), fee: 0,
    signature: '', publicKey: who.publicKey, meta: { assetId: 'chain:SWARM', ticker: 'SWARM', landSale },
  }, who.privateKey);
}

/** Put everything that waits (or just these) into the next block. */
function mine(txs: unknown[] = h.pending): void {
  h.mined = [...h.mined, { index: h.mined.length, hash: `h${h.mined.length}`, timestamp: networkIso(), transactions: txs }];
  h.pending = h.pending.filter((t) => !txs.includes(t));
}

const AT = { cx: 40, cz: 16 };
const PLOT = [AT, { cx: 41, cz: 16 }];
let seller: Player, buyer: Player, third: Player;
const as = (p: Player) => { h.user = p; };
const ownerOf = (b = AT) => holdingAt(b.cx, b.cz)?.ownerId;

beforeEach(async () => {
  localStorage.clear();
  _resetLandClaimsForTest(); _resetListingsForTest(); _resetLandSalesForTest(); _resetLandRoadsForTest(); _resetCarvedCellsForTest(); _resetWorldPlacementsForTest();
  clearLandPlotsCache();
  Object.assign(h, { mined: [], pending: [], credits: 0, sentCredits: [] });
  _resetPlayModeForTest({ online: true });
  [seller, buyer, third] = await Promise.all([newPlayer(), newPlayer(), newPlayer()]);
  recordLocalLandClaims(await Promise.all(PLOT.map((b) => signLandClaim(
    { type: LAND_CLAIM_TYPE, ...b, ownerId: seller.id, claimedAt: 1000, priceSwarm: 3 }, seller.privateKey, seller.publicKey,
  ))));
  as(seller);
});

describe('selling land', () => {
  it('lists at any price the seller likes, with the market price beside it', async () => {
    const low = await listLand([PLOT[0]], 0.5);
    const high = await listLand([PLOT[1]], 5000);
    expect(openListings().map((l) => l.priceSwarm).sort()).toEqual([0.5, 5000]);
    expect(low.marketSwarm).toBe(appraiseBlock(AT.cx, AT.cz).price);
    expect(await verifyListing(high)).toBe(true);
  });

  it('takes no changed price, block or seller, and nobody else can list or cancel it', async () => {
    const l = await listLand(PLOT, 9);
    for (const forged of [{ ...l, priceSwarm: 1 }, { ...l, blocks: [l.blocks[0]] }, { ...l, sellerId: buyer.id }]) {
      expect(await verifyListing(forged)).toBe(false);
    }
    as(buyer);
    await expect(listLand(PLOT, 9)).rejects.toThrow('You can only sell land you own.');
    await expect(cancelListing(l)).rejects.toThrow('Only the seller');
    await acceptListingRecords({ ...(await signCancel(l, buyer)), sellerId: seller.id });
    expect(openListings()).toHaveLength(1);
  });

  it('comes off the market whenever the seller likes, and can go back at another price', async () => {
    const l = await listLand(PLOT, 9);
    await expect(listLand(PLOT, 8)).rejects.toThrow('already for sale');
    await cancelListing(l);
    expect(openListings()).toEqual([]);
    as(buyer);
    await expect(buyListing(l, 'SWARM')).rejects.toThrow('no longer for sale');
    expect(h.pending).toEqual([]);
    as(seller);
    await listLand(PLOT, 8);
    expect(openListings()[0].priceSwarm).toBe(8);
  });

  it('will not cut a house in two', () => {
    acceptPeerPlacement({
      placementId: 'house', anchorId: 'earth', prefabId: USER_HOUSE_ID, actorId: seller.id, hitPoint: [0, 0, 0], placedAtPoseTime: 0,
      localNormal: tangentDirection(41 * 2.5, 16.5 * 2.5), yaw: 0, createdAt: 2000,
    } as never);
    expect(listPlacements()).toHaveLength(1);
    expect(listingProblem([AT], seller.id)).toMatch(/house stands partly/);
  });
});

describe('buying land', () => {
  it('pays the whole price to the seller and moves the land, while the seller is away', async () => {
    const l = await listLand(PLOT, 9);
    as(buyer);
    await buyListing(l, 'SWARM');
    expect(h.pending).toHaveLength(1);
    expect(h.pending[0]).toMatchObject({ from: buyer.id, to: seller.id, amount: 9, fee: 0 });
    expect(PLOT.map(ownerOf)).toEqual([buyer.id, buyer.id]);
    expect(holdingAt(AT.cx, AT.cz)?.priceSwarm).toBe(4.5);
    expect(getLandClaim(AT.cx, AT.cz)?.ownerId).toBe(seller.id);
    expect(canBuildAtCell(AT.cx, AT.cz, buyer.id).ok).toBe(true);
    expect(canBuildAtCell(AT.cx, AT.cz, seller.id).ok).toBe(false);
    expect(ownLand(buyer.id)[0].blocks).toHaveLength(2);
    expect(openListings()).toEqual([]);
    await expect(buyListing(l, 'SWARM')).rejects.toThrow();
  });

  it('can be sold on, and the first seller cannot sell it twice', async () => {
    const first = await listLand(PLOT, 9);
    as(buyer);
    await buyListing(first, 'SWARM');
    mine(); await settle();
    const second = await listLand([AT], 20);
    as(third);
    await buyListing(second, 'SWARM');
    expect(PLOT.map(ownerOf)).toEqual([third.id, buyer.id]);
    as(seller);
    await expect(listLand(PLOT, 1)).rejects.toThrow('You can only sell land you own.');
  });

  it('pays in Credits at the live rate, and a peer takes no underpaid Credits', async () => {
    const l = await listLand(PLOT, 9);
    as(buyer);
    h.credits = 10;
    await expect(buyListing(l, 'CREDITS')).rejects.toThrow('Nothing was charged');
    expect(h.sentCredits).toEqual([]);
    h.credits = 100_000;
    await buyListing(l, 'CREDITS');
    const payment = h.pending[0] as SwarmTransaction;
    expect(h.sentCredits).toEqual([{ to: seller.id, amount: payment.amount, id: payment.id }]);
    expect(payment.amount).toBeGreaterThanOrEqual(900);
    expect(ownerOf()).toBe(buyer.id);
    const cheap = await signWalletTip({ ...payment, amount: 100, signature: '' }, buyer.privateKey);
    expect(await verifyTransfer({ type: LAND_TRANSFER_TYPE, listing: l, payment: cheap })).toBe(false);
  });

  it('believes no sale that was changed, underpaid or signed by somebody else', async () => {
    const l = await listLand(PLOT, 9);
    const sale = async (who: Player, over: Partial<SwarmTransaction> = {}, amount = 9, to = seller.id) => (
      { type: LAND_TRANSFER_TYPE, listing: l, payment: { ...(await swarmPayment(who, to, amount, l.id)), ...over } });
    expect(await verifyTransfer(await sale(buyer))).toBe(true);
    expect(await verifyTransfer(await sale(buyer, { from: third.id }))).toBe(false);
    expect(await verifyTransfer(await sale(buyer, {}, 8))).toBe(false);
    expect(await verifyTransfer(await sale(buyer, {}, 9, third.id))).toBe(false);
    expect(await verifyTransfer({ ...(await sale(buyer)), listing: { ...l, priceSwarm: 1 } })).toBe(false);
  });

  it('counts a sale only once the ledger holds its payment', async () => {
    const l = await listLand(PLOT, 9);
    await acceptTransfers({ type: LAND_TRANSFER_TYPE, listing: l, payment: await swarmPayment(buyer, seller.id, 9, l.id) });
    await settleSales(chain as never);
    expect(ownerOf()).toBe(seller.id);
    expect(listTransfers()).toEqual([]);
  });

  it('is made from the payment alone when the sale itself was lost', async () => {
    const l = await listLand(PLOT, 9);
    chain.addTransaction(await swarmPayment(buyer, seller.id, 9, l.id));
    await settle();
    expect(ownerOf()).toBe(buyer.id);
    expect(listTransfers()).toHaveLength(1);
  });
});

describe('paving land', () => {
  const pave = (who: Player) => layRoadBlock({ ...AT, ownerId: who.id }, {
    getUser: () => who, getPrivateKey: async () => who.privateKey, getBalance: async () => 100, burn: async () => undefined,
    now: () => Date.now(), isWater: () => false,
  });

  it('waits until the land is off the market, and a paved block leaves it', async () => {
    const l = await listLand(PLOT, 9);
    expect(await pave(seller)).toMatchObject({ ok: false, reason: expect.stringMatching(/up for sale/) });
    await cancelListing(l);
    expect(await pave(seller)).toMatchObject({ ok: true });
    expect(holdingAt(AT.cx, AT.cz)?.kind).toBe('road');
    await expect(listLand(PLOT, 9)).rejects.toThrow('You can only sell land you own.');
    expect(ownLand(seller.id)[0].blocks).toEqual([PLOT[1]]);
  });

  it('works on land bought from another player, once the payment is in a block', async () => {
    const l = await listLand(PLOT, 9);
    as(buyer);
    await buyListing(l, 'SWARM');
    expect(await pave(buyer)).toMatchObject({ ok: false, reason: expect.stringMatching(/still waiting/) });
    mine(); await settle();
    expect(await pave(buyer)).toMatchObject({ ok: true });
    expect(holdingAt(AT.cx, AT.cz)?.kind).toBe('road');
    expect(holdingAt(PLOT[1].cx, PLOT[1].cz)?.kind).toBeUndefined();
  });

  it('never costs a buyer land they paid for', async () => {
    const l = await listLand(PLOT, 9);
    // A seller's changed app paves what is on the market.
    await acceptLandRoads(await signLandRoad({ ...AT, title: titleAt(AT.cx, AT.cz)!, laidAt: Date.now() - 1000 }, seller));
    expect(openListings()).toEqual([]);
    chain.addTransaction(await swarmPayment(buyer, seller.id, 9, l.id));
    await settle();
    expect(holdingAt(AT.cx, AT.cz)).toMatchObject({ ownerId: seller.id, kind: 'road' });
    mine(); await settle();
    expect(ownerOf()).toBe(buyer.id);
    expect(holdingAt(AT.cx, AT.cz)?.kind).toBeUndefined();
  });
});

describe('two buyers', () => {
  const race = async (l: LandListing) => {
    const early = await swarmPayment(buyer, seller.id, 9, l.id, new Date(Date.now() - 60_000).toISOString());
    const late = await swarmPayment(third, seller.id, 9, l.id);
    return { early, late };
  };

  it('goes to the payment in the earlier block, whatever its date says, on every device', async () => {
    const l = await listLand(PLOT, 9);
    const { early, late } = await race(l);
    chain.addTransaction(late);
    await settle();
    expect(ownerOf()).toBe(third.id);
    mine();
    chain.addTransaction(early);
    await settle();
    expect(ownerOf()).toBe(third.id);
    mine(); await settle();
    expect(ownerOf()).toBe(third.id);

    // A newcomer hears of them the other way round.
    const wire = JSON.parse(JSON.stringify(listTransfers())) as unknown[];
    _resetLandSalesForTest(); localStorage.removeItem('brain-land-sales-v1');
    await acceptTransfers(wire.reverse());
    await settle();
    expect(ownerOf()).toBe(third.id);
  });

  it('gives the one who came second a free block for each one lost', async () => {
    const l = await listLand([AT], 9);
    const rival = await swarmPayment(third, seller.id, 9, l.id);
    as(buyer);
    await buyListing(l, 'SWARM');
    const mineToo = h.pending[0];
    expect(ownerOf()).toBe(buyer.id);
    const deps: ClaimDeps = {
      getUser: () => h.user, getPrivateKey: async () => h.user?.privateKey ?? null, getBalance: async () => 0,
      burn: async () => { throw new Error('nothing more to pay'); }, now: () => Date.now(), isWater: () => false,
    } as ClaimDeps;
    chain.addTransaction(rival);
    mine([rival]); await settle();
    expect(ownerOf()).toBe(third.id);
    // The payment still waits: nothing is settled, so nothing moves yet.
    expect(await reconcileDeeds(buyer.id, deps)).toMatchObject({ moved: 0 });
    mine([mineToo]); await settle();
    expect(await reconcileDeeds(buyer.id, deps)).toMatchObject({ moved: 1 });
    const [deed] = loadDeeds(buyer.id);
    expect(ownerOf(deed)).toBe(buyer.id);
    expect(deed).not.toMatchObject(AT);
  });
});

describe('what goes with the land', () => {
  const placed = (placementId: string, prefabId: string, createdAt: number) => {
    acceptPeerPlacement({
      placementId, anchorId: 'earth', prefabId, actorId: seller.id, hitPoint: [0, 0, 0], placedAtPoseTime: 0,
      localNormal: tangentDirection(40.5 * 2.5, 16.5 * 2.5), yaw: 0, createdAt, lastActivityAt: Date.now(),
    } as never);
    const rec = listPlacements().find((r) => r.placementId === placementId);
    if (!rec) throw new Error(`${placementId} was not placed`);
    return rec;
  };

  it('the buildings do, but a Trading Stand stays its keeper\'s', async () => {
    startRealEstateMarket();
    const house = placed('home', USER_HOUSE_ID, Date.now() - 1000);
    const stand = placed('stand', TRADING_STAND_ID, Date.now() - 1000);
    expect(buildOwnerId(house)).toBe(seller.id);
    const l = await signListing({
      blocks: PLOT.map((b) => ({ ...b, title: titleAt(b.cx, b.cz) as string })), priceSwarm: 9, marketSwarm: 6,
      createdAt: Date.now(), expiresAt: Date.now() + 60_000,
    }, seller);
    await acceptListingRecords(l);
    as(buyer);
    await buyListing(l, 'SWARM');
    expect(buildOwnerId(house)).toBe(buyer.id);
    expect(buildOwnerId(stand)).toBe(seller.id);
  });

  it('a building the buyer moves off that land is still theirs', async () => {
    startRealEstateMarket();
    const wall = placed('wall', 'wall_limestone', Date.now() - 1000);
    const l = await listLand(PLOT, 9);
    as(buyer);
    await buyListing(l, 'SWARM');
    const away = earthLocalToWorld(tangentToSurfaceLocal(90 * 2.5, 16 * 2.5), getEarthPose());
    const moved = await updateLocalPlacement(movedPlacementHandle(wall, away, 0, 0));
    expect(moved?.actorId).toBe(buyer.id);
    expect(buildOwnerId(moved!)).toBe(buyer.id);
  });

  it('a hole across a join between land faces counts as one beside it', () => {
    let cx = 0;
    while (blocksAcrossJoin(cx, 0, 1, 0).length === 0) cx += 1;
    const [over] = blocksAcrossJoin(cx, 0, 1, 0);
    const level = appraiseBlock(cx, 0).price;
    carveCell(blockPitNormal(over.cx, over.cz), 3.4, `block:${over.cx}:${over.cz}`);
    expect(appraiseBlock(cx, 0).price).toBeLessThan(level);
  });

  it('a Fire Pit sold with its land does not burn out', async () => {
    const pit = placed('pit', FIRE_PIT_ID, Date.now() - 1000);
    const l = await listLand(PLOT, 9);
    as(buyer);
    await buyListing(l, 'SWARM');
    expect(firePitDaysLeft(pit)).toBeNull();
  });

  it('a hole lowers the price until it is filled level', () => {
    const before = appraiseBlock(AT.cx, AT.cz).price;
    const key = `block:${AT.cx}:${AT.cz}`;
    carveCell(blockPitNormal(AT.cx, AT.cz), 3.4, key);
    const dug = appraiseBlock(AT.cx, AT.cz);
    expect(dug.price).toBeLessThan(before);
    expect(dug.dirtToFill).toBe(1);
    fillCell(key);
    expect(appraiseBlock(AT.cx, AT.cz).price).toBe(before);
  });
});

it('never charges twice for land whose payment is on the ledger but whose sale was not kept', async () => {
  const l = await listLand(PLOT, 9);
  chain.addTransaction(await swarmPayment(buyer, seller.id, 9, l.id));
  as(buyer);
  await expect(buyListing(l, 'SWARM')).rejects.toThrow('no longer for sale');
  expect(h.pending).toHaveLength(1);
  expect(ownerOf()).toBe(buyer.id);
});

it('survives a reload: listings and sales are read back from this device', async () => {
  const l = await listLand(PLOT, 9);
  as(buyer);
  await buyListing(l, 'SWARM');
  _resetLandSalesForTest(); _resetListingsForTest();
  expect(ownerOf()).toBe(buyer.id);
  expect(listListingRecords()).toHaveLength(1);
});
