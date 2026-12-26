import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SwarmBlock, SwarmTransaction } from '@/lib/blockchain/types';

interface Who { id: string; publicKey: string; privateKey: string; username: string }
const m = vi.hoisted(() => ({ me: null as Who | null, locked: false, chain: null as unknown, sent: [] as unknown[] }));

vi.mock('@/lib/auth', () => ({ getCurrentUser: () => m.me, getCachedPrivateKey: async () => (m.locked ? null : m.me?.privateKey ?? null) }));
vi.mock('@/lib/blockchain/storage', () => ({ getChainState: async () => null, saveChainState: async () => {}, saveBlock: async () => {} }));
vi.mock('@/lib/blockchain/chainHealthBridge', () => ({ recordBlockAccepted: () => {}, bootstrapChainBridge: () => {} }));
vi.mock('@/lib/blockchain/chain', async (load) => ({ ...await load<object>(), getSwarmChain: () => m.chain }));
vi.mock('@/lib/p2p/swarmMesh.standalone', () => ({ getSwarmMeshStandalone: () => ({ broadcast: (_c: string, tx: unknown) => { m.sent.push(tx); }, getLibrary: () => [] }) }));
vi.mock('@/lib/storage/quotaGuard', async (load) => ({ ...await load<object>(), assertStorageWritable: async () => {} }));

const { SwarmChain } = await import('@/lib/blockchain/chain');
const { genIdentityKeyPair, computeUserId } = await import('@/lib/crypto');
const { signWalletTip } = await import('@/lib/blockchain/wallets/tipSignature');
const { getProfileTokenHolding, saveProfileTokenHolding } = await import('@/lib/blockchain/profileTokenBalance');
const { reconcileCreatorTokenTips } = await import('@/lib/blockchain/wallets/walletTips');
const { put } = await import('@/lib/store');
const holds = await import('@/lib/tokenHolds/holdStore');
const { lockedHolds } = await import('@/lib/tokenHolds/holdActions');
const { award, fillVault, readVault, setLimits, settleWins, takeBack, vaultAssets } = await import('../pageVault');
const { publishHosted, winsOn } = await import('../hostedStore');
const { MICROS } = await import('@/lib/roleplay/vaultPool');

type Chain = InstanceType<typeof SwarmChain>;
const chain = () => m.chain as Chain;
const TOKEN = { tokenId: 'nft-1700000000000-abc', ticker: 'TOK' };
const TOK = `creator:${TOKEN.tokenId}`;
const SWARM = 'chain:SWARM';

async function person(username: string): Promise<Who> {
  const keys = await genIdentityKeyPair();
  return { ...keys, id: await computeUserId(keys.publicKey), username };
}
const swarm = (id: string) => Number(chain().getSpendableBalance(id).toFixed(6));

let vex: Who, bo: Who;
let PAGE: string;
beforeEach(async () => {
  localStorage.clear();
  holds._resetHoldsForTest();
  m.sent = []; m.locked = false;
  m.chain = new SwarmChain();
  await chain().whenReady();
  [vex, bo] = await Promise.all([person('vex'), person('bo')]);
  (chain() as unknown as { chain: SwarmBlock[] }).chain.push({
    index: 1, hash: 'h1', timestamp: '2026-01-01T00:00:00.000Z',
    transactions: [{ id: 'mined', type: 'mining_reward', from: 'system', to: vex.id, amount: 100, fee: 0, timestamp: '2026-01-01T00:00:00.000Z', nonce: 1, signature: '', publicKey: '' } as SwarmTransaction],
  } as SwarmBlock);
  // A mined reward can be spent once enough blocks lie on it.
  for (let i = 2; i < 40; i += 1) (chain() as unknown as { chain: SwarmBlock[] }).chain.push({ index: i, hash: `h${i}`, timestamp: '2026-01-01T00:00:00.000Z', transactions: [] } as unknown as SwarmBlock);
  window.__p2pStatus = 'online';
  await saveProfileTokenHolding({ userId: vex.id, creatorUserId: vex.id, ...TOKEN, amount: 50, lastUpdated: new Date().toISOString() });
  for (const who of [vex, bo]) await put('users', { id: who.id, username: who.username, credits: 0 });
  await put('creditBalances', { userId: vex.id, balance: 40, totalEarned: 0, totalSpent: 0, totalBurned: 0, lastUpdated: '' });
  m.me = vex;
  PAGE = `quiz~${vex.id}`;
  await publishHosted({ address: PAGE, owner: vex.id, view: { title: 'Quiz', html: '<p>x</p>', css: '', js: '' }, rules: 'x' });
});

const LIMITS = { maxMicros: 2 * MICROS, perPlayer: 2, cooldownMs: 0 };
const paysOut = () => chain().getPendingTransactions().filter((tx) => tx.meta?.holdStep === 'pay');

describe('a Page Vault', () => {
  it('locks tokens, pays a winner once on the ledger, and gives the rest back', async () => {
    const start = swarm(vex.id);
    await fillVault(PAGE, { id: SWARM, ticker: 'SWARM' }, 10, LIMITS);
    expect(swarm(vex.id)).toBeCloseTo(start - 10, 6);
    // A Roleplay game must never take it for an adventure vault.
    expect(holds.listVaults(vex.id)).toEqual([]);
    expect((await lockedHolds(vex.id))).toMatchObject({ vaults: 0, pageVaults: [PAGE] });

    expect(await award(PAGE, bo.id, true)).toEqual({ micros: 2 * MICROS, ticker: 'SWARM' });
    await settleWins();
    expect(swarm(bo.id)).toBeCloseTo(2, 6);
    expect(paysOut()).toMatchObject([{ to: bo.id, amount: 2, meta: { holdPage: PAGE, holdOwner: vex.id } }]);
    expect((await readVault(PAGE))).toMatchObject({ owed: 0, held: [{ assetId: SWARM, micros: 8 * MICROS }] });

    expect(await takeBack(PAGE)).toMatchObject([{ ticker: 'SWARM', micros: 8 * MICROS }]);
    expect(swarm(vex.id) + swarm(bo.id)).toBeCloseTo(start, 6);
    expect((await lockedHolds(vex.id)).pageVaults).toEqual([]);
    // Closed: a win now is only a win.
    expect(await award(PAGE, bo.id, true)).toBeNull();
  });

  it('pays creator tokens too, and never Credits', async () => {
    expect((await vaultAssets(vex.id)).map((a) => a.kind)).not.toContain('credits');
    await expect(fillVault(PAGE, { id: 'credits', ticker: 'Credits' }, 1, LIMITS)).rejects.toThrow();
    await fillVault(PAGE, { id: TOK, ticker: 'TOK' }, 20, LIMITS);
    await expect(fillVault(PAGE, { id: SWARM, ticker: 'SWARM' }, 1, LIMITS)).rejects.toThrow(/another token/);
    await award(PAGE, bo.id, 1.5);
    await settleWins();
    await reconcileCreatorTokenTips(bo.id, chain().getPendingTransactions());
    expect((await getProfileTokenHolding(bo.id, TOKEN.tokenId))?.amount).toBe(1.5);
  });

  it('holds every win to the limits, whatever the rules ask for', async () => {
    await fillVault(PAGE, { id: SWARM, ticker: 'SWARM' }, 5, { maxMicros: 2 * MICROS, perPlayer: 2, cooldownMs: 60_000 });
    expect(await award(PAGE, vex.id, true)).toEqual({ refused: 'own' });
    expect(await award(PAGE, 'not-an-id', true)).toEqual({ refused: 'failed' });
    // The most per win.
    expect(await award(PAGE, bo.id, 1_000_000)).toEqual({ micros: 2 * MICROS, ticker: 'SWARM' });
    // The wait, which a clock set back does not shorten.
    expect(await award(PAGE, bo.id, true)).toEqual({ refused: 'cooldown' });
    const clock = vi.spyOn(Date, 'now');
    clock.mockReturnValue(performance.timeOrigin - 86_400_000);
    expect(await award(PAGE, bo.id, true)).toEqual({ refused: 'cooldown' });
    clock.mockRestore();
    await setLimits(PAGE, { maxMicros: 2 * MICROS, perPlayer: 2, cooldownMs: 0 });
    expect(await award(PAGE, bo.id, true)).toMatchObject({ micros: 2 * MICROS });
    expect(await award(PAGE, bo.id, true)).toEqual({ refused: 'limit' });
    // What is locked: the last winner gets what is there, and then it is empty.
    const [cat, dan] = await Promise.all([person('cat'), person('dan')]);
    expect(await award(PAGE, cat.id, true)).toMatchObject({ micros: MICROS });
    expect(await award(PAGE, dan.id, true)).toEqual({ refused: 'empty' });
    await settleWins();
    expect(paysOut().reduce((sum, tx) => sum + (tx.amount ?? 0), 0)).toBeCloseTo(5, 6);
  });

  it('answers wins that come at the same moment one at a time', async () => {
    await fillVault(PAGE, { id: SWARM, ticker: 'SWARM' }, 10, { ...LIMITS, perPlayer: 1 });
    const answers = await Promise.all(Array.from({ length: 6 }, () => award(PAGE, bo.id, true)));
    expect(answers.filter((a) => a && 'micros' in a)).toHaveLength(1);
    await settleWins();
    expect(swarm(bo.id)).toBeCloseTo(2, 6);
  });

  it('remembers a player from the ledger when this browser lost its notes, and pays no win twice', async () => {
    await fillVault(PAGE, { id: SWARM, ticker: 'SWARM' }, 10, LIMITS);
    await award(PAGE, bo.id, true);
    await settleWins();
    const [paid] = await winsOn(PAGE);
    const { saveWin } = await import('../hostedStore');
    // Another device noted the same win and tries to pay it as well.
    await saveWin({ ...paid, paid: false });
    await settleWins();
    expect(paysOut()).toHaveLength(1);
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('swarm-hosted-pages', 1);
      open.onsuccess = () => {
        const tx = open.result.transaction('wins', 'readwrite');
        tx.objectStore('wins').clear();
        tx.oncomplete = () => { open.result.close(); resolve(); };
      };
      open.onerror = () => reject(open.error);
    });
    // The wait still counts from the payment on the ledger.
    await setLimits(PAGE, { ...LIMITS, cooldownMs: 60_000 });
    expect(await award(PAGE, bo.id, true)).toEqual({ refused: 'cooldown' });
    await setLimits(PAGE, LIMITS);
    expect(await award(PAGE, bo.id, true)).toMatchObject({ micros: 2 * MICROS });
    expect(await award(PAGE, bo.id, true)).toEqual({ refused: 'limit' });
  });

  it('writes a win down while the wallet is locked, and sends it once it opens', async () => {
    await fillVault(PAGE, { id: SWARM, ticker: 'SWARM' }, 10, LIMITS);
    m.locked = true;
    await award(PAGE, bo.id, true);
    await settleWins();
    expect(paysOut()).toEqual([]);
    expect(await readVault(PAGE)).toMatchObject({ owed: 1, held: [{ micros: 8 * MICROS }], problem: expect.stringMatching(/locked/) });
    m.locked = false;
    await settleWins();
    expect(swarm(bo.id)).toBeCloseTo(2, 6);
    expect(await readVault(PAGE)).toMatchObject({ owed: 0, problem: '' });
  });

  it('can be opened by nobody else', async () => {
    await fillVault(PAGE, { id: SWARM, ticker: 'SWARM' }, 10, LIMITS);
    const [record] = holds.listPageVaults(vex.id);
    const { payFromVault, emptyVault } = await import('@/lib/tokenHolds/holdActions');
    m.me = bo;
    await expect(payFromVault(record, { id: 'x', nonce: 1, to: bo.id, assetId: SWARM, micros: 1 })).rejects.toThrow();
    await expect(emptyVault(record)).rejects.toThrow();
    expect(await award(PAGE, bo.id, true)).toBeNull();
    // Nor can its record be made out to somebody else's page.
    const { readBody } = await import('@/lib/tokenHolds/records');
    expect(readBody(record)).not.toBeNull();
    expect(readBody({ ...record, page: `quiz~${bo.id}` })).toBeNull();
  });
});
