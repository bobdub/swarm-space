import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
const { signWalletTip, verifyWalletTip } = await import('@/lib/blockchain/wallets/tipSignature');
const { getProfileTokenHolding, saveProfileTokenHolding } = await import('@/lib/blockchain/profileTokenBalance');
const { reconcileCreatorTokenTips } = await import('@/lib/blockchain/wallets/walletTips');
const { getCreditBalance } = await import('@/lib/credits');
const { put } = await import('@/lib/store');
const holds = await import('@/lib/tokenHolds/holdStore');
const { lockedHolds } = await import('@/lib/tokenHolds/holdActions');
const { AdventureVault, CREDITS_ID } = await import('../adventureVault');
const { NATIVE_MINTME_ASSET_ID, NATIVE_MINTME_CUSTODY } = await import('@/lib/blockchain/wallets/nativeMintmeLedger');
const { MICROS } = await import('../vaultPool');
const { joinNotes, keepNotes, loadNotes } = await import('../vaultNotes');
const { _setAccountDeviceIdForTest } = await import('@/lib/account/deviceId');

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
const total = (sums: number[]) => sums.reduce((a, b) => a + b, 0);

let vex: Who, bo: Who;
let vault: InstanceType<typeof AdventureVault>;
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
  vault = new AdventureVault(vex.id);
  await vault.ready();
});

describe('tokens', () => {
  it('leave the wallet when stored, reach the winner at once, and the rest comes back exactly', async () => {
    const start = swarm(vex.id);
    await vault.store(SWARM, 30.3);
    await vault.store(TOK, 20);
    expect(swarm(vex.id)).toBeCloseTo(start - 30.3, 6);
    expect(vault.pool()).toMatchObject([{ id: SWARM, total: 30_300_000, left: 30_300_000 }, { id: TOK, left: 20 * MICROS }]);

    expect(vault.award(bo.id, SWARM, 303_000)).toBe(true);
    expect(vault.award(bo.id, SWARM, 909_000)).toBe(true);
    expect(vault.award(bo.id, TOK, 5 * MICROS)).toBe(true);
    // Lower from the moment it is won, and no lower once it is paid.
    expect(vault.pool().map((a) => a.left)).toEqual([29_088_000, 15 * MICROS]);
    await vault.settle();
    expect(vault.owed()).toEqual([]);
    expect(vault.pool().map((a) => a.left)).toEqual([29_088_000, 15 * MICROS]);
    expect(swarm(bo.id)).toBeCloseTo(1.212, 6);
    await reconcileCreatorTokenTips(bo.id, chain().getPendingTransactions());
    expect((await getProfileTokenHolding(bo.id, TOKEN.tokenId))?.amount).toBe(5);

    expect((await lockedHolds(vex.id)).vaults).toBe(1);
    expect(await vault.close()).toEqual([{ ticker: 'SWARM', amount: 29.088 }, { ticker: 'TOK', amount: 15 }]);
    expect(vault.pool()).toEqual([]);
    expect((await lockedHolds(vex.id)).vaults).toBe(0);
    expect(total([swarm(vex.id), swarm(bo.id)])).toBeCloseTo(start, 6);
    expect((await getProfileTokenHolding(vex.id, TOKEN.tokenId))?.amount).toBe(45);
    // The next adventure starts from nothing.
    await vault.store(SWARM, 1);
    expect(vault.pool()).toMatchObject([{ total: MICROS, left: MICROS }]);
  });

  it('given away go out as a signed tip on the chain, once', async () => {
    await vault.store(SWARM, 10);
    expect(vault.award(bo.id, SWARM, 2 * MICROS, true)).toBe(true);
    expect(vault.award(bo.id, SWARM, MICROS)).toBe(true);
    await vault.settle();
    await vault.settle();
    const paid = chain().getPendingTransactions().filter((tx) => tx.to === bo.id);
    expect(paid).toMatchObject([
      { type: 'wallet_tip', amount: 2, meta: { intent: 'tip', holdStep: 'pay', holdOwner: vex.id, message: 'A gift in a Roleplay adventure' } },
      { type: 'wallet_tip', amount: 1, meta: { intent: 'transfer', message: 'Won in a Roleplay adventure' } },
    ]);
    expect(await verifyWalletTip(paid[0])).toBe(true);
    expect(swarm(bo.id)).toBe(3);
  });

  it('with 18 decimals are split and returned without losing a unit', async () => {
    const units = 700_000_000_000_000_000n;
    (chain() as unknown as { chain: SwarmBlock[] }).chain.push({ index: 40, hash: 'h40', timestamp: '2026-01-01T00:00:00.000Z', transactions: [
      { id: 'dep', type: 'external_deposit', from: '0xabc', to: vex.id, amount: 0.7, fee: 0, timestamp: '2026-01-01T00:00:00.000Z', nonce: 1, signature: '', publicKey: '',
        meta: { currency: 'MINTME', custody: NATIVE_MINTME_CUSTODY, amountUnits: units.toString() } },
    ] } as unknown as SwarmBlock);
    // 0.3 is a hair under three tenths in units, so the last part has to give way.
    await vault.store(NATIVE_MINTME_ASSET_ID, 0.3);
    expect(vault.award(bo.id, NATIVE_MINTME_ASSET_ID, 100_001)).toBe(true);
    expect(vault.award(bo.id, NATIVE_MINTME_ASSET_ID, 99_999)).toBe(true);
    await vault.settle();
    expect(vault.owed()).toEqual([]);
    expect(await vault.close()).toEqual([{ ticker: 'MINTME', amount: 0.1 }]);
    const [mine, theirs] = [vex.id, bo.id].map((id) => chain().getNativeMintMeBalanceUnits(id));
    expect(theirs).toBe(units * 2n / 7n);
    expect(mine + theirs).toBe(units);
  });

  it('are never promised twice, to oneself, or beyond what is there', async () => {
    await vault.store(SWARM, 2);
    expect(vault.award(vex.id, SWARM, 1)).toBe(false);
    expect(vault.award(bo.id, SWARM, 3 * MICROS)).toBe(false);
    expect(vault.award(bo.id, TOK, 1)).toBe(false);
    expect(vault.award(bo.id, SWARM, 2 * MICROS)).toBe(true);
    expect(vault.award(bo.id, SWARM, 1)).toBe(false);
    await expect(vault.store(SWARM, 0.1234567)).rejects.toThrow('6 decimal');
    await expect(vault.store(SWARM, 5000)).rejects.toThrow('to store');
  });

  it('wait for a locked wallet and are then paid once, also after a reload and an ended game', async () => {
    await vault.store(SWARM, 10);
    m.locked = true;
    vault.award(bo.id, SWARM, 2 * MICROS);
    await vault.settle();
    expect(vault.owed()).toHaveLength(1);
    expect(vault.problem()).toContain('locked');
    await expect(vault.close()).rejects.toThrow('locked');

    m.locked = false;
    const later = new AdventureVault(vex.id);
    await later.ready();
    expect(later.pool()).toMatchObject([{ left: 8 * MICROS }]);
    await Promise.all([later.settle(), later.settle()]);
    await later.settle();
    expect(swarm(bo.id)).toBe(2);
    expect(await later.close()).toEqual([{ ticker: 'SWARM', amount: 8 }]);
  });

  it('cannot be moved by anybody else', async () => {
    await vault.store(SWARM, 10);
    const lock = chain().getPendingTransactions().find((tx) => tx.meta?.holdStep === 'lock')!;
    const forged = await signWalletTip({ ...lock, id: 'forged', from: lock.to, to: bo.id, nonce: 5, publicKey: bo.publicKey, signature: '' }, bo.privateKey);
    expect(await chain().acceptWalletTip(forged)).toBe(false);
    // The record travels to peers, but its key opens for its maker alone.
    m.me = bo;
    const { payFromVault, emptyVault } = await import('@/lib/tokenHolds/holdActions');
    const [record] = holds.listVaults(vex.id);
    await expect(payFromVault(record, { id: 'x', nonce: 1, to: bo.id, assetId: SWARM, micros: 1 })).rejects.toThrow();
    await expect(emptyVault(record)).rejects.toThrow();
    expect(swarm(bo.id)).toBe(0);
  });
});

describe('Credits', () => {
  it('stay in the wallet until won, and are set aside only once', async () => {
    await vault.store(CREDITS_ID, 30);
    expect(await getCreditBalance(vex.id)).toBe(40);
    await expect(vault.store(CREDITS_ID, 11)).rejects.toThrow('to store');
    await expect(vault.store(CREDITS_ID, 1.5)).rejects.toThrow('whole');
    vault.award(bo.id, CREDITS_ID, 3 * MICROS);
    await vault.settle();
    await vault.settle();
    expect([await getCreditBalance(vex.id), await getCreditBalance(bo.id)]).toEqual([37, 3]);
    expect(vault.pool()).toMatchObject([{ total: 30 * MICROS, left: 27 * MICROS }]);
    expect(await vault.close()).toEqual([{ ticker: 'Credits', amount: 27 }]);
    expect(await getCreditBalance(vex.id)).toBe(37);
  });

  it('are never sent from another account signed in meanwhile', async () => {
    const other = await person('other');
    await put('creditBalances', { userId: other.id, balance: 50, totalEarned: 0, totalSpent: 0, totalBurned: 0, lastUpdated: '' });
    await vault.store(CREDITS_ID, 30);
    m.me = other;
    vault.award(bo.id, CREDITS_ID, 3 * MICROS);
    await vault.settle();
    expect(vault.owed()).toHaveLength(1);
    expect(await getCreditBalance(other.id)).toBe(50);
    m.me = vex;
    await vault.settle();
    expect(vault.owed()).toEqual([]);
    expect([await getCreditBalance(vex.id), await getCreditBalance(bo.id)]).toEqual([37, 3]);
  });

  it('spent elsewhere can no longer be won', async () => {
    await vault.store(CREDITS_ID, 30);
    await put('creditBalances', { userId: vex.id, balance: 5, totalEarned: 0, totalSpent: 0, totalBurned: 0, lastUpdated: '' });
    await vault.refresh();
    expect(vault.pool()[0].left).toBe(5 * MICROS);
  });
});

describe('on two of the Dragon Master’s devices', () => {
  const KEY = () => `roleplay:v1:vault:${vex.id}`;
  /** Each browser has a name and notes of its own. The ledger and the Credits are the member's on both. */
  const devices: Record<string, { notes: string | null; vault: InstanceType<typeof AdventureVault> }> = {};
  let now = '';
  const at = (name: string) => {
    if (now) devices[now].notes = localStorage.getItem(KEY());
    devices[name] ??= { notes: null, vault: new AdventureVault(vex.id) };
    _setAccountDeviceIdForTest(name);
    if (devices[name].notes) localStorage.setItem(KEY(), devices[name].notes!); else localStorage.removeItem(KEY());
    now = name;
    return devices[name].vault;
  };
  /** The notes of one go to the other. */
  const hear = (from: string, to: string) => {
    at(from);
    const sent = loadNotes(vex.id);
    at(to);
    keepNotes(vex.id, joinNotes(sent, loadNotes(vex.id)));
    return devices[to].vault;
  };
  const wait = (ms: number) => vi.spyOn(Date, 'now').mockReturnValue(Date.now() + ms);
  beforeEach(() => { for (const name of Object.keys(devices)) delete devices[name]; now = ''; });
  afterEach(() => { vi.restoreAllMocks(); _setAccountDeviceIdForTest(null); });

  it('a win is still paid when the rest was taken back in the very same millisecond', async () => {
    // The ledger takes one payment per place in a sender's order: taking the rest back must not sit in the win's place.
    wait(0);
    const a = at('a');
    await a.store(SWARM, 10);
    m.locked = true;
    a.award(bo.id, SWARM, 2 * MICROS);
    await a.settle();
    m.locked = false;
    const b = hear('a', 'b');
    await b.ready();
    expect(await b.close()).toEqual([{ ticker: 'SWARM', amount: 8 }]);
    wait(61_000);
    await b.settle();
    expect([swarm(bo.id), b.owed().length, b.problem()]).toEqual([2, 0, '']);
  });

  it('closing on the other one leaves the winner what is owed, and either pays it, once', async () => {
    const start = swarm(vex.id);
    const a = at('a');
    await a.store(SWARM, 10);
    await a.store(CREDITS_ID, 30);
    m.locked = true;
    a.award(bo.id, SWARM, 2 * MICROS);
    await a.settle();
    m.locked = false;
    const b = hear('a', 'b');
    await b.ready();
    expect(b.owed()).toHaveLength(1);
    // Just won: the other device has it to itself for now, and nothing of it comes back here.
    expect(await b.close()).toEqual([{ ticker: 'SWARM', amount: 8 }, { ticker: 'Credits', amount: 30 }]);
    expect([swarm(bo.id), b.owed().length]).toEqual([0, 1]);
    wait(61_000);
    await b.settle();
    expect([swarm(bo.id), b.owed().length, b.problem()]).toEqual([2, 0, '']);
    // The first device hadn't heard, and tries as well.
    await at('a').settle();
    expect(swarm(bo.id)).toBe(2);
    expect(hear('b', 'a').pool()).toEqual([]);
    expect(total([swarm(vex.id), swarm(bo.id)])).toBeCloseTo(start, 6);
  });

  it('a win of Credits is paid by one of them, and lowers what both have left', async () => {
    const a = at('a');
    await a.store(CREDITS_ID, 30);
    const b = hear('a', 'b');
    await b.ready();
    b.award(bo.id, CREDITS_ID, 5 * MICROS);
    await b.settle();
    at('a');
    a.award(bo.id, CREDITS_ID, 3 * MICROS);
    await a.settle();
    await hear('b', 'a').refresh();
    await hear('a', 'b').refresh();
    expect(b.pool()).toMatchObject([{ total: 30 * MICROS, left: 22 * MICROS }]);
    at('a');
    expect(a.pool()).toMatchObject([{ total: 30 * MICROS, left: 22 * MICROS }]);
    await a.settle();
    expect([await getCreditBalance(vex.id), await getCreditBalance(bo.id)]).toEqual([32, 8]);
  });

  it('what another device paid stays out of reach until its transfer is on this ledger too', async () => {
    const a = at('a');
    await a.store(SWARM, 10);
    const { vaultId, ...notes } = loadNotes(vex.id);
    keepNotes(vex.id, { ...notes, vaultId, wins: [{ id: 'w', nonce: 1, vaultId: vaultId!, to: bo.id, asset: SWARM, ticker: 'SWARM', micros: 4 * MICROS, by: 'b', paid: true }] });
    expect(a.owed()).toEqual([]);
    expect(a.pool()).toMatchObject([{ left: 6 * MICROS }]);
    expect(await a.close()).toEqual([{ ticker: 'SWARM', amount: 6 }]);
  });

  it('many paid wins later, the first is still remembered as paid and kept back', async () => {
    const a = at('a');
    await a.store(SWARM, 100);
    const { vaultId, ...notes } = loadNotes(vex.id);
    const wins = Array.from({ length: 150 }, (_, i) => ({ id: `w${i}`, nonce: i + 1, vaultId: vaultId!, to: bo.id, asset: SWARM, ticker: 'SWARM', micros: MICROS / 2, by: 'b' }));
    keepNotes(vex.id, { ...notes, vaultId, wins: wins.map((w) => ({ ...w, paid: true as const })) });
    keepNotes(vex.id, joinNotes({ ...notes, vaultId, wins: [wins[0]] }, loadNotes(vex.id)));
    expect(a.owed()).toEqual([]);
    expect(a.pool()).toMatchObject([{ left: 25 * MICROS }]);
  });
});
