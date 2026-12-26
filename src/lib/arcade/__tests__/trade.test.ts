import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SwarmTransaction } from '@/lib/blockchain/types';
import { NATIVE_ASSET_ID } from '@/lib/blockchain/network';

const m = vi.hoisted(() => ({
  me: null as { id: string } | null, content: null as unknown, ledger: [] as unknown[], signed: true,
  tip: vi.fn(), hydrate: vi.fn(async () => {}),
}));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => m.me }));
vi.mock('@/lib/sites/siteStore', () => ({ hydrateSites: async () => {}, getSite: async () => m.content && { content: m.content } }));
vi.mock('@/lib/blockchain/chain', () => ({ getSwarmChain: () => ({ whenReady: async () => {}, getChain: () => [{ transactions: m.ledger }], getPendingTransactions: () => [] }) }));
vi.mock('@/lib/blockchain/wallets/tipSignature', () => ({ verifyWalletTip: async () => m.signed }));
vi.mock('@/lib/blockchain/wallets/nativeAddress', () => ({ hydrateNativeWalletPeer: m.hydrate }));
vi.mock('@/lib/blockchain/wallets/walletTips', () => ({ sendWalletTip: m.tip }));
vi.mock('@/lib/world/playMode', () => ({ offlineSpendProblem: () => null }));

vi.stubGlobal('indexedDB', new IDBFactory());
vi.stubGlobal('IDBKeyRange', IDBKeyRange);

const { attachArcadeHost } = await import('../arcadeHost');
const { makeCodes, OFFER_MS, payForGame, hasCopyComing, leastPrice, readCode } = await import('../arcadeSales');
const { CopyLink } = await import('../copyLink');
const { getCopy, saveOwnGame, saveCopy, salesOf, codesOf, addOffer, offersTo, dropCopy, listBought } = await import('../arcadeStore');
const { listingPage } = await import('../gameListing');
const { hashBytes } = await import('@/lib/sites/siteRecord');
type ArcadeMesh = import('../arcadeWire').ArcadeMesh;
type CopiedGame = import('../copyLink').CopiedGame;
type Wanted = import('../copyLink').Wanted;

const AUTHOR = 'aaaaaaaaaaaaaaaa';
const ANN = 'bbbbbbbbbbbbbbbb';
const ADDRESS = `bees~${AUTHOR}`;
/** Long enough to travel in several parts. */
const HTML = `<p>SECRET LEVELS</p>${'<!-- honey -->'.repeat(6000)}`;

/** Two devices and the link between them, sharing one database: owners keep their rows apart. */
class Link {
  up = true;
  proven = new Map<string, string | undefined>([['peer-host', AUTHOR], ['peer-ann', ANN]]);
  wire: Array<{ from: string; text: string }> = [];
  private inbox = new Map<string, Set<(from: string, payload: unknown) => void>>();
  private changed = new Set<() => void>();
  mesh(me: string, other: string): ArcadeMesh {
    const mine = this.inbox.get(me) ?? new Set();
    this.inbox.set(me, mine);
    return {
      send: async (_channel, to, payload) => {
        if (!this.up) return false;
        this.wire.push({ from: me, text: JSON.stringify(payload) });
        setTimeout(() => this.inbox.get(to)?.forEach((fn) => fn(me, payload)));
        return true;
      },
      onMessage: (_channel, fn) => { mine.add(fn); return () => { mine.delete(fn); }; },
      getPeerIds: () => (this.up ? [other] : []),
      onPeersChange: (fn) => { this.changed.add(fn); return () => { this.changed.delete(fn); }; },
      provenUserId: (id) => this.proven.get(id),
    };
  }
  set(up: boolean) { this.up = up; this.changed.forEach((fn) => fn()); }
}

let link: Link;
let stops: Array<() => void>;
let game: CopiedGame;

/** Put the game on the author's device, for this price. */
const list = async (sale: { priceSwarm?: number; cash?: { price: string; url: string } }) => {
  const hash = await hashBytes(new TextEncoder().encode(HTML));
  const listing = { blurb: '', copy: { hash, size: HTML.length, host: 'peer-host' }, ...sale };
  m.content = listingPage('Bees', '', listing);
  await saveOwnGame({ address: ADDRESS, owner: AUTHOR, html: HTML, hash, priceSwarm: sale.priceSwarm ?? null });
  game = { ...listing, address: ADDRESS, authorId: AUTHOR, authorName: 'Bob', title: 'Bees', cover: '', updatedAt: 1 };
};
const ask = (wanted: Wanted) => {
  const copy = new CopyLink(game, wanted, ANN, link.mesh('peer-ann', 'peer-host'));
  stops.push(() => copy.stop());
  copy.start();
  return copy;
};
const until = (check: () => void) => vi.waitFor(check, { timeout: 4800, interval: 5 });
const payment = (amount: number, over: Partial<SwarmTransaction> = {}) => ({
  id: `tx-${amount}`, type: 'wallet_tip', from: ANN, to: AUTHOR, amount, timestamp: new Date().toISOString(),
  meta: { gameSale: ADDRESS, assetId: NATIVE_ASSET_ID }, ...over,
}) as unknown as SwarmTransaction;

beforeEach(async () => {
  m.me = { id: AUTHOR };
  m.ledger = [];
  m.signed = true;
  m.tip.mockReset().mockResolvedValue({ id: 'tx' });
  await dropCopy(ADDRESS, ANN);
  link = new Link();
  stops = [attachArcadeHost(link.mesh('peer-host', 'peer-ann'))];
});
afterEach(() => { for (const stop of stops) stop(); });

it('gives a free game to anybody', async () => {
  await list({});
  link.proven.set('peer-ann', undefined);
  const copy = ask({ want: 'copy' });
  await until(() => expect(copy.getState().step).toBe('here'));
  expect((await getCopy(ADDRESS, undefined))?.html).toBe(HTML);
  await dropCopy(ADDRESS, null);
});

it('sells for SWARM: offers, waits for the payment, then sends the game once it is on the ledger', async () => {
  await list({ priceSwarm: 5 });
  const copy = ask({ want: 'offer' });
  await until(() => expect(copy.getState()).toMatchObject({ step: 'offered', priceSwarm: 5 }));
  copy.fetch();
  await until(() => expect(copy.getState().step).toBe('settling'));
  expect(link.wire.some(({ text }) => text.includes('SECRET LEVELS'))).toBe(false);
  m.ledger = [payment(5)];
  await until(() => expect(copy.getState().step).toBe('here'));
  expect((await listBought(ANN)).map(({ address }) => address)).toEqual([ADDRESS]);
  expect(await salesOf(ADDRESS)).toMatchObject([{ to: ANN, how: 'swarm', ref: 'tx-5' }]);
}, 10_000);

it('never sends a game for sale to somebody who did not pay for it', async () => {
  await list({ priceSwarm: 6 });
  const address = `other~${AUTHOR}`;
  await saveOwnGame({ address, owner: AUTHOR, html: HTML, hash: game.copy.hash, priceSwarm: 6 });
  const bad = [
    payment(1, { meta: { gameSale: address, assetId: NATIVE_ASSET_ID } }), payment(6, { meta: { gameSale: address, assetId: 'token' } }),
    payment(6, { meta: { assetId: NATIVE_ASSET_ID } }), payment(6, { from: 'cccccccccccccccc', meta: { gameSale: address, assetId: NATIVE_ASSET_ID } }),
    payment(6, { to: 'cccccccccccccccc', meta: { gameSale: address, assetId: NATIVE_ASSET_ID } }),
  ];
  m.ledger = bad;
  const mesh = link.mesh('peer-ann', 'peer-host');
  const wants = async () => {
    link.wire = [];
    const text = JSON.stringify({ t: 'get', game: address, hash: game.copy.hash });
    await mesh.send('arcade', 'peer-host', { id: String(Math.random()), i: 0, of: 1, text });
    await until(() => expect(link.wire.some(({ from }) => from === 'peer-host')).toBe(true));
    return link.wire.filter(({ from }) => from === 'peer-host').map(({ text: t }) => t).join('');
  };
  expect(await wants()).toContain('unpaid');
  m.ledger = [payment(6, { meta: { gameSale: address, assetId: NATIVE_ASSET_ID } })];
  m.signed = false;
  expect(await wants()).toContain('unpaid');
  link.proven.set('peer-ann', undefined);
  expect(await wants()).toContain('unproven');
  expect(await salesOf(address)).toEqual([]);
});

it('gives one copy for a code, and the same account may fetch it again', async () => {
  await list({ cash: { price: '4.99', url: 'https://shop.example/' } });
  const [{ code }] = await makeCodes(ADDRESS, 1);
  const wrong = ask({ want: 'code', code: 'ABCD-EFGH-JKMN' });
  await until(() => expect(wrong.getState()).toEqual({ step: 'stopped', why: 'code' }));
  // They still have an older listing.
  game = { ...game, copy: { ...game.copy, hash: 'e'.repeat(64) } };
  const typed = readCode(` ${code.toLowerCase().replace(/-/g, '')} `)!;
  expect(typed).toBe(code);
  const copy = ask({ want: 'code', code: typed });
  await until(() => expect(copy.getState().step).toBe('here'));
  expect((await codesOf(ADDRESS)).find((c) => c.code === code)?.usedBy).toBe(ANN);
  link.proven.set('peer-ann', 'cccccccccccccccc');
  const thief = ask({ want: 'code', code });
  await until(() => expect(thief.getState()).toEqual({ step: 'stopped', why: 'code' }));
});

it('throws away what is not the game its author signed', async () => {
  await list({});
  game = { ...game, copy: { ...game.copy, host: 'peer-host' } };
  await saveCopy({ address: ADDRESS, owner: null, title: 'x', authorName: 'x', html: 'before', hash: 'x', at: 1 });
  const mesh = link.mesh('peer-host', 'peer-ann');
  stops.shift()!();
  mesh.onMessage('arcade', () => {
    void mesh.send('arcade', 'peer-ann', { id: 'h', i: 0, of: 1, text: JSON.stringify({ t: 'have', game: ADDRESS, hash: game.copy.hash }) });
    void mesh.send('arcade', 'peer-ann', { id: 'c', i: 0, of: 1, text: JSON.stringify({ t: 'copy', game: ADDRESS, html: '<p>evil</p>' }) });
  });
  const copy = ask({ want: 'copy' });
  await until(() => expect(copy.getState()).toEqual({ step: 'stopped', why: 'different' }));
  expect((await getCopy(ADDRESS, undefined))?.html).toBe('before');
});

it('still gives a buyer the game after it was changed and taken down, and sells it to nobody', async () => {
  await list({ priceSwarm: 7 });
  const address = `gone~${AUTHOR}`;
  game = { ...game, address, copy: { ...game.copy, hash: 'e'.repeat(64) } };
  await saveOwnGame({ address, owner: AUTHOR, html: HTML, hash: await hashBytes(new TextEncoder().encode(HTML)), priceSwarm: 7 });
  m.content = null;
  const early = ask({ want: 'offer' });
  await until(() => expect(early.getState()).toEqual({ step: 'stopped', why: 'gone' }));
  m.ledger = [payment(7, { meta: { gameSale: address, assetId: NATIVE_ASSET_ID } })];
  const copy = ask({ want: 'copy' });
  await until(() => expect(copy.getState().step).toBe('here'));
  expect((await getCopy(address, ANN))?.html).toBe(HTML);
});

it('does not say it has a version of a free game that it doesn’t', async () => {
  await list({});
  game = { ...game, copy: { ...game.copy, hash: 'e'.repeat(64) } };
  ask({ want: 'copy' });
  await new Promise((done) => setTimeout(done, 60));
  expect(link.wire.filter(({ from }) => from === 'peer-host')).toEqual([]);
});

it('plays whichever copy came last, bought or free', async () => {
  const copy = { address: `both~${AUTHOR}`, title: 'x', authorName: 'x', hash: 'x' };
  await saveCopy({ ...copy, owner: ANN, html: 'bought', at: 1 });
  await saveCopy({ ...copy, owner: null, html: 'free update', at: 2 });
  expect((await getCopy(copy.address, ANN))?.html).toBe('free update');
  await saveCopy({ ...copy, owner: ANN, html: 'bought again', at: 3 });
  expect((await getCopy(copy.address, ANN))?.html).toBe('bought again');
  expect((await getCopy(copy.address, undefined))?.html).toBe('free update');
});

it('charges once, and never the author', async () => {
  await list({ priceSwarm: 5 });
  await expect(payForGame(game, 5)).rejects.toThrow(/your own/);
  m.me = { id: ANN };
  await payForGame(game, 5);
  expect(m.tip).toHaveBeenCalledWith(expect.objectContaining({ recipient: AUTHOR, amount: 5, gameSale: ADDRESS, assetId: NATIVE_ASSET_ID }));
  m.ledger = [payment(5)];
  await payForGame(game, 5);
  expect(m.tip).toHaveBeenCalledTimes(1);
  m.ledger = [];
  m.tip.mockResolvedValue(null);
  await expect(payForGame(game, 5)).rejects.toThrow(/Nothing was charged/);
});

it('keeps to a price it offered after the price goes up, and to nobody else’s', async () => {
  await list({ priceSwarm: 5 });
  const address = `raised~${AUTHOR}`;
  game = { ...game, address };
  const own = { address, owner: AUTHOR, html: HTML, hash: game.copy.hash, priceSwarm: 5 };
  await saveOwnGame(own);
  const offered = ask({ want: 'offer' });
  await until(() => expect(offered.getState()).toMatchObject({ step: 'offered', priceSwarm: 5 }));
  const raised = { ...own, priceSwarm: 10 };
  await saveOwnGame(raised);
  // Somebody who was never offered 5 pays it, with a date from before the change.
  const meta = { gameSale: address, assetId: NATIVE_ASSET_ID };
  const late = 'cccccccccccccccc';
  m.ledger = [payment(5, { from: late, meta, timestamp: new Date(Date.now() - 60_000).toISOString() }), payment(5, { meta })];
  expect(await hasCopyComing(raised, late)).toBe(false);
  expect(await hasCopyComing(raised, ANN)).toBe(true);
});

it('forgets an offer after a while', async () => {
  const own = { address: `old~${AUTHOR}`, owner: AUTHOR, html: HTML, hash: 'x', priceSwarm: null };
  await addOffer(own.address, ANN, 5, Date.now() - OFFER_MS - 60_000, 0);
  expect(await leastPrice(own, ANN)).toBeNull();
  await addOffer(own.address, ANN, 7, Date.now(), Date.now() - OFFER_MS);
  expect(await leastPrice(own, ANN)).toBe(7);
  expect((await offersTo(own.address, ANN)).map(({ priceSwarm }) => priceSwarm)).toEqual([7]);
});
