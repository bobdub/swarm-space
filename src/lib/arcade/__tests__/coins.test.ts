import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, expect, it, vi } from 'vitest';
import { networkScoped } from '@/lib/blockchain/network';
import type { SwarmTransaction } from '@/lib/blockchain/types';

const m = vi.hoisted(() => ({
  me: { id: 'ann' } as { id: string; isGuest?: boolean } | null, pending: [] as unknown[], swarm: 1, credits: 60, offline: null as string | null, rate: 100,
}));
const chain = { whenReady: async () => {}, getChain: () => [], getPendingTransactions: () => m.pending, addTransaction: (tx: SwarmTransaction) => { m.pending.push(tx); } };
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => m.me }));
vi.mock('@/lib/preview/guestAccess', () => ({ isGuestUser: (user: { isGuest?: boolean }) => !!user.isGuest }));
vi.mock('@/lib/world/playMode', () => ({ offlineSpendProblem: () => m.offline }));
vi.mock('@/lib/blockchain/chain', () => ({ getSwarmChain: () => chain }));
vi.mock('@/lib/blockchain/marketVaultPricing', () => ({ spotCreditsPerSwarm: () => m.rate }));
vi.mock('@/lib/blockchain/poolLedger', () => ({ COMMUNITY_POOL: 'community-pool', VAULT_CREDITS_CURRENCY: 'CREDITS', sharedMarketVaultState: () => ({}) }));
vi.mock('@/lib/blockchain/token', () => ({
  swarmSpendProblem: async (_: string, amount: number) => (m.swarm >= amount ? null : 'Too little SWARM.'),
  transferSwarm: async (tx: { amount: number }) => { m.swarm -= tx.amount; m.pending.push(tx); },
}));
vi.mock('@/lib/credits', () => ({ refundCharge: async () => false, chargeCredits: async (_: string, amount: number) => { if (m.credits < amount) throw new Error('Insufficient credits.'); m.credits -= amount; } }));

vi.stubGlobal('indexedDB', new IDBFactory());
vi.stubGlobal('IDBKeyRange', IDBKeyRange);
// The arcade as 0.348 left it: a database without players.
await new Promise<void>((done) => {
  const open = indexedDB.open(networkScoped('swarm-arcade'), 1);
  open.onupgradeneeded = () => { for (const [name, keyPath] of [['games', 'address'], ['copies', 'id'], ['receipts', 'id'], ['sales', 'id'], ['offers', 'id'], ['codes', 'code']]) open.result.createObjectStore(name, { keyPath }); };
  open.onsuccess = () => { open.result.close(); done(); };
});

const { buyCoins, coinsPrice, insertCoin } = await import('../coins');
const { getPlayer, saveBest } = await import('../arcadeStore');
const coins = async (who = 'ann') => (await getPlayer(who)).coins;
beforeEach(() => { m.me = { id: 'ann' }; m.pending = []; m.offline = null; });

it('sells coins for Credits or SWARM, and one buys one game', async () => {
  expect(await coinsPrice(5)).toEqual({ swarm: 0.5, credits: 50 });
  await buyCoins(5, 'CREDITS', await coinsPrice(5));
  expect([m.credits, await coins()]).toEqual([10, 5]);
  expect(m.pending).toMatchObject([{ to: 'community-pool', amount: 50, meta: { currency: 'CREDITS', arcadeCoins: 5, marketVault: true } }]);
  await buyCoins(1, 'SWARM', await coinsPrice(1));
  expect(m.swarm).toBeCloseTo(0.9);
  expect(m.pending[1]).toMatchObject({ to: 'community-pool', amount: 0.1, meta: { arcadeCoins: 1, marketVault: true, direction: 'vault-sell' } });
  await (await insertCoin())!();
  expect(await coins()).toBe(6);
  for (let left = 5; left >= 0; left--) { expect(await insertCoin()).not.toBeNull(); expect(await coins()).toBe(left); }
  expect(await insertCoin()).toBeNull();
  expect(await coins()).toBe(0);
});

it('gives no coins, and takes nothing, when they can’t be paid for', async () => {
  const price = await coinsPrice(10);
  await expect(buyCoins(10, 'CREDITS', price)).rejects.toThrow(/Insufficient/);
  await expect(buyCoins(10, 'SWARM', { ...price, swarm: 5 })).rejects.toThrow(/Too little/);
  await expect(buyCoins(-5, 'SWARM', price)).rejects.toThrow(/number/);
  m.offline = 'You are offline.';
  await expect(buyCoins(1, 'CREDITS', price)).rejects.toThrow(/offline/);
  m.me = { id: 'guest', isGuest: true };
  await expect(buyCoins(1, 'CREDITS', price)).rejects.toThrow(/Sign in/);
  expect([m.pending.length, await coins(), await coins('guest')]).toEqual([0, 0, 0]);
});

it('keeps each account’s own coins and its best score', async () => {
  await saveBest('ann', 'cargo-drop', 300);
  await saveBest('ann', 'cargo-drop', 200);
  expect((await getPlayer('ann')).best).toEqual({ 'cargo-drop': 300 });
  expect((await getPlayer('bob')).best).toEqual({});
});
