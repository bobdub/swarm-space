/** A player who finds a drop of an imported token they never added discovers it: it joins their wallet and they are told. */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import type { SwarmTransaction } from '@/lib/blockchain/types';

interface Who { id: string; publicKey: string; privateKey: string; username: string }
const m = vi.hoisted(() => ({
  me: null as Who | null, chain: null as unknown, asked: 0,
  onChain: vi.fn(async (): Promise<string> => { throw new Error('offline'); }),
}));

vi.mock('@/lib/auth', () => ({ getCurrentUser: () => { m.asked += 1; return m.me; }, getCachedPrivateKey: async () => m.me?.privateKey ?? null }));
vi.mock('@/lib/blockchain/storage', () => ({ getChainState: async () => null, saveChainState: async () => {}, saveBlock: async () => {} }));
vi.mock('@/lib/blockchain/chainHealthBridge', () => ({ recordBlockAccepted: () => {}, bootstrapChainBridge: () => {} }));
vi.mock('@/lib/blockchain/chain', async (load) => ({ ...await load<object>(), getSwarmChain: () => m.chain }));
vi.mock('@/lib/p2p/swarmMesh.standalone', () => ({ getSwarmMeshStandalone: () => ({ broadcast: () => {}, getLibrary: () => [] }) }));
vi.mock('@/lib/storage/quotaGuard', async (load) => ({ ...await load<object>(), assertStorageWritable: async () => {} }));
vi.mock('@/lib/blockchain/wallets/mintmeRpc', async (load) => ({ ...await load<object>(), mintMeFallbackProvider: () => ({ call: m.onChain }) }));

const { AbiCoder } = await import('ethers');
const { SwarmChain } = await import('@/lib/blockchain/chain');
const { genIdentityKeyPair, computeUserId } = await import('@/lib/crypto');
const { CUSTOM_TOKEN_CUSTODY } = await import('@/lib/blockchain/deposits/customTokenCustody');
const { addCustomToken, listCustomTokens } = await import('@/lib/blockchain/deposits/customTokens');
const { customTipAssetId } = await import('@/lib/blockchain/deposits/customTokenTips');
const { addReceivedToken, discoverAssets, listDiscoveries, listUnaddedTokens, rejectToken, setAutoAdd, startAssetDiscovery, _resetDiscoveriesForTest } = await import('@/lib/blockchain/wallets/assetDiscovery');
const { saveProfileTokenHolding } = await import('@/lib/blockchain/profileTokenBalance');
const { get, getAll } = await import('@/lib/store');
const { reconcileCreatorTokenTips, sendWalletTip } = await import('@/lib/blockchain/wallets/walletTips');
const { _resetPlayModeForTest } = await import('@/lib/world/playMode');
const holds = await import('../holdStore');
const act = await import('../holdActions');

const contract = '0x634340447220bcaaa09a5505d71ca62b644a1a82';
const cold = `0x${'34'.repeat(20)}`;
const spot = { world: 'earth' as const, dir: [0, 1, 0] as [number, number, number], lift: 0 };
const as = (who: Who) => { m.me = who; };

async function person(username: string): Promise<Who> {
  const keys = await genIdentityKeyPair();
  return { ...keys, id: await computeUserId(keys.publicKey), username };
}

/** The dropper's 100 DREAMS, as their custody check records them. */
function deposit(owner: string): SwarmTransaction {
  const units = '100000000000000';
  return {
    id: `token-sync:${contract}:${cold}:${units}`, type: 'external_deposit', from: cold, to: owner, amount: 100, fee: 0, nonce: 0,
    publicKey: cold, signature: '0x', timestamp: new Date().toISOString(), chainId: 'SWARM',
    meta: { currency: `MINTME:${contract}`, custody: CUSTOM_TOKEN_CUSTODY, custodyAddress: cold, contract, decimals: 12, amountUnits: units, cumulativeUnits: units },
  };
}

let dropper: Who, finder: Who;
async function findDrop(amount: number) {
  as(dropper);
  const asset = (await act.droppableAssets(dropper.id)).find((a) => a.id === customTipAssetId(contract))!;
  const drop = await act.dropTokens(asset, amount, spot);
  as(finder);
  await act.claimDrop(drop);
}
const canDrop = async () => (await act.droppableAssets(finder.id)).filter((a) => a.id === customTipAssetId(contract)).map((a) => [a.ticker, a.balance]);

const bells = async () => (await getAll<{ userId: string; title: string }>('notifications')).filter((n) => n.userId === finder.id).map((n) => n.title);

beforeEach(async () => {
  vi.clearAllMocks();
  m.onChain.mockRejectedValue(new Error('offline'));
  localStorage.clear();
  _resetDiscoveriesForTest();
  holds._resetHoldsForTest();
  _resetPlayModeForTest({ online: true });
  const chain = new SwarmChain();
  m.chain = chain;
  await chain.whenReady();
  [dropper, finder] = await Promise.all([person('dropper'), person('finder')]);
  (chain as unknown as { pendingTransactions: SwarmTransaction[] }).pendingTransactions.push(deposit(dropper.id));
  addCustomToken(dropper.id, { address: contract, symbol: 'DREAMS', decimals: 12 });
  const { markDepositsSynced } = await import('@/lib/blockchain/deposits/depositSync');
  markDepositsSynced([deposit(dropper.id).id], 1);
});

describe('discovering a new asset', () => {
  it('adds a found token to the wallet by itself and says so once, in the inbox and in chat', async () => {
    const stop = startAssetDiscovery();
    await findDrop(10);
    await waitFor(async () => expect(await bells()).toEqual(['You discovered DREAMS!']));
    stop();
    expect(await canDrop()).toEqual([['DREAMS', 10]]);
    expect(listDiscoveries()).toMatchObject([{ userId: finder.id, symbol: 'DREAMS', amount: 10 }]);
    expect(await discoverAssets(finder.id)).toBe(0);
    await findDrop(5);
    expect(await discoverAssets(finder.id)).toBe(0);
    expect(await canDrop()).toEqual([['DREAMS', 15]]);
  });

  it('looks again when a session is restored or somebody signs in after the app opened', async () => {
    await findDrop(10);
    m.me = null;
    m.asked = 0;
    const stop = startAssetDiscovery();
    // The first look has asked who is signed in, and found nobody.
    await waitFor(() => expect(m.asked).toBeGreaterThan(0));
    as(finder);
    window.dispatchEvent(new Event('user-login'));
    await waitFor(async () => expect(await bells()).toEqual(['You discovered DREAMS!']));
    stop();
  });

  it('never adds a rejected token again, but lets its owner add it back', async () => {
    await findDrop(10);
    expect(await discoverAssets(finder.id)).toBe(1);
    rejectToken(finder.id, contract);
    expect(listDiscoveries()).toEqual([]);
    await findDrop(5);
    expect(await discoverAssets(finder.id)).toBe(0);
    expect(await canDrop()).toEqual([]);
    const [waiting] = listUnaddedTokens(finder.id);
    expect(waiting).toMatchObject({ symbol: 'DREAMS', amount: 15 });
    expect(await addReceivedToken(finder.id, waiting)).toBe('DREAMS');
    expect(await canDrop()).toEqual([['DREAMS', 15]]);
  });

  it('keeps a rejection made before the first look', async () => {
    addCustomToken(finder.id, { address: contract, symbol: 'DREAMS', decimals: 12 });
    await findDrop(10);
    rejectToken(finder.id, contract);
    await waitFor(async () => expect((await get<{ v: unknown[] }>('meta', `swarm-custom-tokens:${finder.id}`))?.v).toEqual([]));
    expect(await discoverAssets(finder.id)).toBe(0);
    expect(await canDrop()).toEqual([]);
  });

  it('adds nothing while automatic adding is off, also when it is switched off during a look', async () => {
    setAutoAdd(finder.id, false);
    await findDrop(10);
    expect(await discoverAssets(finder.id)).toBe(0);
    expect(await bells()).toEqual([]);
    setAutoAdd(finder.id, true);
    m.onChain.mockImplementation(async () => { setAutoAdd(finder.id, false); throw new Error('offline'); });
    expect(await discoverAssets(finder.id)).toBe(0);
    expect(listUnaddedTokens(finder.id)).toHaveLength(1);
  });

  it('says nothing to the dropper or to whoever already has the token', async () => {
    addCustomToken(finder.id, { address: contract, symbol: 'DREAMS', decimals: 12 });
    await findDrop(10);
    expect(await discoverAssets(finder.id)).toBe(0);
    expect(await discoverAssets(dropper.id)).toBe(0);
    expect(await bells()).toEqual([]);
  });

  it("saves the name its contract gives it, not the sender's", async () => {
    m.onChain.mockResolvedValue(AbiCoder.defaultAbiCoder().encode(['string'], ['FAKE']));
    await findDrop(10);
    await discoverAssets(finder.id);
    expect(listCustomTokens(finder.id)).toMatchObject([{ address: contract, symbol: 'FAKE', decimals: 12 }]);
  });

  it('announces a creator token given for the first time, but not one held before or bought', async () => {
    const token = { tokenId: 'nft-1700000000000-abc', ticker: 'TOK' };
    const hold = (who: Who, t: typeof token, amount: number) => saveProfileTokenHolding({ userId: who.id, creatorUserId: dropper.id, ...t, amount, lastUpdated: new Date().toISOString() });
    await hold(finder, { tokenId: 'nft-1700000000000-old', ticker: 'OLD' }, 3);
    expect(await discoverAssets(finder.id)).toBe(0);
    await hold(finder, { tokenId: 'nft-1700000000000-buy', ticker: 'BUY' }, 3);
    await hold(dropper, token, 50);
    as(dropper);
    await sendWalletTip({ recipient: '', assetId: `creator:${token.tokenId}`, amount: 5, hold: { id: finder.id, ref: 'x' } });
    await reconcileCreatorTokenTips(finder.id, (m.chain as InstanceType<typeof SwarmChain>).getPendingTransactions());
    expect(await discoverAssets(finder.id)).toBe(1);
    expect(await bells()).toEqual(['You discovered TOK!']);
  });
});
