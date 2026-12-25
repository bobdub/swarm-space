import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SwarmBlock, SwarmTransaction } from '@/lib/blockchain/types';
import type { Notification } from '@/types';

interface Who { id: string; publicKey: string; privateKey: string; username: string }
const m = vi.hoisted(() => ({ me: null as Who | null, chain: null as unknown, openMesh: true }));

vi.mock('@/lib/auth', () => ({ getCurrentUser: () => m.me, getCachedPrivateKey: async () => m.me?.privateKey ?? null }));
vi.mock('@/lib/blockchain/storage', async (load) => ({ ...await load<object>(), getChainState: async () => null, saveChainState: async () => {}, saveBlock: async () => {} }));
vi.mock('@/lib/blockchain/chainHealthBridge', () => ({ recordBlockAccepted: () => {}, bootstrapChainBridge: () => {} }));
vi.mock('@/lib/blockchain/chain', async (load) => ({ ...await load<object>(), getSwarmChain: () => m.chain }));
vi.mock('@/lib/p2p/swarmMesh.standalone', () => ({ getSwarmMeshStandalone: () => ({ broadcast: () => {}, getLibrary: () => [] }) }));
vi.mock('@/lib/storage/quotaGuard', async (load) => ({ ...await load<object>(), assertStorageWritable: async () => {} }));
vi.mock('@/lib/p2p/userCell', async (load) => ({ ...await load<object>(), cellAllowsMeshBroadcast: () => m.openMesh }));

const { SwarmChain } = await import('@/lib/blockchain/chain');
const { genIdentityKeyPair, computeUserId } = await import('@/lib/crypto');
const { signWalletTip } = await import('@/lib/blockchain/wallets/tipSignature');
const { saveProfileTokenHolding } = await import('@/lib/blockchain/profileTokenBalance');
const { saveProfileToken } = await import('@/lib/blockchain/storage');
const { listChainOffers } = await import('@/lib/blockchain/coinChainShare');
const { _resetPlayModeForTest } = await import('@/lib/world/playMode');
const { getAll, put } = await import('@/lib/store');
const holds = await import('@/lib/tokenHolds/holdStore');
const act = await import('@/lib/tokenHolds/holdActions');
const { ALERT_CHANNEL, MAX_BOUNTY_NOTICES_A_DAY, wireAlerts } = await import('../alerts');
const { announcementTag, readAnnouncement } = await import('../tags');
const { describeNews } = await import('../announcePost');

type Packet = [channel: string, payload: unknown];
const chain = () => m.chain as InstanceType<typeof SwarmChain>;
const TOKEN = { tokenId: 'nft-1700000000000-abc', ticker: 'TOK' };
const HOUR = 3_600_000;

async function person(username: string): Promise<Who> {
  const keys = await genIdentityKeyPair();
  return { ...keys, id: await computeUserId(keys.publicKey), username };
}
const as = (who: Who) => { m.me = who; };
const inbox = async (who: Who) => (await getAll<Notification>('notifications')).filter((n) => n.userId === who.id);

function block(...transactions: SwarmTransaction[]): void {
  const c = chain() as unknown as { chain: SwarmBlock[] };
  c.chain.push({ index: c.chain.length, hash: `h${c.chain.length}`, timestamp: new Date().toISOString(), transactions } as SwarmBlock);
}

async function deployEntry(kind: 'token' | 'chain', owner: Who, signer: Who | null, at = Date.now()): Promise<SwarmTransaction> {
  const tx: SwarmTransaction = {
    id: `tx-${Math.random()}`, type: kind === 'token' ? 'profile_token_deploy' : 'coin_deploy', from: owner.id, to: owner.id, tokenId: TOKEN.tokenId,
    amount: 0, timestamp: new Date(at).toISOString(), signature: '', publicKey: (signer ?? owner).publicKey, nonce: 1, fee: 0,
    meta: kind === 'token' ? { tokenName: 'Token', ticker: 'TOK' } : { chainName: 'Reef', ticker: 'REEF', projectGoal: 'Grow a coral reef' },
  };
  return signer ? signWalletTip(tx, signer.privateKey) : tx;
}

/** A mesh with one peer, whose packets the test hands over itself. */
function mesh() {
  const sent: Packet[] = [];
  const handlers = new Map<string, (peerId: string, payload: unknown) => void>();
  const peers = ['peer-1'];
  const wired = wireAlerts({
    send: async (channel, _peer, payload) => { sent.push([channel, JSON.parse(JSON.stringify(payload))]); return true; },
    onMessage: (channel, handler) => { handlers.set(channel, handler); return () => { handlers.delete(channel); }; },
    getConnectedPeerIds: () => peers,
  });
  const hear = async (channel: string, payload: unknown, from = 'peer-1') => { handlers.get(channel)?.(from, payload); await wired.settle(); };
  return { ...wired, sent, peers, hear };
}

let maker: Who, ann: Who, eve: Who;
beforeEach(async () => {
  holds._resetHoldsForTest();
  _resetPlayModeForTest({ online: true });
  m.openMesh = true;
  m.chain = new SwarmChain();
  await chain().whenReady();
  [maker, ann, eve] = await Promise.all([person('maker'), person('ann'), person('eve')]);
  await put('users', { id: maker.id, username: 'maker' });
  await saveProfileTokenHolding({ userId: maker.id, creatorUserId: maker.id, ...TOKEN, amount: 100, lastUpdated: new Date().toISOString() });
});

const hint = (over: object = {}) => ({ id: TOKEN.tokenId, ownerId: maker.id, ...over });
const bounty = (name = 'Logo') => act.createBounty(TOKEN, { name, task: 'Draw a logo', done: 'A link to a PNG', reward: 1, slots: 2 });

describe('launch alerts', () => {
  it('waits for a block with the owner’s signed entry, then rings once', async () => {
    as(ann);
    const { hear, settle } = mesh();
    await hear(ALERT_CHANNEL.token, hint({ ticker: 'FAKE', name: 'Lies' }));
    expect(await inbox(ann)).toHaveLength(0);
    block(await deployEntry('token', maker, maker));
    await settle();
    await hear(ALERT_CHANNEL.token, hint());
    expect(await inbox(ann)).toMatchObject([{
      type: 'system', triggeredBy: maker.id, content: '@maker launched creator token $TOK (Token)', link: `/u/${maker.id}?tab=market`, linkLabel: 'Visit Market',
    }]);
  });

  it.each([
    ['nobody signed', () => deployEntry('token', maker, null)],
    ['somebody else signed', () => deployEntry('token', maker, eve)],
    ['is two days old', () => deployEntry('token', maker, maker, Date.now() - 48 * HOUR)],
  ])('stays quiet for an entry that %s', async (_what, entry) => {
    as(ann);
    block(await entry());
    await mesh().hear(ALERT_CHANNEL.token, hint());
    expect(await inbox(ann)).toHaveLength(0);
  });

  it('stays quiet about people this member blocked, and about malformed packets', async () => {
    as(ann);
    block(await deployEntry('token', maker, maker));
    await put('connections', { id: `c-${ann.id}`, userId: ann.id, connectedUserId: maker.id, status: 'blocked' });
    const { hear } = mesh();
    await hear(ALERT_CHANNEL.token, hint());
    for (const bad of [null, 'x', hint({ id: '../x' }), hint({ ownerId: 'maker' }), hint({ id: 7 })]) await hear(ALERT_CHANNEL.token, bad);
    expect(await inbox(ann)).toHaveLength(0);
  });

  it('sends a sub-chain with its signed card, so it can be added', async () => {
    const coin = {
      coinId: TOKEN.tokenId, id: TOKEN.tokenId, deployerUserId: maker.id, chainName: 'Reef', ticker: 'REEF', projectGoal: 'Grow a coral reef',
      totalSupply: 0, maxSupply: 21_000_000, deployedAt: new Date().toISOString(), deploymentTxId: 't', status: 'active', bridgeAddress: 'swarm-bridge://x', lockedLiquidity: 0,
    };
    await put('deployedCoins', coin);
    as(maker);
    const { tell, sent } = mesh();
    await tell();
    const packet = sent.find(([channel]) => channel === ALERT_CHANNEL.chain)!;
    await (await import('@/lib/store')).remove('deployedCoins', coin.id); // the other device doesn't have it
    as(ann);
    const other = mesh();
    await other.hear(...packet);
    expect(listChainOffers(ann.id)).toHaveLength(0);
    block(await deployEntry('chain', maker, maker));
    await other.settle();
    expect(listChainOffers(ann.id).map((o) => o.coin.ticker)).toEqual(['REEF']);
    expect((await inbox(ann)).map((n) => n.content)).toEqual(['@maker launched the Reef chain ($REEF)']);
  });
});

describe('bounty alerts', () => {
  it('rings with what the signed record says, only while its tokens are locked', async () => {
    as(maker); const b = await bounty();
    const pending = chain().getPendingTransactions();
    m.chain = new SwarmChain(); await chain().whenReady(); // a device that hasn't seen the lock
    as(ann);
    const { hear, settle } = mesh();
    await hear(ALERT_CHANNEL.bounty, { id: b.id, ownerId: maker.id, name: 'Free money' });
    await hear(ALERT_CHANNEL.bounty, { id: b.id, ownerId: eve.id });
    expect(await inbox(ann)).toHaveLength(0);
    block(...pending);
    await settle();
    expect(await inbox(ann)).toMatchObject([{ type: 'bounty', title: '🎯 New Bounty: Logo', content: 'Earn 1 $TOK', triggeredBy: maker.id }]);
  });

  it('stops ringing for one member after a few a day', async () => {
    as(maker);
    const made = [];
    for (let i = 0; i <= MAX_BOUNTY_NOTICES_A_DAY; i++) made.push(await bounty(`B${i}`));
    as(ann);
    const { hear } = mesh();
    for (const b of made) await hear(ALERT_CHANNEL.bounty, { id: b.id, ownerId: maker.id });
    expect(await inbox(ann)).toHaveLength(MAX_BOUNTY_NOTICES_A_DAY);
  });
});

describe('sending', () => {
  it('tells each peer once, again after it comes back, and never from a private cell', async () => {
    as(maker); await bounty();
    await saveProfileToken({ ...TOKEN, userId: maker.id, name: 'Token', supply: 4000, maxSupply: 10_000, deployedAt: new Date().toISOString(), contractAddress: '' });
    const { tell, sent, peers } = mesh();
    m.openMesh = false; await tell();
    expect(sent).toHaveLength(0);
    m.openMesh = true; await tell(); await tell();
    expect(sent.map(([channel]) => channel).sort()).toEqual([ALERT_CHANNEL.token, ALERT_CHANNEL.bounty].sort());
    peers.pop(); await tell();
    peers.push('peer-1'); await tell();
    expect(sent).toHaveLength(4);
  });
});

describe('posts', () => {
  it('reads back its own tags and nothing else', () => {
    for (const kind of ['token', 'chain', 'bounty'] as const) {
      expect(readAnnouncement({ tags: ['art', announcementTag({ kind, id: 'nft-1-a' })] })).toEqual({ kind, id: 'nft-1-a' });
    }
    for (const tags of [undefined, [], ['bounty:v1:'], ['bounty:v1:a/b'], ['event:v1:{}'], [7 as unknown as string]]) expect(readAnnouncement({ tags })).toBeNull();
  });

  it('stays short enough not to turn into a blog', () => {
    const long = 'x'.repeat(5000);
    const { content } = describeNews({ kind: 'bounty', bounty: { id: 'a', name: 'n'.repeat(80), task: long, reward: 2.5, slots: 1, ticker: 'TOK' } });
    expect(content.length).toBeLessThan(1000);
    expect(content).toMatch(/^🎯 New Bounty: n+\n\nx+…\n\nEarn 2.5 \$TOK · 1 place$/);
  });
});
