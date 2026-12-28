import { beforeEach, describe, expect, it, vi } from 'vitest';

const coins = new Map<string, unknown>();
vi.mock('@/lib/store', () => ({
  put: async (_n: string, v: { coinId: string }) => { coins.set(v.coinId, JSON.parse(JSON.stringify(v))); },
  getAll: async () => JSON.parse(JSON.stringify([...coins.values()])),
}));
vi.mock('@/lib/storage/quotaGuard', () => ({ assertStorageWritable: async () => undefined }));
const ledger = vi.hoisted(() => ({ entries: [] as Array<{ type: string; from: string; to: string; meta?: Record<string, unknown> }> }));
vi.mock('@/lib/blockchain/chain', () => ({
  getSwarmChain: () => ({ addTransaction: () => {}, whenReady: async () => {}, getPendingTransactions: () => [], getChain: () => [], getBalance: () => 0 }),
}));
vi.mock('@/lib/blockchain/memberSignature', () => ({
  recordEntry: async (_chain: unknown, tx: (typeof ledger.entries)[number]) => { ledger.entries.push(tx); return tx; },
}));

import { findChatWrapCoin } from '@/lib/blockchain/chatCoinWrap';
import type { SwarmCoin } from '@/lib/blockchain/types';
import { readSave, type SavedGame } from '../savedGame';
import { GAME_WRAP_WEIGHT, saveHash, savesInCoins, sealSaveInCoin } from '../saveCoin';

const DM = 'user-vex';
const coin = (coinId: string, over: Partial<SwarmCoin> = {}) =>
  coins.set(coinId, { coinId, weight: 0, maxWeight: 100, wrappedTokens: [], ownerId: DM, status: 'wallet', minedAt: '', ...over });
const game = (over: Partial<SavedGame> = {}): SavedGame => ({
  id: 'g1', at: 100, dm: 'Vex', over: false, places: { 'peer-b': [0, 0, 1] },
  shares: { 'peer-b': { name: 'Bo', found: { gold: 3 }, dangers: 0 } },
  tale: [{ id: 'peer-a:1', from: 'peer-a', name: 'Vex', at: 5, kind: 'story', text: 'Long ago.' }], ...over,
});

beforeEach(() => { coins.clear(); ledger.entries = []; });

describe('a saved game in a coin', () => {
  it('is sealed in a free coin of the Dragon-Master, with an entry naming the players', async () => {
    coin('busy', { wrappedTokens: [{}] as SwarmCoin['wrappedTokens'] });
    coin('theirs', { ownerId: 'user-bo' });
    coin('free');
    const sealed = await sealSaveInCoin(DM, game(), ['user-bo', 'user-bo', '', DM, 'user-cy']);
    expect(sealed).toMatchObject({ coinId: 'free', weight: GAME_WRAP_WEIGHT });
    expect(ledger.entries).toMatchObject([{
      type: 'coin_transfer', from: DM, to: DM,
      meta: { kind: 'roleplay_save_wrap', coinId: 'free', gameId: 'g1', hash: await saveHash(game()), players: ['user-bo', 'user-cy'], lines: 1 },
    }]);
    const [back] = await savesInCoins(DM);
    expect(readSave(back, 1000)).toEqual(game());
    expect(await savesInCoins('user-bo')).toEqual([]);
    // A coin with a game in it is no longer free for anything else.
    expect(await findChatWrapCoin(DM)).toBeNull();
  });

  it('keeps one coin for a game, and only its newest save', async () => {
    coin('a'); coin('b');
    await Promise.all([sealSaveInCoin(DM, game(), []), sealSaveInCoin(DM, game({ at: 200 }), [])]);
    await sealSaveInCoin(DM, game({ at: 150 }), []);
    const used = [...coins.values()].filter((c) => (c as SwarmCoin).wrappedGame) as SwarmCoin[];
    expect(used).toHaveLength(1);
    expect(used[0]).toMatchObject({ weight: GAME_WRAP_WEIGHT, wrappedGame: { savedAt: 200 } });
    // Whichever of the two reached the coin first, the last entry on the chain is for the newest.
    expect(ledger.entries.length).toBeGreaterThanOrEqual(1);
    expect(ledger.entries.length).toBeLessThanOrEqual(2);
    expect(ledger.entries.at(-1)?.meta).toMatchObject({ gameId: 'g1', hash: await saveHash(game({ at: 200 })) });
  });

  it('says so when there is no coin, and takes none for a game that ended unsaved', async () => {
    await expect(sealSaveInCoin(DM, game(), [])).rejects.toThrow(/free mined SWARM coin/);
    coin('free');
    expect(await sealSaveInCoin(DM, game({ over: true }), [], true)).toBeNull();
    expect(await savesInCoins(DM)).toEqual([]);
    await sealSaveInCoin(DM, game(), []);
    await sealSaveInCoin(DM, game({ at: 300, over: true, tale: [] }), [], true);
    expect(readSave((await savesInCoins(DM))[0], 1000)).toMatchObject({ over: true });
  });

  it('has the same hash however its records are ordered', async () => {
    const a = game({ places: { x: [0, 0, 1], y: [0, 1, 0] } });
    const b = game({ places: { y: [0, 1, 0], x: [0, 0, 1] } });
    expect(await saveHash(a)).toBe(await saveHash(b));
    expect(await saveHash(a)).not.toBe(await saveHash(game()));
  });
});
