import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SwarmBlock, SwarmTransaction } from '@/lib/blockchain/types';

interface Who { id: string; publicKey: string; privateKey: string; username: string }
const m = vi.hoisted(() => ({ me: null as Who | null, chain: null as unknown, sent: [] as unknown[] }));

vi.mock('@/lib/auth', () => ({ getCurrentUser: () => m.me, getCachedPrivateKey: async () => m.me?.privateKey ?? null }));
vi.mock('@/lib/blockchain/storage', () => ({ getChainState: async () => null, saveChainState: async () => {}, saveBlock: async () => {} }));
vi.mock('@/lib/blockchain/chainHealthBridge', () => ({ recordBlockAccepted: () => {}, bootstrapChainBridge: () => {} }));
vi.mock('@/lib/blockchain/chain', async (load) => ({ ...await load<object>(), getSwarmChain: () => m.chain }));
vi.mock('@/lib/p2p/swarmMesh.standalone', () => ({ getSwarmMeshStandalone: () => ({ broadcast: (_c: string, tx: unknown) => { m.sent.push(tx); }, getLibrary: () => [] }) }));
vi.mock('@/lib/storage/quotaGuard', async (load) => ({ ...await load<object>(), assertStorageWritable: async () => {} }));

const { SwarmChain } = await import('@/lib/blockchain/chain');
const { genIdentityKeyPair, computeUserId } = await import('@/lib/crypto');
const { getProfileTokenHolding, saveProfileTokenHolding } = await import('@/lib/blockchain/profileTokenBalance');
const { reconcileCreatorTokenTips, getWalletTipAssets } = await import('@/lib/blockchain/wallets/walletTips');
const { _resetPlayModeForTest } = await import('@/lib/world/playMode');
const { getAll } = await import('@/lib/store');
const holds = await import('../holdStore');
const act = await import('../holdActions');
const led = await import('../holdLedger');
const { signRecord, verifyRecord } = await import('../records');
const { HOLD_CHANNEL, HOLD_REQUEST, ringFor, wireHolds } = await import('../holdSync');

type Chain = InstanceType<typeof SwarmChain>;
const chain = () => m.chain as Chain;
const TOKEN = { tokenId: 'nft-1700000000000-abc', ticker: 'TOK' };

async function person(username: string): Promise<Who> {
  const keys = await genIdentityKeyPair();
  return { ...keys, id: await computeUserId(keys.publicKey), username };
}
const as = (who: Who) => { m.me = who; };
const holding = async (who: Who) => (await getProfileTokenHolding(who.id, TOKEN.tokenId))?.amount ?? 0;
/** Put what is pending into a block, without the work. */
function mine(only: (tx: SwarmTransaction) => boolean = () => true): void {
  const c = chain() as unknown as { chain: SwarmBlock[]; pendingTransactions: SwarmTransaction[] };
  const taken = c.pendingTransactions.filter(only);
  c.chain.push({ index: c.chain.length, hash: `h${c.chain.length}`, timestamp: new Date().toISOString(), transactions: taken } as SwarmBlock);
  c.pendingTransactions = c.pendingTransactions.filter((tx) => !taken.includes(tx));
}

let maker: Who, ann: Who, ben: Who;
beforeEach(async () => {
  vi.useRealTimers();
  holds._resetHoldsForTest();
  _resetPlayModeForTest({ online: true });
  m.sent = [];
  m.chain = new SwarmChain();
  await chain().whenReady();
  [maker, ann, ben] = await Promise.all([person('maker'), person('ann'), person('ben')]);
  await saveProfileTokenHolding({ userId: maker.id, creatorUserId: maker.id, ...TOKEN, amount: 100, lastUpdated: new Date().toISOString() });
  as(maker);
});

const bounty = (over: object = {}) => act.createBounty(TOKEN, { name: 'Logo', task: 'Draw a logo', done: 'A link to a PNG', reward: 10, slots: 2, ...over });
const view = <C extends Parameters<typeof led.campaignView>[1]>(c: C) => led.campaignView(chain(), c);

describe('bounties', () => {
  it('locks the whole pool, pays accepted people from it and closes when full', async () => {
    const b = await bounty();
    expect(await holding(maker)).toBe(80);
    expect(view(b)).toMatchObject({ funded: true, left: 20 });
    // Locked tokens are out of the wallet: they can't be spent again.
    expect((await getWalletTipAssets(maker.id)).find((a) => a.id === `creator:${TOKEN.tokenId}`)?.balance).toBe(80);
    await expect(bounty({ reward: 50 })).rejects.toThrow('Insufficient');
    expect(holds.listCampaigns()).toHaveLength(1);

    as(ann); const first = await act.submitBounty(b, 'https://a.example/logo.png');
    await expect(act.submitBounty(b, 'again')).rejects.toThrow('already waiting');
    as(ben); const second = await act.submitBounty(b, 'mine');
    await expect(act.acceptSubmission(b, second)).rejects.toThrow('Only its creator');

    as(maker);
    await act.acceptSubmission(b, first);
    await expect(act.acceptSubmission(b, first)).rejects.toThrow('already answered');
    expect(view(b)).toMatchObject({ left: 10 });
    await act.acceptSubmission(b, second);
    expect(led.activeBounties(chain(), maker.id)).toHaveLength(0);
    for (const who of [ann, ben]) {
      await reconcileCreatorTokenTips(who.id, chain().getPendingTransactions());
      expect(await holding(who)).toBe(10);
    }
    expect(await holding(maker)).toBe(80);
  });

  it('lets a declined person try again, and gives back what is left only after a cancel', async () => {
    const b = await bounty();
    as(ann); const entry = await act.submitBounty(b, 'first try');
    as(maker); await act.declineSubmission(b, entry);
    expect(led.pendingEntries(view(b))).toHaveLength(0);
    as(ann); await act.submitBounty(b, 'second try');
    as(maker);
    expect(led.pendingEntries(view(b)).map((e) => e.note)).toEqual(['second try']);
    await expect(act.reclaim(b)).rejects.toThrow('nothing to reclaim');
    await act.cancelBounty(b);
    as(ben); await expect(act.submitBounty(b, 'late')).rejects.toThrow('no longer open');
    as(maker);
    expect(await holding(maker)).toBe(80);
    expect(await act.reclaim(b)).toBe(20);
    expect(await holding(maker)).toBe(100);
    await expect(act.reclaim(b)).rejects.toThrow('nothing to reclaim');
  });

  it('allows ten active at a time and needs a peer', async () => {
    for (let i = 0; i < 10; i++) await bounty({ name: `B${i}`, reward: 1, slots: 1 });
    await expect(bounty({ reward: 1, slots: 1 })).rejects.toThrow('10 active');
    expect(led.activeBounties(chain())).toHaveLength(10);
    const [b] = led.activeBounties(chain(), maker.id);
    _resetPlayModeForTest({ online: false });
    as(ann); await expect(act.submitBounty(b.campaign, 'x')).rejects.toThrow('Connect to a peer');
  });

  it('rings the bell for the creator and for a declined person', async () => {
    const b = await bounty();
    as(ann); const entry = await act.submitBounty(b, 'look');
    await ringFor(entry);
    as(maker); await ringFor(entry); await ringFor(entry);
    await act.declineSubmission(b, entry);
    const decline = holds.recordsAbout(b.id).find((r) => r.type === 'decline')!;
    as(ann); await ringFor(decline);
    const bells = (await getAll<{ userId: string; title: string }>('notifications')).filter((n) => [maker.id, ann.id].includes(n.userId));
    expect(bells.map((n) => [n.userId, n.title]).sort()).toEqual([[maker.id, 'Bounty submission'], [ann.id, 'Submission declined']].sort());
  });
});

describe('airdrops', () => {
  it('pays each account once, in order, until the places are taken', async () => {
    const a = await act.createAirdrop(TOKEN, { slots: 1, reward: 5, gameDays: 7 });
    // Seven game-days are about one real day.
    expect((a.endsAt - a.createdAt) / 3_600_000).toBeCloseTo(24, 0);
    await expect(act.claimAirdrop(a)).rejects.toThrow('your own');
    as(ann); await act.claimAirdrop(a);
    await expect(act.claimAirdrop(a)).rejects.toThrow('already claimed');
    as(ben); await expect(act.claimAirdrop(a)).rejects.toThrow('taken');
    await act.settleAirdrops();
    expect(view(a).paid.size).toBe(0); // only the creator's device can pay
    as(maker);
    await act.settleAirdrops(); await act.settleAirdrops();
    expect([...view(a).paid]).toEqual([ann.id]);
    expect(view(a).left).toBe(0);
  });

  it('pays claims made in time, then returns the rest once it has ended', async () => {
    const a = await act.createAirdrop(TOKEN, { slots: 3, reward: 5, gameDays: 1 });
    as(ann); await act.claimAirdrop(a);
    as(maker); await expect(act.reclaim(a)).rejects.toThrow('nothing to reclaim');
    vi.useFakeTimers({ toFake: ['Date'], now: a.endsAt + 1000 });
    as(ben); await expect(act.claimAirdrop(a)).rejects.toThrow('ended');
    const late = await signRecord({ type: 'entry', ownerId: ben.id, createdAt: a.endsAt + 500, campaignId: a.id, note: '' }, ben);
    expect(await holds.acceptRecords(late)).toHaveLength(0);
    as(maker);
    expect(await act.reclaim(a)).toBe(10);
    expect([...view(a).paid]).toEqual([ann.id]);
    expect(await holding(maker)).toBe(95);
  });
});

describe('drops', () => {
  const spot = { world: 'earth' as const, dir: [0, 1, 0] as [number, number, number], lift: 0 };
  const asset = async (who: Who, id = `creator:${TOKEN.tokenId}`) => (await act.droppableAssets(who.id)).find((a) => a.id === id)!;

  it('leaves the wallet when dropped and goes to one finder', async () => {
    const d = await act.dropTokens(await asset(maker), 25, spot);
    expect(await holding(maker)).toBe(75);
    as(ann); await act.claimDrop(d);
    expect(act.openDrops()).toHaveLength(0);
    as(ben); await expect(act.claimDrop(d)).rejects.toThrow('Someone else');
    // The finder's holdings wait for a block, in case somebody was faster.
    expect(await holding(ann)).toBe(0);
    mine();
    await reconcileCreatorTokenTips(ann.id, chain().getChain().flatMap((b) => b.transactions));
    expect(await holding(ann)).toBe(25);
  });

  it('moves SWARM too, and a claim that lost to a block is let go', async () => {
    chain().addTransaction({ id: 'fund', type: 'token_transfer', from: 'faucet', to: maker.id, amount: 9, fee: 0, nonce: 0,
      publicKey: '', signature: '', timestamp: new Date().toISOString() });
    const d = await act.dropTokens(await asset(maker, 'chain:SWARM'), 4, spot);
    expect(chain().getBalance(maker.id)).toBe(5);
    mine();
    // Ben and Ann pick it up at the same moment on devices that can't see each other.
    const here = m.chain as Chain;
    const there = new SwarmChain();
    await there.whenReady();
    (there as unknown as { chain: SwarmBlock[] }).chain = [...here.getChain()];
    m.chain = there; as(ben); await act.claimDrop(d);
    const bens = there.getPendingTransactions()[0];
    m.chain = here; as(ann); await act.claimDrop(d);
    expect(await here.acceptWalletTip(bens)).toBe(false);
    expect(here.getBalance(ann.id)).toBe(4);
    // A block with Ben's claim arrives.
    (here as unknown as { chain: SwarmBlock[] }).chain.push({ index: 9, hash: 'x', timestamp: '', transactions: [bens] } as unknown as SwarmBlock);
    expect(act.dropLostClaims().map((x) => x.id)).toEqual([d.id]);
    expect(here.getBalance(ann.id)).toBe(0);
    expect(here.getBalance(ben.id)).toBe(4);
  });

  it('can be taken back, never leaves Credits lying, and blocks an account merge meanwhile', async () => {
    expect((await act.droppableAssets(maker.id)).some((a) => a.kind === 'credits')).toBe(false);
    const d = await act.dropTokens(await asset(maker), 1, spot);
    expect(await act.lockedHolds(maker.id)).toEqual({ campaigns: 0, drops: 1, vaults: 0, pageVaults: [], claims: 0 });
    await act.claimDrop(d);
    // Taken back, but not in the wallet before a block holds it: a merge now would leave it behind.
    expect(await act.lockedHolds(maker.id)).toEqual({ campaigns: 0, drops: 0, vaults: 0, pageVaults: [], claims: 1 });
    expect(await holding(maker)).toBe(99);
    mine();
    expect(await act.lockedHolds(maker.id)).toEqual({ campaigns: 0, drops: 0, vaults: 0, pageVaults: [], claims: 0 });
  });
});

describe('records from peers', () => {
  it('refuses changed, forged and unlocked ones', async () => {
    const b = await bounty();
    expect(await verifyRecord(b)).not.toBeNull();
    expect(await verifyRecord({ ...b, reward: 99 })).toBeNull();
    expect(await verifyRecord({ ...b, ownerId: ann.id })).toBeNull();
    // Someone else can't answer for the creator.
    as(ann); const entry = await act.submitBounty(b, 'x');
    const forged = await signRecord({ type: 'decline', ownerId: ben.id, createdAt: Date.now(), campaignId: b.id, entryId: entry.id }, ben);
    expect(await holds.acceptRecords(forged)).toHaveLength(0);
    // A bounty whose tokens were never locked is not shown.
    const { id: _i, signature: _s, signerPublicKey: _k, ...body } = b;
    const empty = await signRecord({ ...body, ownerId: ben.id }, ben);
    expect(await holds.acceptRecords(empty)).toHaveLength(1);
    expect(led.activeBounties(chain(), ben.id)).toHaveLength(0);
  });

  it('hands a peer who connects only what it lacks, and never what is unlocked', async () => {
    const handlers = new Map<string, (peerId: string, payload: unknown) => void>();
    const sent: unknown[] = [];
    const { stop } = wireHolds({
      send: async (channel, _peer, payload) => { if (channel === HOLD_CHANNEL) sent.push(...payload as unknown[]); return true; },
      broadcast: () => {},
      onMessage: (channel, handler) => { handlers.set(channel, handler); return () => { handlers.delete(channel); }; },
      getConnectedPeerIds: () => ['peer'],
    });
    const b = await bounty();
    as(ann); const entry = await act.submitBounty(b, 'x');
    const { id: _i, signature: _s, signerPublicKey: _k, ...body } = b;
    await holds.acceptRecords(await signRecord({ ...body, ownerId: ben.id }, ben));

    handlers.get(HOLD_REQUEST)!('peer', { have: [] });
    await vi.waitFor(() => expect(sent.map((r) => (r as { id: string }).id)).toEqual([b.id, entry.id]));
    // The bounty comes before the entry, so a peer can check both.
    const copy = [...sent];
    sent.length = 0;
    handlers.get(HOLD_REQUEST)!('peer', { have: [b.id] });
    await vi.waitFor(() => expect(sent).toEqual([entry]));

    holds._resetHoldsForTest();
    as(ben);
    handlers.get(HOLD_CHANNEL)!('peer', copy);
    await vi.waitFor(() => expect(holds.entriesOf(b.id)).toHaveLength(1));
    stop();
    expect(handlers.size).toBe(0);
  });
});
