/** A whole quiz on a real chain: every entry the app writes is one peers accept, and what the app would never write is refused. */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ now: 0, user: null as null | { id: string; publicKey: string }, key: null as string | null, chain: null as unknown }));
vi.mock('@/lib/time/networkClock', () => ({ networkNow: () => f.now }));
vi.mock('@/lib/blockchain/chainHealthBridge', () => ({ recordBlockAccepted: () => {}, bootstrapChainBridge: () => {}, resolveFork: () => 'keep' }));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => f.user, getCachedPrivateKey: async () => f.key, WALLET_LOCK_EVENT: 'wallet-lock-changed' }));
vi.mock('@/lib/storage/quotaGuard', () => ({ assertStorageWritable: async () => {} }));

const types = await import('@/lib/blockchain/types');
types.SWARM_CONFIG.difficulty = 1;
const chainModule = await import('@/lib/blockchain/chain');
const { SwarmChain } = chainModule;
vi.spyOn(chainModule, 'getSwarmChain').mockImplementation(() => f.chain as never);
const { calculateMerkleRoot } = await import('@/lib/blockchain/crypto');
const { genIdentityKeyPair, computeUserId } = await import('@/lib/crypto');
const { signWalletTip } = await import('@/lib/blockchain/wallets/tipSignature');
const { headerFor, signerFromKeys } = await import('@/lib/blockchain/blockHeader');
const { SPEND_CHECK_CUTOFF_MS } = await import('@/lib/blockchain/issuance');
const { VILLAGE_CHEST_ADDRESS } = await import('@/lib/world/tradingStand/villageChest');
const { getAll, openDB } = await import('@/lib/store');
const { _resetPlayModeForTest } = await import('@/lib/world/playMode');
const L = await import('../quizLedger');
const P = await import('../quizPlay');
const { drawPaper } = await import('../quizDraw');
const { LAST_ENTRY_MS, quizCloses, quizOpens } = await import('../quizTime');
const { _resetQuizKeeperForTest, tendQuiz } = await import('../quizKeeper');

type Chain = InstanceType<typeof SwarmChain>;
type Block = ReturnType<Chain['getChain']>[number];
type Tx = Block['transactions'][number];
type Member = Awaited<ReturnType<typeof newMember>>;
const POOL = 'community-pool';

async function newMember() {
  const keys = await genIdentityKeyPair();
  const userId = await computeUserId(keys.publicKey);
  return { ...keys, userId, signer: signerFromKeys(userId, keys.publicKey, keys.privateKey) };
}
let seq = 0;
const entry = (fields: Partial<Tx>): Tx => ({
  id: `t-${++seq}`, type: 'token_transfer', from: 'system', to: 'swarm-network', amount: 0, fee: 0, nonce: ++seq,
  publicKey: '', signature: '', timestamp: new Date(f.now).toISOString(), ...fields,
} as Tx);
const signed = (by: Member, fields: Partial<Tx>) => signWalletTip(entry({ from: by.userId, publicKey: by.publicKey, ...fields }), by.privateKey);
async function forge(transactions: Tx[], at: number): Promise<Block> {
  const prev = chain.getLatestBlock();
  const all = [...transactions, entry({ type: 'mining_reward', to: miner.userId, amount: 47.5 }), entry({ type: 'mining_reward', to: POOL, amount: 2.5 })];
  const block = {
    index: prev.index + 1, timestamp: new Date(at).toISOString(), transactions: all, previousHash: prev.hash, hash: '', nonce: 0,
    difficulty: 1, miner: miner.userId, merkleRoot: await calculateMerkleRoot(all), ...headerFor(prev, at, miner.signer),
  };
  const mined = await (chain as unknown as { mineBlock(b: unknown): Promise<Block> }).mineBlock(block);
  return { ...mined, producerSignature: await miner.signer.sign(mined.hash) };
}
const accepts = async (...txs: Tx[]) => { f.now += 30_000; return chain.appendPeerBlock(await forge(txs, f.now)); };
const mine = async () => { f.now += 30_000; expect(await chain.minePendingTransactions(miner.userId, undefined, { allowEmpty: true, signer: miner.signer })).not.toBeNull(); };

let chain: Chain, ann: Member, ben: Member, miner: Member;
const as = (m: Member) => { f.user = { id: m.userId, publicKey: m.publicKey }; f.key = m.privateKey; };
const nights = () => L.quizNights(chain.getChain().flatMap((b) => b.transactions));
const entrants = (week: number) => [...(nights().get(week)?.entrants.values() ?? [])];

/** Answer all twenty, `right` of them correctly. */
function play(m: Member, week: number, right: number) {
  const paper = drawPaper(m.userId, week, (w) => nights().get(w)?.topic);
  for (let i = 0; i < L.QUIZ_LENGTH; i++) { P.askNext(week, m.userId, paper); P.answer(week, m.userId, i < right ? 0 : 2); }
}

beforeEach(async () => {
  localStorage.clear();
  _resetPlayModeForTest({ online: true });
  _resetQuizKeeperForTest();
  Object.assign(window, { __swarmMeshState: { miningActive: true, connectedPeers: 1, updatedAt: Date.now() } });
  const db = await openDB();
  await Promise.all([...db.objectStoreNames].map((name) => new Promise<void>((done) => {
    const t = db.transaction(name, 'readwrite'); t.objectStore(name).clear(); t.oncomplete = () => done(); t.onerror = () => done();
  })));
  [ann, ben, miner] = await Promise.all([newMember(), newMember(), newMember()]);
  chain = new SwarmChain();
  await chain.whenReady();
  f.chain = chain;
  f.now = SPEND_CHECK_CUTOFF_MS - 60_000;
  expect(await chain.appendPeerBlock(await forge([
    entry({ from: 'old-escrow', to: ann.userId, amount: 100 }),
    entry({ from: 'old-escrow', to: ben.userId, amount: 100 }),
    entry({ from: 'old-escrow', to: VILLAGE_CHEST_ADDRESS, amount: 100 }),
  ], f.now))).toBe(true);
  f.now = quizOpens(1) + 60_000;
  as(ann);
});


describe('a quiz from the first coin to the payout', () => {
  it('takes fees, answers and villagers, then pays the best score and the swarm, once', async () => {
    await P.enterQuiz();
    await P.enterQuiz();
    as(ben);
    await P.enterQuiz();
    await mine();
    expect(chain.getConfirmedBalance(ann.userId)).toBe(98);
    play(ann, 1, 20);
    play(ben, 1, 3);
    as(ann);
    await tendQuiz();
    as(ben);
    await P.handIn(1);
    await mine();
    f.now = quizCloses(1) - LAST_ENTRY_MS - 1000;
    await tendQuiz();
    await mine();
    expect(entrants(1)).toHaveLength(2 + L.VILLAGERS_A_WEEK);
    expect(chain.getConfirmedBalance(VILLAGE_CHEST_ADDRESS)).toBe(92);
    const kitty = chain.getConfirmedBalance(L.kittyAddress(1));
    expect(kitty).toBeCloseTo(12.000002, 6);

    // Nothing leaves before nine, nor before a block says it is nine.
    f.now = quizCloses(1) + 60_000;
    await tendQuiz();
    expect(chain.getPendingTransactions()).toEqual([]);
    await mine();
    await tendQuiz();
    await tendQuiz();
    await mine();
    expect(chain.getPendingTransactions()).toEqual([]);
    const won = Math.floor((12_000_002 - 2_400_000)) / 1e6;
    expect(chain.getConfirmedBalance(ann.userId)).toBeCloseTo(98 - L.SHEET_AMOUNT + won, 6);
    expect(chain.getConfirmedBalance(L.kittyAddress(1))).toBeCloseTo(0, 6);
    expect(nights().get(1)!.given).toBeCloseTo(2.4, 6);
    expect(L.quizRecord(nights(), f.now)[0]).toMatchObject({ key: ann.userId, best: 20, wins: 1, winnings: won });

    // The winner hears of it once.
    const lines: string[] = [];
    const hear = (e: Event) => lines.push((e as CustomEvent<{ text: string }>).detail.text);
    window.addEventListener('pub:chat-line', hear);
    as(ann);
    await tendQuiz();
    await tendQuiz();
    window.removeEventListener('pub:chat-line', hear);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("won Bob's Kitty with 20 right");
    expect((await getAll<{ title: string }>('notifications')).filter((n) => n.title === "You won Bob's Kitty")).toHaveLength(1);
  });

  it('takes no fee from somebody who could not hand in afterwards', async () => {
    expect(await accepts(await signed(ann, { to: ben.userId, amount: 98 }))).toBe(true);
    await expect(P.enterQuiz()).rejects.toThrow('0.000001 more to hand in');
    expect(chain.getPendingTransactions()).toEqual([]);
  });

  it('pays out and lets people in even when somebody took the ids for something else', async () => {
    const squat = (id: string) => signed(ben, { id, to: miner.userId, amount: 1 });
    expect(await accepts(await squat(L.entryId(1, ann.userId)), await squat(L.giftId(1)), await squat(L.prizeId(1, ann.userId)))).toBe(true);
    await P.enterQuiz();
    await P.enterQuiz();
    await mine();
    expect(entrants(1).map((e) => e.key)).toEqual([ann.userId]);
    f.now = quizCloses(1) + 60_000;
    await mine();
    await tendQuiz();
    await tendQuiz();
    await mine();
    expect(chain.getPendingTransactions()).toEqual([]);
    expect(nights().get(1)!.given).toBe(0.4);
    expect(entrants(1)[0].won).toBe(1.6);
  });

  it('lets one member choose the next topic; whoever comes second pays nothing', async () => {
    await P.chooseTopic('space');
    as(ben);
    await expect(P.chooseTopic('food')).rejects.toThrow('Nothing was charged');
    // Chosen at the same moment on a device that hadn't heard.
    chain.addTransaction(await signed(ben, { id: L.topicId(2, ben.userId), to: L.kittyAddress(2), amount: L.TOPIC_FEE, meta: { quiz: 'topic', week: 2, topic: 'food' } as never }));
    await mine();
    await mine();
    expect(chain.getPendingTransactions()).toEqual([]);
    expect(chain.getConfirmedBalance(ben.userId)).toBe(100);
    expect(nights().get(2)).toMatchObject({ topic: 'space', topicBy: ann.userId });
  });

  it('hands in what was answered when time runs out, and shuts the door half an hour before', async () => {
    await P.enterQuiz();
    await mine();
    P.askNext(1, ann.userId, drawPaper(ann.userId, 1, () => undefined));
    P.answer(1, ann.userId, 0);
    await tendQuiz();
    await mine();
    expect(entrants(1).find((e) => e.key === ann.userId)!.marks).toBeNull();
    f.now = quizCloses(1) - 5 * 60_000;
    await tendQuiz();
    await mine();
    expect(entrants(1).find((e) => e.key === ann.userId)!.marks).toBe('0'.padEnd(20, '-'));
    as(ben);
    await expect(P.enterQuiz()).rejects.toThrow('Entries are closed');
  });
});

describe('what peers refuse', () => {
  const into = (by: Member, meta: Record<string, unknown>, amount: number, week = 1) => signed(by, { to: L.kittyAddress(week), amount, meta: { week, ...meta } as never });
  const outOf = (by: Member, to: string, amount: number, meta: Record<string, unknown>) => signed(by, { from: L.kittyAddress(1), to, amount, meta: { week: 1, ...meta } as never });
  const sheet = (by: Member, right: number) => into(by, { quiz: 'sheet', marks: '0'.repeat(right).padEnd(20, '1') }, L.SHEET_AMOUNT);

  it('a wrong fee, a second entry, answers without an entry or twice, and anything late', async () => {
    expect(await accepts(await into(ann, { quiz: 'entry' }, 1))).toBe(false);
    expect(await accepts(await into(ann, { quiz: 'entry' }, 1.9999996))).toBe(false);
    expect(await accepts(await into(ann, {}, 5))).toBe(false);
    expect(await accepts(await sheet(ann, 20))).toBe(false);
    expect(await accepts(await into(ann, { quiz: 'entry' }, 2, 2))).toBe(false);
    expect(await accepts(await into(ann, { quiz: 'entry' }, 2))).toBe(true);
    expect(await accepts(await into(ann, { quiz: 'entry' }, 2))).toBe(false);
    expect(await accepts(await sheet(ann, 4))).toBe(true);
    expect(await accepts(await sheet(ann, 20))).toBe(false);
    expect(await accepts(await into(ben, { quiz: 'topic', topic: 'space' }, 5))).toBe(false);
    f.now = quizCloses(1);
    expect(await accepts(await into(ben, { quiz: 'entry' }, 2))).toBe(false);
  });

  it('a prize before nine, to a loser, twice, or too large, and a gift to anyone but the swarm', async () => {
    expect(await accepts(await into(ann, { quiz: 'entry' }, 2), await into(ben, { quiz: 'entry' }, 2), await sheet(ann, 15), await sheet(ben, 9))).toBe(true);
    const night = nights().get(1)!;
    const { share, gift } = L.prizesOf(night);
    const prize = (to: Member, amount = share) => outOf(ben, to.userId, amount, { quiz: 'prize', winner: to.userId });
    expect(await accepts(await prize(ann))).toBe(false);
    f.now = quizCloses(1);
    expect(await accepts(await prize(ben))).toBe(false);
    expect(await accepts(await prize(ann, share + gift))).toBe(false);
    expect(await accepts(await outOf(ben, ben.userId, share, { quiz: 'prize', winner: ann.userId }))).toBe(false);
    expect(await accepts(await outOf(ben, ben.userId, gift, L.giftMeta(1)))).toBe(false);
    expect(await accepts(await outOf(ben, POOL, gift, { quiz: 'gift' }))).toBe(false);
    // A fee would come out of the kitty too, and leave the winner nothing.
    expect(await accepts(await signed(ben, { from: L.kittyAddress(1), to: POOL, amount: gift, fee: share, meta: L.giftMeta(1) as never }))).toBe(false);
    // A gift that names a winner is still the gift: paid once, and the winner is still owed.
    expect(await accepts(await outOf(ben, POOL, gift, { ...L.giftMeta(1), winner: ann.userId }))).toBe(true);
    expect(await accepts(await outOf(ben, POOL, gift, { ...L.giftMeta(1), winner: ann.userId }))).toBe(false);
    expect(await accepts(await prize(ann))).toBe(true);
    expect(await accepts(await prize(ann))).toBe(false);
    expect(await accepts(await outOf(ben, POOL, gift, L.giftMeta(1)))).toBe(false);
  });

  it('a villager who is not in this quiz, or comes twice, on the chest\'s money', async () => {
    const from = (villager: string) => signed(ann, { from: VILLAGE_CHEST_ADDRESS, to: L.kittyAddress(1), amount: 2, meta: { quiz: 'entry', week: 1, villager } as never });
    const [inIt] = L.villagersIn(1), [out] = L.villagersIn(2);
    expect(await accepts(await from(out))).toBe(false);
    expect(await accepts(await from(inIt))).toBe(true);
    expect(await accepts(await from(inIt))).toBe(false);
  });
});
