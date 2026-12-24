/** A deleted Trading Stand's vault comes back, exactly, with its owner's next stand. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SwarmTransaction } from '@/lib/blockchain/types';

const h = vi.hoisted(() => ({
  user: 'me',
  pending: [] as SwarmTransaction[],
  mined: [] as SwarmTransaction[],
}));

vi.mock('@/lib/auth', () => ({ getCurrentUser: () => ({ id: h.user, username: h.user }) }));
vi.mock('@/lib/brain/builderBlockEngine', () => ({
  getBuilderBlockEngine: () => ({ removeBlock: () => {}, placeBlock: () => {} }),
}));
vi.mock('@/lib/world/placementController', () => ({ placePrefabAtHit: () => null, poseTimeFromCreatedAt: (t: number) => t }));
vi.mock('@/lib/blockchain/crypto', () => ({ generateTransactionId: () => `tx-${Math.random()}` }));
vi.mock('@/lib/credits', () => ({ getCreditBalance: async () => 1e6, deductCredits: async () => {} }));
vi.mock('@/lib/blockchain/chain', () => {
  const swarm = (txs: SwarmTransaction[], a: string) => txs.filter((t) => t.type === 'token_transfer')
    .reduce((n, t) => n + (t.to === a ? t.amount ?? 0 : 0) - (t.from === a ? t.amount ?? 0 : 0), 0);
  const chain = {
    whenReady: async () => {},
    getChain: () => [{ index: 1, hash: `h${h.mined.length}`, transactions: h.mined }],
    getPendingTransactions: () => h.pending,
    getConfirmedBalance: (a: string) => swarm(h.mined, a),
    getBalance: (a: string) => swarm([...h.mined, ...h.pending], a),
    getTotalSupply: () => 4000,
    addTransaction: (tx: SwarmTransaction) => { h.pending.push(tx); },
    hasTransaction: () => false,
  };
  return { getSwarmChain: () => chain };
});
vi.mock('@/lib/blockchain/token', () => ({
  getSwarmBalance: async () => 50,
  transferSwarm: async (p: Partial<SwarmTransaction>) => {
    const tx = { id: `s-${Math.random()}`, type: 'token_transfer', timestamp: '', ...p } as SwarmTransaction;
    h.pending.push(tx);
    return tx;
  },
}));

import {
  _resetWorldPlacementsForTest, acceptPeerPlacement, listAllPlacementRecords, recordLocalPlacement, removeLocalPlacement, setActiveUniverse,
  updateLocalPlacement,
} from '@/lib/world/worldPlacementsStore';
import { donateGoodsToStand, donateToStandVault, getStandLocalStock, getStandVaultState } from '@/lib/world/tradingStand/tradingStandStore';
import { currentStandVault, restoreClosedStand } from '@/lib/world/tradingStand/standVaults';
import { _resetHarvestedForTest, recordHarvestForResource } from '@/lib/remix/harvestedInventory';
import { heldGood } from '@/lib/world/tradingStand/goods';
import { _resetPlayModeForTest } from '@/lib/world/playMode';

const handle = (id: string, actorId = 'me') => ({
  placementId: id, anchorId: `anchor:${id}`, prefabId: 'trading_stand_wood', actorId,
  hitPoint: [0, 0, 0] as [number, number, number], placedAtPoseTime: 0, yaw: 0, createdAt: Date.now() - 1000,
});
const ref = (placementId: string, ownerId = 'me') => ({ placementId, ownerId });
const build = async (id: string) => { await recordLocalPlacement(handle(id)); return restoreClosedStand(id); };
const stock = async (id: string, good: 'fish' | 'egg', qty: number) => {
  recordHarvestForResource(good, qty);
  await donateGoodsToStand('me', await currentStandVault(ref(id)), ref(id), good, qty);
};
const stockOf = async (id: string) => getStandLocalStock(await currentStandVault(ref(id)));
const mine = () => { h.mined.push(...h.pending.splice(0)); };

describe('rebuilding a deleted stand', () => {
  beforeEach(() => {
    h.user = 'me'; h.pending.length = 0; h.mined.length = 0;
    localStorage.clear();
    _resetWorldPlacementsForTest();
    setActiveUniverse('global');
    _resetHarvestedForTest();
    _resetPlayModeForTest({ online: true });
  });

  it('brings back every good and all funds, mined or not, without a ledger entry', async () => {
    expect(await build('a1')).toBe(false);
    await stock('a1', 'fish', 7);
    await donateToStandVault('me', await currentStandVault(ref('a1')), ref('a1'), { kind: 'SWARM' }, 12.5);
    await donateToStandVault('me', await currentStandVault(ref('a1')), ref('a1'), { kind: 'CREDITS' }, 300);
    mine();
    await stock('a1', 'egg', 3);
    const before = { stock: await stockOf('a1'), vault: await getStandVaultState(await currentStandVault(ref('a1'))) };
    const entries = h.pending.length;
    await removeLocalPlacement('a1');

    expect(await build('a2')).toBe(true);
    expect(await stockOf('a2')).toEqual(before.stock);
    expect(await getStandVaultState(await currentStandVault(ref('a2')))).toEqual(before.vault);
    expect(before.stock).toMatchObject({ fish: 7, egg: 3 });
    expect(before.vault).toMatchObject({ swarmPool: 12.5, creditReserve: 300 });
    expect(h.pending.length).toBe(entries);
  });

  it('keeps working build after build, and survives moving the stand', async () => {
    await build('b1'); await stock('b1', 'fish', 5);
    await removeLocalPlacement('b1');
    await build('b2'); await stock('b2', 'fish', 2);
    await updateLocalPlacement({ ...handle('b2'), yaw: 1 });
    expect((await stockOf('b2')).fish).toBe(7);
    await removeLocalPlacement('b2');
    await build('b3');
    expect((await stockOf('b3')).fish).toBe(7);
  });

  it('never shares a vault between standing stands, and gives two back to two', async () => {
    await build('c1'); await stock('c1', 'fish', 5);
    expect(await build('c2')).toBe(false);
    await stock('c2', 'egg', 4);
    await removeLocalPlacement('c1');
    await new Promise((r) => setTimeout(r, 5));
    await removeLocalPlacement('c2');
    await recordLocalPlacement(handle('c3')); await recordLocalPlacement(handle('c4'));
    expect(await Promise.all([restoreClosedStand('c3'), restoreClosedStand('c4')])).toEqual([true, true]);
    expect(await stockOf('c3')).toMatchObject({ egg: 4, fish: 0 });
    expect(await stockOf('c4')).toMatchObject({ egg: 0, fish: 5 });
  });

  it('brings back the last closed first, even if that stand never traded', async () => {
    const tick = () => new Promise((r) => setTimeout(r, 5));
    await build('g1'); await stock('g1', 'fish', 5);
    await build('g2'); await stock('g2', 'egg', 4);
    await removeLocalPlacement('g1'); await tick();
    await build('g3'); // holds the fish, and is never traded at
    await removeLocalPlacement('g2'); await tick();
    await removeLocalPlacement('g3');
    await build('g4');
    expect(await stockOf('g4')).toMatchObject({ fish: 5, egg: 0 });
  });

  it('leaves a stand already in use alone', async () => {
    await build('d1'); await stock('d1', 'fish', 5);
    await recordLocalPlacement(handle('d2')); await stock('d2', 'egg', 1);
    await removeLocalPlacement('d1');
    expect(await restoreClosedStand('d2')).toBe(false);
    expect(await stockOf('d2')).toMatchObject({ egg: 1, fish: 0 });
  });

  it("refuses to stock through a window opened before the vault came back", async () => {
    await build('e1'); await stock('e1', 'fish', 5);
    await removeLocalPlacement('e1');
    await recordLocalPlacement(handle('e2'));
    const stale = await currentStandVault(ref('e2'));
    await restoreClosedStand('e2');
    recordHarvestForResource('egg', 2);
    await expect(donateGoodsToStand('me', stale, ref('e2'), 'egg', 2)).rejects.toThrow(/Nothing was taken/);
    expect(heldGood('egg')).toBe(2);
  });

  it("follows a peer's rebuilt stand, but not one naming somebody else's vault", async () => {
    await build('f1'); await stock('f1', 'fish', 5);
    await removeLocalPlacement('f1');
    await build('f2');
    const rec = listAllPlacementRecords().find((r) => r.placementId === 'f2')!;
    _resetWorldPlacementsForTest();
    h.user = 'visitor';
    acceptPeerPlacement(rec);
    acceptPeerPlacement({ ...rec, placementId: 'thief', actorId: 'other' });
    expect((await stockOf('f2')).fish).toBe(5);
    expect((await currentStandVault(ref('thief', 'other'))).key).toBe('stand:thief');
    expect(await restoreClosedStand('f2')).toBe(false);
  });
});
