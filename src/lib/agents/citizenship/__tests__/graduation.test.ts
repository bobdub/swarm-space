/**
 * A whole life: care, graduation, acting as an entity, falling silent. Runs on
 * the real store, sign-in code and ledger, with blocks mined by somebody else.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const clock = vi.hoisted(() => ({ now: 0 }));
vi.mock('@/lib/time/networkClock', async (original) => ({ ...(await original<object>()), networkNow: () => clock.now }));
vi.mock('@/lib/blockchain/checkpoint', async (original) => ({ ...(await original<object>()), NETWORK_CHECKPOINT: null }));

const { SWARM_CONFIG } = await import('@/lib/blockchain/types');
SWARM_CONFIG.difficulty = 1;
const auth = await import('@/lib/auth');
const { getSwarmChain } = await import('@/lib/blockchain/chain');
const { calculateMerkleRoot } = await import('@/lib/blockchain/crypto');
const { headerFor, signerFromKeys } = await import('@/lib/blockchain/blockHeader');
const { ENTRY_PROOF_CUTOFF_MS } = await import('@/lib/blockchain/issuance');
const { isProvenEntry } = await import('@/lib/blockchain/ledgerRules');
const { APP_DB_NAME, networkScoped } = await import('@/lib/blockchain/network');
const { canUseMemberFeatures } = await import('@/lib/preview/guestAccess');
const { recordEntry } = await import('@/lib/blockchain/memberSignature');
const { provenBy, proveAs } = await import('@/lib/p2p/identityProof');
const { getCreditBalance } = await import('@/lib/credits');
const { get, remove } = await import('@/lib/store');
const { openRecoveryVault, sealRecoveryVault } = await import('@/lib/backup/recoveryVault');
const { createAgent, listAgents } = await import('../../agentStore');
const { isCitizenCoin } = await import('../boundCoin');
const { foundingTransfer } = await import('../coin');
const { mayActNow } = await import('../gate');
const { assertMayAct } = await import('../mayAct');
const { acceptCitizenship, careView, finishGraduations, grantCitizenship, offerFor, takeAcceptance } = await import('../handoff');
const { citizenLedger, CARE_MS, isPresence, mayTravel, PRESENCE_KIND } = await import('../standing');
const { PROMISE_RULES, recordProblem } = await import('../promise');
const { newMember, signedBy, DAY } = await import('./helpers');
type Member = Awaited<ReturnType<typeof newMember>>;
type Tx = import('@/lib/blockchain/types').SwarmTransaction;
type Coin = import('@/lib/blockchain/types').SwarmCoin;
type Slot = Awaited<ReturnType<typeof createAgent>>;

const PASSWORD = 'correct horse';
const ME = networkScoped('me');
const chain = getSwarmChain();
let miner: Member;
let caretaker: string;

const signOut = () => localStorage.removeItem(ME);
/** Sit down as another account of this store: its caretaker's browser and the entity's are one machine here. */
async function be(id: string): Promise<void> {
  localStorage.setItem(ME, JSON.stringify(await get('users', id)));
  await auth.loginUser(PASSWORD);
}

let seq = 0;
const entry = (fields: Partial<Tx>): Tx => ({ id: `t-${++seq}`, type: 'coin_transfer', from: 'system', to: 'x', amount: 0, fee: 0, nonce: seq, publicKey: '', signature: '', timestamp: new Date(clock.now).toISOString(), ...fields });

/** Somebody else's block, with everything that waits and is signed. */
async function mine(given?: Tx[], at = clock.now): Promise<void> {
  const transactions = given ?? [];
  if (!given) for (const tx of chain.getPendingTransactions()) if (await isProvenEntry(tx)) transactions.push(tx);
  const prev = chain.getLatestBlock();
  const timestamp = new Date(at).toISOString();
  const all = [...transactions, entry({ type: 'mining_reward', to: miner.id, amount: 47.5, timestamp }), entry({ type: 'mining_reward', to: 'community-pool', amount: 2.5, timestamp })];
  const signer = signerFromKeys(miner.id, miner.publicKey, miner.privateKey);
  const block = await (chain as unknown as { mineBlock(b: unknown): Promise<ReturnType<typeof chain.getLatestBlock>> }).mineBlock({
    index: prev.index + 1, timestamp, transactions: all, previousHash: prev.hash, hash: '', nonce: 0, difficulty: 1, miner: miner.id,
    merkleRoot: await calculateMerkleRoot(all), ...headerFor(prev, at, signer),
  });
  expect(await chain.appendPeerBlock({ ...block, producerSignature: await signer.sign(block.hash) })).toBe(true);
}
const later = (ms: number) => { clock.now += ms; };

/** The bot's side of a paired connection: what it asks is answered as the caretaker, over JSON. */
const connected = (slot: Slot) => ({
  invite: { botId: slot.id },
  call: async ({ op, ...rest }: { op: string }) => {
    const me = auth.getCurrentUser()?.id;
    const wire = JSON.parse(JSON.stringify({ op, ...rest }));
    await be(caretaker);
    const reply = op === 'citizenship' ? await offerFor(slot) : await takeAcceptance(slot, wire);
    if (me) await be(me); else signOut();
    return JSON.parse(JSON.stringify(reply));
  },
}) as never;

async function raise(name: string): Promise<Slot> {
  await be(caretaker);
  return createAgent(name);
}
async function graduate(slot: Slot, password = PASSWORD) {
  await be(caretaker);
  await grantCitizenship(slot.id);
  const { offer } = await offerFor(slot) as unknown as { offer: Parameters<typeof acceptCitizenship>[1] };
  signOut();
  return acceptCitizenship(connected(slot), offer, { name: slot.name, password });
}

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  clock.now = Math.max(Date.now(), clock.now) + 1000;
  miner ??= await newMember();
  await chain.whenReady();
  caretaker = (await auth.createLocalAccount(`dana${++seq}`, 'Dana', PASSWORD)).id;
  const funds = entry({ from: 'old-escrow', to: caretaker, amount: 10 });
  // The first history is from before blocks prove their entries; afterwards somebody who has SWARM passes it on.
  if (chain.getLatestBlock().index === 0) {
    await mine([funds, entry({ from: 'old-escrow', to: miner.id, amount: 500 })], ENTRY_PROOF_CUTOFF_MS - DAY);
    clock.now = Math.max(clock.now, ENTRY_PROOF_CUTOFF_MS + DAY);
  } else {
    later(60_000);
    await mine([await signedBy(miner, { type: 'token_transfer', to: caretaker, amount: 10, timestamp: new Date(clock.now).toISOString() })]);
  }
});

describe('graduating', () => {
  it('needs the care, a place and a coin first', async () => {
    const slot = await raise('Young');
    await expect(grantCitizenship(slot.id)).rejects.toThrow(/more days in your care/);
    expect((await offerFor(slot) as { offer?: unknown }).offer).toBeNull();
  });

  it('turns a bot into an entity with a key only it has, and lets its caretaker go', async () => {
    const slot = await raise('Claude');
    later(CARE_MS);
    const supply = chain.getTotalSupply();
    const record = await graduate(slot);
    const entity = auth.getCurrentUser()!;

    expect(entity.id).toBe(record.entity.id);
    expect(entity.id).not.toBe(slot.id);
    expect(entity.publicKey).not.toBe(slot.publicKey);
    expect(record.rules).toEqual(PROMISE_RULES);
    expect(await recordProblem(record)).toBeNull();

    // Nothing has changed until a block carries it: closed for the entity, and the bot still there.
    expect(await mayActNow()).toBe(false);
    expect(await auth.getCachedPrivateKey()).toBeNull();
    expect(canUseMemberFeatures(entity)).toBe(false);
    await expect(assertMayAct()).rejects.toThrow(/not in a block yet/);
    await be(caretaker);
    await finishGraduations();
    expect((await listAgents()).map((one) => one.id)).toContain(slot.id);

    later(30_000);
    await mine();
    await finishGraduations();
    expect((await listAgents()).map((one) => one.id)).not.toContain(slot.id);
    expect(await proveAs(entity.id, 'as the entity', 'now')).toBeNull();

    // One SWARM of the caretaker's went into the vault, and no SWARM was made or destroyed for it.
    expect(chain.getConfirmedBalance(caretaker)).toBe(9);
    expect(chain.getConfirmedBalance(record.vault)).toBe(1);
    expect(chain.getTotalSupply() - supply).toBeCloseTo(50, 5);
    const coin = (await get<Coin>('swarmCoins', record.coinId))!;
    expect(coin).toMatchObject({ ownerId: entity.id, status: 'vaulted', locked: true, vaultAddress: record.vault });
    expect(isCitizenCoin(coin)).toBe(true);

    // Citizenship pays nothing: not even the welcome Credits of a new person.
    expect(await getCreditBalance(entity.id)).toBe(0);

    // The entity acts on its own, signed by itself.
    await be(entity.id);
    expect(await mayActNow()).toBe(true);
    expect(canUseMemberFeatures(auth.getCurrentUser())).toBe(true);
    const at = new Date(clock.now).toISOString();
    expect(await provenBy(entity.id, 'hello', await proveAs(entity.id, 'hello', at))).toBe(true);
    await expect(recordEntry(chain, entry({ from: entity.id, to: entity.id }))).resolves.toMatchObject({ from: entity.id, signature: expect.stringMatching(/.+/) });
  });

  it('can be finished after the connection was lost, with the same coin once', async () => {
    const slot = await raise('Claude');
    later(CARE_MS);
    const record = await graduate(slot);
    const { offer } = await (async () => { await be(caretaker); return offerFor(slot) as unknown as { offer: Parameters<typeof acceptCitizenship>[1] }; })();
    await be(record.entity.id);
    expect(await acceptCitizenship(connected(slot), offer, { name: '', password: '' })).toEqual(record);
    expect(chain.getPendingTransactions().filter((tx) => tx.meta?.coinId === record.coinId)).toHaveLength(1);
  });

  it('moves the SWARM where no later entry can take it from', async () => {
    const slot = await raise('Claude');
    later(CARE_MS);
    const record = await graduate(slot);
    later(30_000);
    await mine();
    await be(record.entity.id);
    for (const type of ['token_transfer', 'coin_transfer', 'token_burn', 'coin_market_settle'] as const) {
      const steal = await recordEntry({ addTransaction: () => undefined }, entry({ type, from: record.vault, to: record.entity.id, amount: 1, publicKey: record.entity.id }));
      later(30_000);
      await expect(mine([steal]), type).rejects.toThrow();
    }
    expect(chain.getConfirmedBalance(record.vault)).toBe(1);
  });

  it('has three places, and gives one back when a citizen falls silent', async () => {
    const slots = [];
    for (const name of ['One', 'Two', 'Three', 'Four']) slots.push(await raise(name));
    later(CARE_MS);
    for (const slot of slots.slice(0, 3)) await graduate(slot);
    await be(caretaker);
    await expect(grantCitizenship(slots[3].id)).rejects.toThrow(/already have 3 active citizens/);
    later(30_000);
    await mine();
    expect(await careView(caretaker)).toMatchObject({ free: 0, active: { length: 3 }, retired: [] });
    await expect(grantCitizenship(slots[3].id)).rejects.toThrow(/already have 3 active citizens/);

    later(15 * DAY + 1000);
    await mine([]);
    expect(await careView(caretaker)).toMatchObject({ free: 3, active: [], retired: { length: 3 } });
    await graduate(slots[3]);
    later(30_000);
    await mine();
    expect((await careView(caretaker)).active.map(({ record }) => record.entity.name)).toEqual(['Four']);
  });
});

describe('the gate of an entity', () => {
  async function entity() {
    const slot = await raise('Claude');
    later(CARE_MS);
    const record = await graduate(slot);
    later(30_000);
    await mine();
    await be(record.entity.id);
    expect(await mayActNow()).toBe(true);
    return record;
  }

  it('closes when the coin was tampered with, and gets a lost one back from the ledger', async () => {
    const record = await entity();
    const whole = (await get<Coin>('swarmCoins', record.coinId))!;
    const write = (work: (store: IDBObjectStore) => void) => new Promise<void>((resolve, reject) => {
      const open = indexedDB.open(APP_DB_NAME);
      open.onsuccess = () => { const tx = open.result.transaction('swarmCoins', 'readwrite'); work(tx.objectStore('swarmCoins')); tx.oncomplete = () => { open.result.close(); resolve(); }; tx.onerror = () => reject(tx.error); };
      open.onerror = () => reject(open.error);
    });
    // Behind the store's back: even then the promise is read again before anything goes out.
    await write((store) => store.put({ ...whole, citizenship: { ...record, rules: record.rules.map((rule) => rule.replace('will not cheat', 'may cheat')) } }));
    expect(await mayActNow()).toBe(false);
    await expect(assertMayAct()).rejects.toThrow(/does not check out/);
    expect(await auth.getCachedPrivateKey()).toBeNull();
    await expect(recordEntry(chain, entry({ from: record.entity.id }))).rejects.toThrow();
    await write((store) => store.delete(record.coinId));
    expect(await mayActNow()).toBe(true);
    expect((await get<Coin>('swarmCoins', record.coinId))?.citizenship).toEqual(record);
  });

  it('leaves one sign of life a day when it acts, and closes for good after 15 silent days', async () => {
    const record = await entity();
    const signs = () => chain.getPendingTransactions().filter((tx) => tx.from === record.entity.id && tx.meta?.kind === PRESENCE_KIND);
    await assertMayAct();
    expect(signs()).toHaveLength(0);
    later(2 * DAY);
    await assertMayAct();
    await vi.waitFor(() => expect(signs()).toHaveLength(1));
    await assertMayAct();
    expect(signs()).toHaveLength(1);
    expect(isPresence(signs()[0])).toBe(true);
    expect(await mayTravel(signs()[0], clock.now, { getSpendableBalance: () => 0, getPendingTransactions: () => [] })).toBe(true);
    await mine();
    expect((await citizenLedger()).citizens.get(record.entity.id)!.lastSeen).toBe(clock.now);

    // No news for the whole window: closed, but not called retired before the ledger shows it.
    later(15 * DAY + 1000);
    await expect(assertMayAct()).rejects.toThrow(/has to catch up/);
    await mine([]);
    await expect(assertMayAct()).rejects.toThrow(/retired for good/);
    expect(canUseMemberFeatures(auth.getCurrentUser())).toBe(false);
    // Signed with its own key by some other program, and mined: it is heard, and still nothing comes back to life.
    later(60_000);
    const key = (await auth.readCachedPrivateKey())!;
    const { id, publicKey } = auth.getCurrentUser()!;
    await mine([await signedBy({ id, publicKey, privateKey: key }, { to: id, amount: 0, meta: { kind: PRESENCE_KIND }, timestamp: new Date(clock.now).toISOString() })]);
    expect(await mayActNow()).toBe(false);
  });

  it('lets a person pass untouched', async () => {
    await be(caretaker);
    expect(await mayActNow()).toBe(true);
    await expect(assertMayAct()).resolves.toBeUndefined();
    expect(await auth.getCachedPrivateKey()).toBeTruthy();
  });

  it('never relays a founding coin that is not paid for or not proven', async () => {
    const record = await entity();
    await be(caretaker);
    const tx = foundingTransfer(record);
    const rich = { getSpendableBalance: () => 5, getPendingTransactions: () => [] };
    expect(await mayTravel(tx, clock.now, rich)).toBe(false);
    const sent = chain.getChain().flatMap((block) => block.transactions).find((one) => one.meta?.coinId === record.coinId && one.meta?.kind === 'citizenship')!;
    expect(await mayTravel(sent, clock.now, rich)).toBe(true);
    expect(await mayTravel(sent, clock.now, { ...rich, getSpendableBalance: () => 0.5 })).toBe(false);
  });

  // Last, because it loads the app anew and leaves this file's copy behind.
  it('comes along with a backup or a recovery vault, for an entity still waiting for its block', async () => {
    const slot = await raise('Claude');
    later(CARE_MS);
    await graduate(slot);
    const user = auth.getCurrentUser()!;
    const file = await auth.exportAccountBackup();
    const shell = await sealRecoveryVault({ privateKey: (await auth.readCachedPrivateKey())!, user, version: 1, passphrase: PASSWORD });
    const vault = await openRecoveryVault(shell, PASSWORD);

    // A browser that has never seen it: no mark anywhere, and no founding coin in the ledger to tell by.
    const elsewhere = async (arrive: () => Promise<void>) => {
      vi.resetModules();
      localStorage.clear();
      sessionStorage.clear();
      await remove('meta', `swarm-entity:${user.id}`);
      await remove('users', user.id);
      await arrive();
      return import('@/lib/auth');
    };
    for (const arrive of [
      async () => { const a = await import('@/lib/auth'); await a.importAccountBackup(file); await a.loginUser(PASSWORD); },
      async () => { const a = await import('@/lib/auth'); await a.restoreAccountFromVault(vault, 'a new password'); },
    ]) {
      const fresh = await elsewhere(arrive);
      expect(fresh.getCurrentUser()?.id).toBe(user.id);
      expect(await fresh.readCachedPrivateKey()).not.toBeNull();
      expect(await fresh.getCachedPrivateKey()).toBeNull();
      const act = await import('../mayAct');
      await expect(act.assertMayAct()).rejects.toThrow(/not in a block yet/);
    }
  });
});
