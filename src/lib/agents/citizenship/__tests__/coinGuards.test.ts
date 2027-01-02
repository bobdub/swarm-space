import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/blockchain/mineHealthValidator', () => ({ validateMineHealth: async () => ({ healthy: true, peerCount: 1 }) }));

const { get, put, remove, getAll } = await import('@/lib/store');
const { assertNotCitizenCoin, BOUND_COIN, citizenVault, isCitizenCoin } = await import('../boundCoin');
const { isHollowWalletCoin } = await import('@/lib/blockchain/mediaCoinWrapSweep');
const { findChatWrapCoin } = await import('@/lib/blockchain/chatCoinWrap');
const { isHollowPoolCoin } = await import('@/lib/blockchain/infinity/reflectionCoins');
const { assertSpendable, isSpendable } = await import('@/lib/blockchain/coinSpend');
const { bindFirstArtifact, canBind, sealOnArtifactRemoval } = await import('@/lib/blockchain/coinNftBinding');
const { applySeal } = await import('@/lib/blockchain/coinFill');
const { extractTokensFromCoin, getUserWalletCoins, wrapTokensIntoCoin } = await import('@/lib/blockchain/coinWrap');
const { listCoinForSale } = await import('@/lib/blockchain/coinMarket');
const { sealLocalContent } = await import('@/lib/blockchain/contentPayload');
const crafting = await import('@/lib/remix/coinCraftingStore');
const { newParties, newRecord } = await import('./helpers');
type Coin = import('@/lib/blockchain/types').SwarmCoin;

/** A founding coin that somebody's own code has dressed up as a free one. */
let founded: Coin;
let owner: string;
const plain = (over: Partial<Coin> = {}): Coin => ({ coinId: 'plain', ownerId: owner, status: 'wallet', weight: 0, maxWeight: 1_000_000, wrappedTokens: [], minedAt: '2027-01-01T00:00:00Z', ...over });

beforeEach(async () => {
  const parties = await newParties();
  const record = await newRecord(parties);
  owner = parties.entity.id;
  founded = plain({ coinId: record.coinId, citizenship: record });
  for (const coin of await getAll<Coin>('swarmCoins')) if (!isCitizenCoin(coin)) await remove('swarmCoins', coin.coinId);
});

describe('a founding coin is nobody’s to use', () => {
  it('is known by its promise or its vault', () => {
    expect(isCitizenCoin(founded)).toBe(true);
    expect(isCitizenCoin(plain({ vaultAddress: citizenVault(owner) }))).toBe(true);
    expect(isCitizenCoin(plain())).toBe(false);
    expect(isCitizenCoin(undefined)).toBe(false);
    expect(() => assertNotCitizenCoin(founded)).toThrow(BOUND_COIN);
  });

  it('never passes for a free, spendable or bindable coin, even dressed up as one', async () => {
    expect(isHollowWalletCoin(plain(), owner)).toBe(true);
    expect(isHollowWalletCoin(founded, owner)).toBe(false);
    expect(isHollowPoolCoin(plain({ status: 'pool' }))).toBe(true);
    expect(isHollowPoolCoin({ ...founded, status: 'pool' })).toBe(false);
    expect(isSpendable(plain())).toBe(true);
    expect(isSpendable(founded)).toBe(false);
    expect(() => assertSpendable(founded)).toThrow();
    expect(canBind(plain({ status: 'pool' }))).toBe(true);
    expect(canBind({ ...founded, status: 'pool' })).toBe(false);
    expect(() => bindFirstArtifact({ coin: { ...founded, status: 'pool' }, nftId: 'n', ownerId: owner })).toThrow();
    const artifact = { ...founded, firstArtifactNftId: 'n' };
    expect(sealOnArtifactRemoval(artifact, 'n')).toBe(artifact);
    expect(applySeal(founded)).toBe(founded);
  });

  it('is passed over by whatever looks for a coin, and refused when asked for by name', async () => {
    await put('swarmCoins', founded);
    expect(await findChatWrapCoin(owner)).toBeNull();
    expect(await getUserWalletCoins(owner)).toEqual([]);
    expect(await crafting.listCraftableCoins(owner)).toEqual([]);
    expect(await crafting.listSealedUserCoins(owner)).toEqual([]);
    expect(await sealLocalContent(owner, 'manual', founded.coinId)).toBe(0);
    await expect(extractTokensFromCoin(owner, founded.coinId)).rejects.toThrow(BOUND_COIN);
    await expect(listCoinForSale({ sellerId: owner, coinId: founded.coinId, askAmount: 1, askCurrency: 'ETH', receivingAddress: `0x${'a'.repeat(40)}` })).rejects.toThrow(BOUND_COIN);
    await expect(crafting.smeltCoin(founded.coinId, 'project')).rejects.toThrow(BOUND_COIN);
    await expect(wrapTokensIntoCoin(owner, 't', 'T', 10)).rejects.toThrow();
    expect(await get('swarmCoins', founded.coinId)).toEqual(founded);
  });

  it('can’t be overwritten or removed in the store by any path', async () => {
    await put('swarmCoins', founded);
    await put('swarmCoins', founded);
    const { citizenship: _promise, ...stripped } = founded;
    for (const change of [{ ...founded, ownerId: 'pool', status: 'pool' as const }, { ...founded, weight: 1 }, stripped]) {
      await expect(put('swarmCoins', change)).rejects.toThrow(BOUND_COIN);
    }
    await expect(remove('swarmCoins', founded.coinId)).rejects.toThrow(BOUND_COIN);
    expect(await get('swarmCoins', founded.coinId)).toEqual(founded);
  });

  it('leaves ordinary coins as free as they were', async () => {
    await put('swarmCoins', plain());
    await put('swarmCoins', plain({ weight: 5 }));
    expect((await get<Coin>('swarmCoins', 'plain'))?.weight).toBe(5);
    await remove('swarmCoins', 'plain');
    expect(await get('swarmCoins', 'plain')).toBeUndefined();
  });
});
