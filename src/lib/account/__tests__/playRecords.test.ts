import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { networkScoped } from '@/lib/blockchain/network';

/** What is played and gathered, on two devices of one member. Each has its own databases, localStorage and copy of the app. */
const BOB = 'b'.repeat(16);
const ANN = 'a'.repeat(16);
const AUTHOR = 'c'.repeat(16);
vi.stubGlobal('IDBKeyRange', IDBKeyRange);
// Both devices run in this one process, where a channel would join them as tabs.
vi.stubGlobal('BroadcastChannel', undefined);

async function app() {
  vi.resetModules();
  return {
    records: await import('../accountRecords'),
    arcade: await import('@/lib/arcade/arcadeStore'),
    honey: await import('@/lib/world/honeyStore'),
    wild: await import('@/lib/brain/nature/wildTaken'),
    evolved: await import('@/lib/world/evolvedTakes'),
    land: await import('@/lib/world/boundaryMarker'),
    claims: await import('@/lib/world/landClaimsStore'),
    builds: await import('@/lib/world/pendingBuildsStore'),
    vault: await import('@/lib/roleplay/vaultNotes'),
  };
}
type App = Awaited<ReturnType<typeof app>>;
interface Device { idb: IDBFactory; local: Record<string, string>; app: App }
let a: Device;
let b: Device;

async function on<T>(d: Device, work: (app: App) => T | Promise<T>): Promise<T> {
  vi.stubGlobal('indexedDB', d.idb);
  localStorage.clear();
  for (const [k, v] of Object.entries(d.local)) localStorage.setItem(k, v);
  try { return await work(d.app); } finally {
    d.local = Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)!]));
  }
}
const session = (id: string) => ({ [networkScoped('me')]: JSON.stringify({ id }) });
const browser = async (): Promise<Device> => ({ idb: new IDBFactory(), local: session(BOB), app: await app() });
const signIn = (d: Device, id: string) => on(d, () => { localStorage.setItem(networkScoped('me'), session(id)[networkScoped('me')]); window.dispatchEvent(new Event('user-login')); });
const carry = async (from: Device, to: Device, who = BOB) => {
  const sent = JSON.parse(JSON.stringify(await on(from, (x) => x.records.accountRecords(who))));
  return on(to, (x) => x.records.acceptAccountRecords(who, sent));
};
/** Both ways, until neither has anything new. */
const settle = async (who = BOB) => {
  for (let i = 0; i < 6; i++) if (![await carry(a, b, who), await carry(b, a, who)].includes(true)) return;
  throw new Error('never settled');
};
const both = <T>(ask: (app: App) => T | Promise<T>) => Promise.all([a, b].map((d) => () => on(d, ask)).reduce<Promise<T>[]>((all, run) => [...all, (all.at(-1) ?? Promise.resolve()).then(run) as Promise<T>], []));

beforeEach(async () => { a = await browser(); b = await browser(); });

describe('coins for the machines', () => {
  const coins = () => both(async (x) => (await x.arcade.getPlayer(BOB)).coins);

  it('are one purse: bought and played on both, counted once each', async () => {
    await on(a, (x) => x.arcade.changeCoins(BOB, 10));
    await on(b, (x) => x.arcade.changeCoins(BOB, 5));
    await settle();
    expect(await coins()).toEqual([15, 15]);
    await on(a, (x) => x.arcade.changeCoins(BOB, -1));
    await on(b, async (x) => { await x.arcade.changeCoins(BOB, -1); await x.arcade.changeCoins(BOB, -1); });
    const old = await on(a, (x) => x.records.accountRecords(BOB));
    await settle();
    await on(b, (x) => x.records.acceptAccountRecords(BOB, old));
    expect(await coins()).toEqual([12, 12]);
  });

  it('played twice while apart: none left, and the next ones bought can all be played', async () => {
    await on(a, (x) => x.arcade.changeCoins(BOB, 2));
    await settle();
    for (const d of [a, b]) for (let i = 0; i < 2; i++) expect(await on(d, (x) => x.arcade.changeCoins(BOB, -1))).toBe(true);
    await settle();
    expect(await coins()).toEqual([0, 0]);
    expect(await on(a, (x) => x.arcade.changeCoins(BOB, -1))).toBe(false);
    // Both buy before they meet again.
    await on(a, (x) => x.arcade.changeCoins(BOB, 5));
    expect(await on(a, async (x) => (await x.arcade.getPlayer(BOB)).coins)).toBe(5);
    await on(b, (x) => x.arcade.changeCoins(BOB, 1));
    await settle();
    expect(await coins()).toEqual([6, 6]);
  });

  it('come back to a wiped browser, whose own first coins count too', async () => {
    await on(a, (x) => x.arcade.changeCoins(BOB, 4));
    await on(b, (x) => x.arcade.changeCoins(BOB, 3));
    await settle();
    // Only its databases: the name of the browser stays.
    b = { ...b, idb: new IDBFactory(), app: await app() };
    await on(b, (x) => x.arcade.changeCoins(BOB, 1));
    await settle();
    expect(await coins()).toEqual([8, 8]);
  });

  it('take over the coins of a release without rows, and keep the best score of either', async () => {
    await on(a, async (x) => {
      await x.arcade.getPlayer(BOB);
      const db = await new Promise<IDBDatabase>((done) => { const open = indexedDB.open(networkScoped('swarm-arcade'), 2); open.onsuccess = () => done(open.result); });
      await new Promise<void>((done) => { const tx = db.transaction('players', 'readwrite'); tx.objectStore('players').put({ owner: BOB, coins: 7, best: { x: 90, y: 5 } }); tx.oncomplete = () => done(); });
      db.close();
    });
    await on(b, (x) => x.arcade.saveBest(BOB, 'x', 50));
    await on(b, (x) => x.arcade.saveBest(BOB, 'y', 60));
    await settle();
    expect(await both((x) => x.arcade.getPlayer(BOB))).toEqual(Array(2).fill({ owner: BOB, coins: 7, best: { x: 90, y: 60 } }));
  });

  it('are each account’s own in one browser', async () => {
    await on(a, async (x) => { await x.arcade.changeCoins(ANN, 9); await x.arcade.changeCoins(BOB, 1); });
    await settle();
    expect(await on(b, async (x) => [(await x.arcade.getPlayer(ANN)).coins, (await x.arcade.getPlayer(BOB)).coins])).toEqual([0, 1]);
  });
});

describe('bought games', () => {
  const game = { address: `bees~${AUTHOR}`, authorId: AUTHOR, authorName: 'Cy', title: 'Bees', cover: 'data:image/png;base64,AAAA', blurb: '', updatedAt: 1, copy: { hash: 'd'.repeat(64), size: 1, host: 'peer-x' } };
  const owned = () => both(async (x) => (await x.arcade.listReceipts(BOB)).map((r) => [r.game.title, !!r.sure]));

  it('are owned on both once the sale is sure, and not before', async () => {
    await on(a, (x) => x.arcade.saveReceipt(BOB, game));
    await settle();
    expect(await owned()).toEqual([[['Bees', false]], []]);
    await on(a, (x) => x.arcade.saveReceipt(BOB, game, true));
    await settle();
    expect(await owned()).toEqual([[['Bees', true]], [['Bees', true]]]);
    // A bad code typed later takes nothing away, and the picture is not lost where it was.
    await on(b, (x) => x.arcade.dropReceipt(game.address, BOB));
    await settle();
    expect(await owned()).toEqual([[['Bees', true]], [['Bees', true]]]);
    expect(await both(async (x) => (await x.arcade.listReceipts(BOB))[0].game.cover)).toEqual([game.cover, '']);
  });

  it('count when only the copy was kept, and come back to a wiped browser', async () => {
    await on(a, async (x) => {
      await x.arcade.saveReceipt(BOB, game);
      await x.arcade.saveCopy({ address: game.address, owner: BOB, title: 'Bees', authorName: 'Cy', html: 'x', hash: game.copy.hash, at: 1 });
      await x.arcade.saveReceipt(ANN, { ...game, title: 'Ann’s' }, true);
    });
    await settle();
    b = await browser();
    await settle();
    expect(await owned()).toEqual([[['Bees', true]], [['Bees', true]]]);
    expect(await on(b, (x) => x.arcade.listReceipts(ANN))).toEqual([]);
    expect(await on(b, (x) => x.arcade.listBought(BOB))).toEqual([]);
  });
});

describe('what was already taken from the world', () => {
  it('honey taken on one device is gone on the other, and each hive once', async () => {
    expect(await on(a, (x) => x.honey.collectHoney('h1'))).toBe(3);
    expect(await on(b, (x) => x.honey.collectHoney('h2'))).toBe(3);
    await settle();
    expect(await both((x) => [x.honey.collectHoney('h1'), x.honey.collectHoney('h2'), x.honey.canCollectHoney('h3')])).toEqual(Array(2).fill([0, 0, true]));
    // Tomorrow it is there again.
    expect(await on(b, (x) => x.honey.canCollectHoney('h1', Date.now() + 86_400_000))).toBe(true);
  });

  it('takes the browser’s old record over once, for whoever is signed in', async () => {
    const today = new Date().toISOString().slice(0, 10);
    await on(a, () => localStorage.setItem('swarm.honey.lastDay.h1', today));
    await settle();
    expect(await both((x) => x.honey.canCollectHoney('h1'))).toEqual([false, false]);
    expect(a.local['swarm.honey.lastDay.h1']).toBeUndefined();
    await signIn(a, ANN);
    expect(await on(a, (x) => x.honey.collectHoney('h1'))).toBe(3);
    await on(a, (x) => x.honey.collectHoney('h9'));
    await signIn(a, BOB);
    await settle();
    expect(await both((x) => x.honey.canCollectHoney('h9'))).toEqual([true, true]);
  });

  it('wild plants and stones, until they have grown back', async () => {
    const now = Date.now();
    await on(a, (x) => { localStorage.setItem('brain.wildTaken.v1', JSON.stringify({ 'grass:old': now - 1000, 'stone:gone': now - 3_600_000 })); x.wild.wildTaken.add({ 'grass:1': now }); });
    await on(b, (x) => x.wild.wildTaken.add({ 'grass:1': now - 5000, 'stone:2': now }));
    await settle();
    const all = { 'grass:1': now, 'grass:old': now - 1000, 'stone:2': now };
    expect(await both((x) => ({ ...x.wild.wildTaken.now() }))).toEqual([all, all]);
    // A wiped browser is told, and tells nobody that all has grown back.
    b = await browser();
    await settle();
    expect(await both((x) => Object.keys(x.wild.wildTaken.now()).length)).toEqual([3, 3]);
  });

  it('evolved life, for the epoch it was taken in', async () => {
    const epoch = await on(a, (x) => x.evolved.liveEpoch());
    await on(a, (x) => { localStorage.setItem('brain-evolved-takes-v1', JSON.stringify({ epoch, gone: ['s:1'], rest: ['s:7'] })); x.evolved.evolvedTakes.add({ [epoch]: { gone: ['s:2'], rest: [] } }); });
    // On one device the Brain was left long ago.
    await on(b, (x) => { x.evolved.showEpoch(epoch - 50); x.evolved.evolvedTakes.add({ [epoch]: { gone: ['s:3'], rest: ['s:8'] }, [epoch - 9]: { gone: ['s:0'], rest: [] } }); });
    await settle();
    expect(await both((x) => x.evolved.evolvedTakes.now())).toEqual(Array(2).fill({ [epoch]: { gone: ['s:1', 's:2', 's:3'], rest: ['s:7', 's:8'] } }));
  });
});

describe('land deeds', () => {
  const keyPair = async () => {
    const { arrayBufferToBase64, computeUserId } = await import('@/lib/crypto');
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const publicKey = arrayBufferToBase64(await crypto.subtle.exportKey('spki', pair.publicKey));
    return { id: await computeUserId(publicKey), publicKey, key: arrayBufferToBase64(await crypto.subtle.exportKey('pkcs8', pair.privateKey)) };
  };
  type Who = Awaited<ReturnType<typeof keyPair>>;
  const depsFor = (who: Who) => ({
    getUser: () => ({ id: who.id, publicKey: who.publicKey }), getPrivateKey: async () => who.key, getBalance: async () => 100, burn: async () => {},
    now: () => 1_700_000_000_000, isWater: () => false, priceOf: () => 1,
  });
  /** Someone else's earlier claim, heard by a device. */
  const rival = async (who: Who, x: App, cx: number, cz: number) => x.claims.recordLocalLandClaims([
    await x.claims.signLandClaim({ type: x.claims.LAND_CLAIM_TYPE, cx, cz, ownerId: who.id, claimedAt: 500, priceSwarm: 1 }, who.key, who.publicKey)]);
  const held = (who: Who) => both((x) => x.claims.listLandClaims().filter((c) => c.ownerId === who.id).map((c) => [c.cx, c.cz]));

  it('let another device finish a paid claim, at its own place and time', async () => {
    const me = await keyPair();
    await on(a, (x) => x.land.claimBlockWithMarker({ cx: 50, cz: 50, ownerId: me.id }, depsFor(me)));
    await settle(me.id);
    await on(b, (x) => x.land.reconcileDeeds(me.id, depsFor(me)));
    expect(await held(me)).toEqual([[[50, 50]], [[50, 50]]]);
    const claims = await both((x) => x.claims.listLandClaims().map((c) => c.claimedAt));
    expect(claims[0]).toEqual(claims[1]);
  });

  it('move a lost block once: the other device waits, and then follows', async () => {
    const [me, eve] = [await keyPair(), await keyPair()];
    await on(a, (x) => x.land.claimBlockWithMarker({ cx: 50, cz: 50, ownerId: me.id }, depsFor(me)));
    await settle(me.id);
    // The second one has also heard that the nearest free block is taken, so it would choose another.
    await on(b, async (x) => { await rival(eve, x, 50, 50); await rival(eve, x, 49, 49); });
    expect(await on(b, (x) => x.land.reconcileDeeds(me.id, depsFor(me)))).toEqual({ moved: 0, restored: 0, waiting: 1 });
    await on(a, (x) => rival(eve, x, 50, 50));
    expect(await on(a, (x) => x.land.reconcileDeeds(me.id, depsFor(me)))).toMatchObject({ moved: 1 });
    await settle(me.id);
    const deeds = await both((x) => x.land.loadDeeds(me.id));
    expect(deeds[0]).toEqual(deeds[1]);
    expect(deeds[0]).toMatchObject([{ cx: 49, cz: 49, moves: 1 }]);
  });

  it('are finished by the other device when the first stays away', async () => {
    const [me, eve] = [await keyPair(), await keyPair()];
    await on(a, (x) => x.land.claimBlockWithMarker({ cx: 50, cz: 50, ownerId: me.id }, depsFor(me)));
    await settle(me.id);
    await on(b, (x) => rival(eve, x, 50, 50));
    await on(b, (x) => x.land.reconcileDeeds(me.id, depsFor(me)));
    const later = performance.now() + 61_000;
    const clock = vi.spyOn(performance, 'now').mockReturnValue(later);
    expect(await on(b, (x) => x.land.reconcileDeeds(me.id, depsFor(me)))).toMatchObject({ moved: 1, waiting: 0 });
    clock.mockRestore();
    await settle(me.id);
    // The first one comes back, and hears of the claim before anything else: nothing is left to do.
    await on(a, (x) => rival(eve, x, 50, 50));
    await on(a, (x) => x.land.reconcileDeeds(me.id, depsFor(me)));
    expect((await held(me))[0]).toEqual((await held(me))[1]);
  });

  it('that were given up stay so, and moved on both the earlier claim stands', async () => {
    const deed = { id: 'd1', cx: 1, cz: 1, claimedAt: 5, priceSwarm: 1 };
    await on(a, (x) => { x.land.takeDeed(BOB, 'd1', deed); x.land.takeDeed(BOB, 'd2', { ...deed, id: 'd2' }); x.land.takeDeed(ANN, 'd3', { ...deed, id: 'd3' }); });
    await settle();
    await on(a, (x) => { x.land.takeDeed(BOB, 'd2', null); x.land.takeDeed(BOB, 'd1', { ...deed, cx: 2, claimedAt: 90, moves: 1 }); });
    await on(b, (x) => x.land.takeDeed(BOB, 'd1', { ...deed, cx: 3, claimedAt: 80, moves: 1 }));
    await settle();
    expect(await both((x) => x.land.loadDeeds(BOB).map((d) => [d.id, d.cx]))).toEqual([[['d1', 3]], [['d1', 3]]]);
    expect(await on(b, (x) => x.land.loadDeeds(ANN))).toEqual([]);
    b = await browser();
    await settle();
    expect(await both((x) => x.land.loadDeeds(BOB).length)).toEqual([1, 1]);
  });
});

describe('building pieces set out', () => {
  const piece = (id: string, ownerId = BOB) => ({ id, ownerId, universeKey: 'global', prefabId: 'wall', localDir: [0, 1, 0] as [number, number, number], yaw: 0, upOffset: 0 });
  const ids = () => both((x) => x.builds.listPendingBuilds().map((r) => [r.id, r.yaw]).sort());

  it('stand on both devices, move, and are gone once built', async () => {
    await on(a, (x) => { x.builds.stagePendingBuild(piece('p1')); x.builds.stagePendingBuild(piece('p2')); x.builds.stagePendingBuild(piece('ann', ANN)); });
    await on(b, (x) => x.builds.stagePendingBuild(piece('p3')));
    await settle();
    expect(await ids()).toEqual([[['ann', 0], ['p1', 0], ['p2', 0], ['p3', 0]], [['p1', 0], ['p2', 0], ['p3', 0]]]);
    const seen = vi.fn();
    b.app.builds.subscribePendingBuilds(seen);
    seen.mockClear();
    await on(a, (x) => { x.builds.removePendingBuild('p1', BOB, 'global'); x.builds.updatePendingBuild('p3', { yaw: 1 }, BOB, 'global'); });
    await settle();
    expect(seen).toHaveBeenCalled();
    expect((await ids())[1]).toEqual([['p2', 0], ['p3', 1]]);
    // A wiped browser gets them back.
    b = await browser();
    await settle();
    expect((await ids())[1]).toEqual([['p2', 0], ['p3', 1]]);
  });

  it('set out in another tab are not taken for cleared away', async () => {
    await on(a, async (x) => { x.builds.stagePendingBuild(piece('p1')); await x.builds.pendingBuildsOf(BOB); });
    const tab: Device = { ...a, app: await app() };
    await on(tab, async (x) => { x.builds.stagePendingBuild(piece('p2')); await x.builds.pendingBuildsOf(BOB); });
    await settle();
    expect((await ids())[1]).toEqual([['p1', 0], ['p2', 0]]);
  });
});

describe('a Dragon Master’s vault notes', () => {
  const M = 1_000_000;
  const win = (id: string, over = {}) => ({ id, nonce: 5, vaultId: 'credits', to: ANN, asset: 'credits', ticker: 'Credits', micros: 3 * M, ...over });
  const write = (d: Device, edit: (x: App, n: ReturnType<App['vault']['loadNotes']>) => object) =>
    on(d, (x) => { const notes = x.vault.loadNotes(BOB); x.vault.keepNotes(BOB, { ...notes, ...edit(x, notes) }); });
  const credits = () => both((x) => x.vault.creditsIn(x.vault.loadNotes(BOB)));

  it('take over what one device had noted, and count wins of both', async () => {
    a.local[`roleplay:v1:vault:${BOB}`] = JSON.stringify({ vaultId: 'v', credits: { total: 30 * M, left: 28 * M }, owed: [win('w0')] });
    await settle();
    expect(await credits()).toEqual(Array(2).fill({ total: 30 * M, left: 28 * M }));
    await write(a, (x, n) => ({ credits: x.vault.countCredits(n, 0, 3 * M), wins: [...n.wins, win('w1')] }));
    await write(b, (x, n) => ({ credits: x.vault.countCredits(n, 10 * M, 5 * M), wins: [...n.wins, win('w2')] }));
    await settle();
    expect(await credits()).toEqual(Array(2).fill({ total: 40 * M, left: 30 * M }));
    expect(await both((x) => x.vault.loadNotes(BOB).wins.map((w) => w.id))).toEqual(Array(2).fill(['w0', 'w1', 'w2']));
    expect(await both((x) => x.vault.loadNotes(BOB).vaultId)).toEqual(['v', 'v']);
  });

  it('a win paid on one device is not owed on the other, however late the news', async () => {
    await write(a, () => ({ wins: [win('w1'), win('w2')] }));
    await settle();
    const old = await on(a, (x) => x.records.accountRecords(BOB));
    await write(b, (_x, n) => ({ wins: n.wins.map((w) => (w.id === 'w1' ? { ...w, paid: true } : w)) }));
    await write(a, (_x, n) => ({ wins: [...n.wins, win('w3')] }));
    await settle();
    await on(b, (x) => x.records.acceptAccountRecords(BOB, old));
    await settle();
    expect(await both((x) => x.vault.loadNotes(BOB).wins.map((w) => [w.id, !!w.paid]))).toEqual(Array(2).fill([['w2', false], ['w3', false], ['w1', true]]));
  });

  it('taking everything back ends the round on both, and leaves what is owed', async () => {
    await write(a, (x, n) => ({ credits: x.vault.countCredits(n, 30 * M, 0) }));
    await settle();
    await write(a, (_x, n) => ({ round: n.round + 1, vaultId: null, credits: {} }));
    await write(b, (x, n) => ({ credits: x.vault.countCredits(n, 0, 3 * M), wins: [win('w1')] }));
    await settle();
    expect(await credits()).toEqual(Array(2).fill({ total: 0, left: 0 }));
    expect(await both((x) => x.vault.loadNotes(BOB).wins.length)).toEqual([1, 1]);
    const heard = vi.fn();
    b.app.vault.subscribeNotes(BOB, heard);
    await write(a, (x, n) => ({ credits: x.vault.countCredits(n, 7 * M, 0) }));
    await settle();
    expect(heard).toHaveBeenCalled();
    b = await browser();
    await settle();
    expect(await credits()).toEqual(Array(2).fill({ total: 7 * M, left: 7 * M }));
  });
});
