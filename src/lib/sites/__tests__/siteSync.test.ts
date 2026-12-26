import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { arrayBufferToBase64, computeUserId } from '@/lib/crypto';
import type { SiteContent } from '../siteDocument';
import type { SiteHead } from '../siteRecord';

interface Member { id: string; username: string; publicKey: string; keys: CryptoKeyPair; _guest?: boolean }

async function member(username: string): Promise<Member> {
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = arrayBufferToBase64(await crypto.subtle.exportKey('spki', keys.publicKey));
  return { id: await computeUserId(publicKey), username, publicKey, keys };
}

/** Links between devices; a message is delivered on a later turn, as JSON. */
class Net {
  devices = new Map<string, { inbox: Map<string, (from: string, payload: unknown) => void>; changed: Set<() => void> }>();
  links = new Set<string>();
  sent: { from: string; to: string; msg: { kind: string } & Record<string, unknown>; size: number }[] = [];
  /** Milliseconds a kind of message takes, when that matters. */
  delay: Record<string, number> = {};
  private touch() { for (const d of this.devices.values()) for (const fn of d.changed) fn(); }
  link(a: string, b: string) { this.links.add(`${a}|${b}`); this.links.add(`${b}|${a}`); this.touch(); }
  unlink(a: string, b: string) { this.links.delete(`${a}|${b}`); this.links.delete(`${b}|${a}`); this.touch(); }
  deliver(from: string, to: string, channel: string, payload: unknown) {
    const wire = JSON.stringify(payload);
    this.sent.push({ from, to, msg: JSON.parse(wire), size: wire.length });
    setTimeout(() => this.devices.get(to)?.inbox.get(channel)?.(from, JSON.parse(wire)), this.delay[(payload as { kind: string }).kind] ?? 0);
  }
  mesh(me: string) {
    const self = { inbox: new Map<string, (from: string, payload: unknown) => void>(), changed: new Set<() => void>() };
    this.devices.set(me, self);
    return {
      send: async (channel: string, to: string, payload: unknown) => {
        if (!this.links.has(`${me}|${to}`)) return false;
        this.deliver(me, to, channel, payload);
        return true;
      },
      onMessage: (channel: string, h: (from: string, payload: unknown) => void) => { self.inbox.set(channel, h); return () => { self.inbox.delete(channel); }; },
      getPeerIds: () => [...this.devices.keys()].filter((id) => this.links.has(`${me}|${id}`)),
      onPeersChange: (h: () => void) => { self.changed.add(h); h(); return () => { self.changed.delete(h); }; },
    };
  }
}

let retired: Set<string>;

/** One device with its own database, signed in as `who`. The same name again is that device after a reload. */
async function device(net: Net, name: string, who: Member | null) {
  vi.resetModules();
  vi.doMock('@/lib/blockchain/network', () => ({ networkScoped: (key: string) => (['swarm-sites', 'swarm-site-blocks', 'swarm-site-media'].includes(key) ? `${key}:${name}` : key) }));
  const session = { user: who, unlocked: true };
  vi.doMock('@/lib/auth', () => ({ getCurrentUser: () => session.user }));
  vi.doMock('@/lib/p2p/contentLifecycle', () => ({ isAccountRetired: async (id: string) => retired.has(id), onAccountRetired: () => () => {} }));
  // The real one looks the key up when it signs, by which time another device's mocks are in place.
  vi.doMock('@/lib/p2p/identityProof', async (original) => ({
    ...(await original<typeof import('@/lib/p2p/identityProof')>()),
    proveAs: async (userId: string, text: string, signedAt: string) => {
      const { user, unlocked } = session;
      if (!user || !unlocked || user.id !== userId) return null;
      const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, user.keys.privateKey, new TextEncoder().encode(`${text}\n${signedAt}`));
      return { publicKey: user.publicKey, signedAt, signature: arrayBufferToBase64(signature) };
    },
  }));
  const [store, sync, record, media] = await Promise.all([import('../siteStore'), import('../siteSync'), import('../siteRecord'), import('../siteMedia')]);
  sync.wireSiteSync(net.mesh(name));
  await store.hydrateSites();
  return { name, session, ...store, ...sync, ...record, ...media };
}

const page = (title: string, html = `<h1>${title}</h1>`): SiteContent => ({ title, html, css: '', js: '' });

beforeEach(() => { retired = new Set(); localStorage.clear(); vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('BroadcastChannel', undefined); });
afterEach(() => { vi.unstubAllGlobals(); });

const settled = (check: () => unknown | Promise<unknown>) => vi.waitFor(async () => { expect(await check()).toBeTruthy(); }, { interval: 5 });
const publish = async (d: Awaited<ReturnType<typeof device>>, address: string, content: SiteContent) => {
  const result = await d.publishSite({ address, content });
  if (!result.ok) throw new Error(result.message);
  return result.site;
};

/** Devices of one name are then tabs of one browser. */
function connectTabs(lost: (data: unknown) => boolean = () => false) {
  const tabs = new Set<{ onmessage: ((event: { data: unknown }) => void) | null; name: string }>();
  vi.stubGlobal('BroadcastChannel', class {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    constructor(readonly name: string) { tabs.add(this); }
    postMessage(data: unknown) { if (lost(data)) return; for (const tab of tabs) if (tab !== this && tab.name === this.name) setTimeout(() => tab.onmessage?.({ data }), 0); }
    close() { tabs.delete(this); }
  });
}

describe('signed sites on the mesh', () => {
  it('reach connected peers and latecomers, and stay readable once everyone has gone', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const bob = await device(net, 'bob', await member('bob'));
    net.link('alice', 'bob');
    const long = page('Garden', `<p>${'"line"\n'.repeat(20_000)}é</p>`);
    const site = await publish(alice, 'garden', long);
    expect(site).toMatchObject({ name: 'garden', address: `garden~${alice.session.user!.id}`, authorName: 'alice', version: 1 });
    await settled(() => bob.getSite('garden'));

    // Carol only ever meets Bob, and arrives after Alice left.
    net.unlink('alice', 'bob');
    const carol = await device(net, 'carol', null);
    net.link('bob', 'carol');
    expect(await carol.loadSite('swarm://garden/')).toMatchObject({ status: 'ok', offline: false, site: { content: long, address: site.address } });
    net.unlink('bob', 'carol');

    const later = await device(net, 'carol', null);
    expect(await later.loadSite('garden')).toMatchObject({ status: 'ok', offline: true, site: { content: long } });
    expect((await later.listSites()).map((s) => s.address)).toEqual([site.address]);
    // Everything also fits through the relay.
    expect(Math.max(...net.sent.map((m) => m.size))).toBeLessThan(47 * 1024);
  });

  it('show who holds the newest page, without asking anybody', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const bob = await device(net, 'bob', null);
    const carol = await device(net, 'carol', null);
    net.link('alice', 'bob');
    const { address } = await publish(alice, 'garden', page('One'));
    expect(alice.siteSpread(address)).toEqual({ here: 'newest', holders: 0, peers: 1 });
    await settled(() => alice.siteSpread(address).holders === 1);
    expect(bob.siteSpread(address)).toEqual({ here: 'newest', holders: 1, peers: 1 });

    // Carol, who arrives later, is told on connecting.
    net.link('bob', 'carol');
    await settled(() => carol.siteSpread(address).here === 'newest' && bob.siteSpread(address).holders === 2);

    // A version whose page Bob can't fetch counts for nobody else, and his copy is an older one.
    net.unlink('alice', 'bob');
    const second = await publish(alice, 'garden', page('Two'));
    await bob.acceptHead(second.head);
    expect(bob.siteSpread(address)).toEqual({ here: 'older', holders: 0, peers: 1 });
    expect(alice.siteSpread(address)).toEqual({ here: 'newest', holders: 0, peers: 0 });
    await settled(() => net.sent.some(({ from, msg }) => from === 'bob' && msg.kind === 'pages' && (msg.gone as string[]).includes(address)));

    // A made-up claim is bounded and harms nothing.
    net.deliver('carol', 'bob', 'sites', { kind: 'pages', has: [[address], 'x', [1, 2], ['a'.repeat(101), 'b'.repeat(12)]], gone: [null] });
    net.deliver('carol', 'bob', 'sites', { kind: 'pages', has: 'everything' });
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(bob.siteSpread(address).holders).toBe(0);
    expect(bob.siteSpread('nobody~0')).toEqual({ here: 'none', holders: 0, peers: 1 });
  });

  it('take back a page announced on connecting, even when it goes at once', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const { address } = await publish(alice, 'garden', page('One'));
    const again = await device(net, 'alice', alice.session.user);
    const bob = await device(net, 'bob', null);
    net.link('alice', 'bob');
    await settled(() => bob.siteSpread(address).holders === 1);
    await again.removeSite(address);
    await settled(() => net.sent.some(({ from, msg }) => from === 'alice' && msg.kind === 'pages' && (msg.gone as string[]).includes(address)));
  });

  it('tell the other tabs of the same browser who holds a page', async () => {
    connectTabs();
    // The devices here are one browser's tabs to each other, but only these two share a database.
    const net = new Net();
    const editor = await device(net, 'alice', await member('alice'));
    const { address } = await publish(editor, 'garden', page('One'));
    const bob = await device(net, 'bob', null);
    net.link('alice', 'bob');
    await settled(() => editor.siteSpread(address).holders === 1);
    // Same browser, no connection of its own.
    const view = await device(new Net(), 'alice', editor.session.user);
    await settled(() => view.siteSpread(address).holders === 1);
    expect(view.siteSpread(address)).toEqual({ here: 'newest', holders: 1, peers: 1 });
    net.unlink('alice', 'bob');
    await settled(() => view.siteSpread(address).peers === 0);
    expect(bob.siteSpread(address).here).toBe('newest');
  });

  it('carry updates, keeping the old page readable until the new one is here', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const bob = await device(net, 'bob', null);
    net.link('alice', 'bob');
    const { address } = await publish(alice, 'garden', page('One'));
    await settled(() => bob.getSite(address));
    await bob.loadSite(address);

    net.unlink('alice', 'bob');
    const second = await publish(alice, 'garden', page('Two'));
    expect(second.version).toBe(2);
    // Bob hears of version two from somebody who hasn't the page.
    expect((await bob.acceptHead(second.head))?.result).toBe('new');
    expect(await bob.loadSite(address)).toMatchObject({ status: 'ok', offline: true, site: { version: 1, content: page('One') } });

    net.link('alice', 'bob');
    await settled(async () => (await bob.getSite(address))?.version === 2);
    expect(await bob.loadSite(address)).toMatchObject({ status: 'ok', offline: false, site: { content: page('Two') } });
  });

  it('fetch the latest version when it is published while the one before is on its way', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const bob = await device(net, 'bob', null);
    net.link('alice', 'bob');
    const parts = () => net.sent.filter((m) => m.msg.kind === 'part').length;
    // Bob hears of the second version before he learns the first is gone.
    net.delay = { none: 100 };
    await publish(alice, 'garden', page('One', 'x'.repeat(200_000)));
    await settled(() => parts() > 0);
    await publish(alice, 'garden', page('Two'));
    await settled(async () => (await bob.getSite('garden'))?.content.title === 'Two');
  });

  it('settle on one version when two devices of an author sign in the same millisecond', async () => {
    const net = new Net();
    const author = await member('alice');
    const desk = await device(net, 'desk', author);
    const phone = await device(net, 'phone', author);
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    const a = await publish(desk, 'garden', page('Desk'));
    const b = await publish(phone, 'garden', page('Phone'));
    now.mockRestore();
    expect(a.updatedAt).toBe(b.updatedAt);
    net.link('desk', 'phone');
    const winner = desk.supersedes(a.head, b.head) ? 'Desk' : 'Phone';
    for (const d of [desk, phone]) await settled(async () => (await d.getSite('garden'))?.content.title === winner);
  });

  it('refuse a version the author did not sign, an older one, and one from the future', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const first = (await publish(alice, 'garden', page('One'))).head;
    const second = (await publish(alice, 'garden', page('Two'))).head;
    const mallory = await device(net, 'mallory', await member('mallory'));
    const own = (await publish(mallory, 'other', page('Mine'))).head;
    const bob = await device(net, 'bob', null);
    const take = async (head: unknown) => (await bob.acceptHead(head))?.result ?? null;

    expect(await take(second)).toBe('new');
    expect(await take(second)).toBe('held');
    expect(await take(first)).toBeNull();
    const later = { ...second.proof, signedAt: new Date(Date.parse(second.proof.signedAt) + 1000).toISOString() };
    expect(await take({ ...second, proof: later })).toBeNull();
    expect(await take({ ...second, title: 'Hacked', proof: later })).toBeNull();
    // Mallory's own good signature doesn't open Alice's address.
    expect(await take({ ...own, name: 'garden', authorId: second.authorId })).toBeNull();
    expect(await take({ ...own, proof: { ...own.proof, publicKey: second.proof.publicKey } })).toBeNull();
    const { proof: _p, ...head } = own;
    expect(await take(await mallory.signHead({ ...head, name: 'soon' }, Date.now() + 3_600_000))).toBeNull();
    expect(await take({ ...own, size: 10_000_000 })).toBeNull();
    // Nor can anyone hand over a different page for a record that is sound.
    expect(await bob.acceptPage(alice.siteAddress(second), new TextEncoder().encode(alice.contentText(page('Hacked'))))).toBe(false);
    expect(await bob.getSite('garden')).toBeNull();
  });

  it('let only the author change an address, and ask when a short name has two', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const bob = await device(net, 'bob', await member('bob'));
    const carol = await device(net, 'carol', null);
    // Neither knows of the other yet.
    const a = await publish(alice, 'cats', page('Alice'));
    const b = await publish(bob, 'cats', page('Bob'));
    net.link('alice', 'bob');
    net.link('bob', 'carol');
    await settled(async () => (await carol.findSites('cats')).length === 2);

    const choice = await carol.loadSite('cats');
    expect(choice.status === 'choose' && choice.sites.map((s) => s.title).sort()).toEqual(['Alice', 'Bob']);
    expect(await carol.loadSite(b.address)).toMatchObject({ status: 'ok', site: { content: page('Bob') } });
    // Having settled on Bob's, the short name leads there.
    expect(await carol.loadSite('cats')).toMatchObject({ status: 'ok', site: { address: b.address } });

    // Each still updates their own, and nobody else's.
    expect(await alice.getSite('cats')).toMatchObject({ address: a.address });
    expect((await publish(bob, 'cats', page('Bob again'))).version).toBe(2);
    expect(await bob.publishSite({ address: a.address, content: page('Stolen') })).toMatchObject({ ok: false, reason: 'taken' });
    expect(await bob.removeSite(a.address)).toMatchObject({ ok: false, reason: 'not-yours' });
    // A newcomer who can see the name is in use picks another.
    const dave = await device(net, 'dave', await member('dave'));
    net.link('bob', 'dave');
    await settled(async () => (await dave.findSites('cats')).length);
    expect(await dave.publishSite({ address: 'cats', content: page('Dave') })).toMatchObject({ ok: false, reason: 'taken' });
  });

  it('take a site down everywhere, and an old copy does not bring it back', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const bob = await device(net, 'bob', null);
    const carol = await device(net, 'carol', null);
    net.link('alice', 'bob');
    net.link('bob', 'carol');
    const { address, head } = await publish(alice, 'garden', page('One'));
    await settled(() => carol.getSite(address));
    net.unlink('bob', 'carol');

    expect(await alice.removeSite('garden')).toEqual({ ok: true });
    await settled(async () => !(await bob.getSite(address)));
    expect(await bob.loadSite(address)).toEqual({ status: 'removed' });
    expect(await bob.acceptHead(head)).toBeNull();
    // Carol still holds the old page, and learns of the removal rather than spreading it.
    net.link('bob', 'carol');
    await settled(async () => !(await carol.getSite(address)));
    expect(await bob.getSite(address)).toBeNull();
    // The author may use the address again.
    expect((await publish(alice, 'garden', page('Back'))).version).toBe(3);
    await settled(async () => (await carol.getSite(address))?.content.title === 'Back');
  });

  it('bring back pages let go of ahead of a visit, asking each peer for all of them or none', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const bob = await device(net, 'bob', null);
    bob.storeLimits.passingBytes = 900;
    net.link('alice', 'bob');
    const text = 'x'.repeat(200);
    for (const name of ['one', 'two', 'three', 'four', 'five']) {
      await publish(alice, name, page(name, text));
      await settled(() => bob.getSite(name));
    }
    await settled(async () => (await bob.missingPages()).length === 2);
    const missing = (await bob.missingPages()).map(({ address }) => address);
    expect(missing.map((address) => address.split('~')[0]).sort()).toEqual(['one', 'two']);

    const asked = () => net.sent.filter(({ msg, from }) => from === 'bob' && msg.kind === 'get').map(({ to, msg }) => `${to} ${String(msg.address).split('~')[0]}`);
    net.sent = [];
    net.unlink('alice', 'bob');
    expect(await bob.fetchTogether(missing)).toEqual([]);
    expect(asked()).toEqual([]);
    net.link('alice', 'bob');
    await alice.removeSite('one');
    await settled(async () => (await bob.missingPages()).length === 1);
    // One of the pair is no longer wanted, so the other isn't asked for alone.
    expect(await bob.fetchTogether(missing)).toEqual([]);
    expect(asked()).toEqual([]);

    const more = [...(await bob.missingPages()).map(({ address }) => address)];
    await publish(alice, 'six', page('six', text));
    await settled(async () => (await bob.getSite('six')) && (await bob.missingPages()).length === 2);
    const pair = (await bob.missingPages()).map(({ address }) => address);
    expect(pair).toContain(more[0]);
    net.sent = [];
    expect((await bob.fetchTogether(pair)).sort()).toEqual([...pair].sort());
    expect(asked()).toHaveLength(2);
    // They count as the newest, so they aren't the first to go again.
    for (const address of pair) expect(await bob.getSite(address)).not.toBeNull();
    expect(await bob.listSites()).toEqual([]);
  });

  it('ask a peer known to lack one page of a pair for neither', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const [first, second] = [await publish(alice, 'first', page('First')), await publish(alice, 'second', page('Second'))];
    const bob = await device(net, 'bob', null);
    for (const { head } of [first, second]) await bob.acceptHead(head);
    const empty = net.mesh('empty');
    const said: string[] = [];
    empty.onMessage(bob.SITES_CHANNEL, (from, payload) => {
      const msg = payload as { kind: string; id: string; address: string };
      if (msg.kind !== 'get') return;
      said.push(msg.address);
      void empty.send(bob.SITES_CHANNEL, from, { kind: 'none', id: msg.id });
    });
    net.link('bob', 'empty');
    // The ordinary sync asks for both and learns that they aren't there.
    await settled(() => said.length === 2);
    expect(await bob.fetchTogether([first.address, second.address])).toEqual([]);
    expect(said).toHaveLength(2);
  });

  it('open a site whose page was let go of, however full the shared space is', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const bob = await device(net, 'bob', null);
    bob.storeLimits.passingBytes = 300;
    net.link('alice', 'bob');
    const text = 'x'.repeat(200);
    for (const name of ['old', 'middle', 'newest']) {
      await publish(alice, name, page(name, text));
      await settled(() => bob.getSite(name));
    }
    await settled(async () => !(await bob.getSite('old')));
    expect(await bob.loadSite('old')).toMatchObject({ status: 'ok', offline: false, site: { content: page('old', text) } });
  });

  it('keep a pinned site past the budget, bring it up to date, and give it to others', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const bob = await device(net, 'bob', null);
    bob.storeLimits.passingBytes = 300;
    net.link('alice', 'bob');
    const text = 'x'.repeat(200);
    const { address } = await publish(alice, 'pinned', page('Pinned', text));
    await settled(() => bob.getSite(address));
    expect(await bob.pinSite(address)).toBe(true);
    for (const name of ['one', 'two']) {
      await publish(alice, name, page(name, text));
      await settled(() => bob.getSite(name));
    }
    expect((await bob.listPinned()).map((s) => [s.address, s.pinned])).toEqual([[address, true]]);
    await publish(alice, 'pinned', page('Pinned again', text));
    await settled(async () => (await bob.getSite(address))?.version === 2);

    // Its author has gone: a newcomer gets it from the one who pinned it.
    net.unlink('alice', 'bob');
    const carol = await device(net, 'carol', null);
    net.link('bob', 'carol');
    expect(await carol.loadSite(address)).toMatchObject({ status: 'ok', site: { version: 2 } });

    // Taking a site down still counts, and a pin comes back with the site.
    net.link('alice', 'bob');
    await alice.removeSite('pinned');
    await settled(async () => !(await bob.listPinned()).length);
    expect(await bob.pinSite(address)).toBe(false);
    await publish(alice, 'pinned', page('Back', text));
    await settled(async () => (await bob.listPinned()).length === 1);
    await bob.unpinSite(address);
    expect(await bob.listPinned()).toEqual([]);
  });

  it('keep a site pinned on the member\'s other device from the moment it comes in, for that account only', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const bob = await member('bob');
    const phone = await device(net, 'phone', bob);
    phone.storeLimits.passingBytes = 300;
    const text = 'x'.repeat(200);
    const { address } = await publish(alice, 'pinned', page('Pinned', text));
    await phone.takePin(bob.id, address, Date.now());
    expect(await phone.listPinned()).toEqual([]);
    net.link('alice', 'phone');
    await settled(async () => (await phone.listPinned()).length === 1);
    for (const name of ['one', 'two']) {
      await publish(alice, name, page(name, text));
      await settled(() => phone.getSite(name));
    }
    await settled(() => phone.getSite(address));
    // Still there after a reload, and another account in this browser has pins of its own.
    const later = await device(new Net(), 'phone', bob);
    expect(later.isPinned(address)).toBe(true);
    later.session.user = await member('ann');
    expect([later.isPinned(address), await later.pinsOf(later.session.user.id)]).toEqual([false, null]);
  });

  it('give pins from before they belonged to an account to the one who signs in, once', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const shared = await device(net, 'shared', null);
    net.link('alice', 'shared');
    const { address } = await publish(alice, 'garden', page('Garden'));
    await settled(() => shared.getSite(address));
    const db = await new Promise<IDBDatabase>((resolve) => { const req = indexedDB.open('swarm-sites:shared', 1); req.onsuccess = () => resolve(req.result); });
    await new Promise<void>((resolve) => {
      const tx = db.transaction('rows', 'readwrite');
      const rows = tx.objectStore('rows');
      const req = rows.get(address);
      req.onsuccess = () => { rows.put({ ...req.result, pinnedAt: 5 }); };
      tx.oncomplete = () => resolve();
    });
    db.close();
    const [bob, ann] = [await member('bob'), await member('ann')];
    const later = await device(new Net(), 'shared', null);
    expect(later.isPinned(address)).toBe(true);
    later.session.user = bob;
    expect(await later.pinsOf(bob.id)).toEqual({ [address]: 5 });
    later.session.user = ann;
    expect([later.isPinned(address), await later.pinsOf(ann.id)]).toEqual([false, null]);
    later.session.user = null;
    expect(later.isPinned(address)).toBe(false);
  });

  it('fetch a page that had been let go of as soon as it is pinned', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const bob = await device(net, 'bob', null);
    bob.storeLimits.passingBytes = 10;
    net.link('alice', 'bob');
    const { address } = await publish(alice, 'garden', page('Garden'));
    await settled(() => net.sent.some((m) => m.msg.kind === 'part'));
    // Not wanted is also true for a moment between keeping the page and letting go of it.
    await settled(async () => bob.headOf(address) && !(await bob.wantedPages()).length && bob.lacksPage(address));
    expect(await bob.getSite(address)).toBeNull();
    await bob.pinSite(address);
    await settled(() => bob.getSite(address));
  });

  it('neither keep, take, show nor pass on what is blocked, until the block is lifted', async () => {
    const net = new Net();
    const [alice, dave] = [await device(net, 'alice', await member('alice')), await device(net, 'dave', await member('dave'))];
    const bob = await device(net, 'bob', await member('bob'));
    net.link('alice', 'bob');
    net.link('dave', 'bob');
    const garden = await publish(alice, 'garden', page('Garden'));
    const other = await publish(alice, 'other', page('Other'));
    const daves = await publish(dave, 'cave', page('Cave'));
    for (const { address } of [garden, other, daves]) await settled(() => bob.getSite(address));
    const known = async () => (await bob.listKnownSites()).map((s) => s.address).sort();

    await bob.pinSite(garden.address);
    expect(await bob.blockSite(garden, 'Garden')).toEqual({ ok: true });
    expect(await bob.blockAuthor(daves, 'dave')).toEqual({ ok: true });
    expect(await known()).toEqual([other.address]);
    expect(await bob.pageBytes(garden.address, garden.head.hash)).toBeNull();
    expect(await bob.loadSite(garden.address)).toEqual({ status: 'blocked', by: 'site' });
    expect(await bob.loadSite(daves.address)).toEqual({ status: 'blocked', by: 'author' });

    // New versions, new sites of a blocked author, and a newcomer asking for them.
    await publish(alice, 'garden', page('Garden two'));
    await publish(dave, 'second', page('Second'));
    const carol = await device(net, 'carol', null);
    net.link('bob', 'carol');
    await settled(() => carol.getSite(other.address));
    expect(await carol.loadSite(garden.address)).toEqual({ status: 'missing' });
    expect(await known()).toEqual([other.address]);

    // It holds after a reload, and what is lifted comes back from whoever has it.
    const later = await device(net, 'bob', bob.session.user);
    expect((await later.listKnownSites()).map((s) => s.address)).toEqual([other.address]);
    later.unblock(daves.authorId);
    await settled(async () => (await later.listKnownSites()).length === 3);
    expect(await later.loadSite(garden.address)).toEqual({ status: 'blocked', by: 'site' });
    expect(await later.blockAuthor({ name: 'mine', authorId: bob.session.user!.id }, 'me')).toMatchObject({ ok: false });
  });

  it('come back when a block is lifted, or a pin set, in a tab without peers', async () => {
    connectTabs();
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const connected = await device(net, 'bob', null);
    connected.storeLimits.passingBytes = 10;
    net.link('alice', 'bob');
    const { address, authorId } = await publish(alice, 'garden', page('Garden'));
    await settled(() => connected.headOf(address));
    const other = await device(new Net(), 'bob', null);
    await other.blockAuthor({ name: 'garden', authorId }, 'alice');
    await settled(() => !connected.headOf(address));
    other.unblock(authorId);
    await settled(() => connected.headOf(address) && other.headOf(address));
    await settled(async () => !(await connected.wantedPages()).length);
    expect(await connected.getSite(address)).toBeNull();
    await other.pinSite(address);
    await settled(() => other.getSite(address));
  });

  it('come when pinned in a tab that has yet to hear the page was let go of', async () => {
    connectTabs((data) => data !== 'pins');
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const connected = await device(net, 'bob', null);
    net.link('alice', 'bob');
    const { address } = await publish(alice, 'garden', page('Garden'));
    await settled(() => connected.getSite(address));
    const other = await device(new Net(), 'bob', null);
    connected.storeLimits.passingBytes = 10;
    await publish(alice, 'meadow', page('Meadow'));
    await settled(async () => !(await connected.getSite(address)));
    await other.pinSite(address);
    await settled(() => connected.getSite(address));
  });

  it('lift a block on an author who then publishes from this very device', async () => {
    const net = new Net();
    const alice = await member('alice');
    const shared = await device(net, 'shared', null);
    await shared.blockAuthor({ name: 'any', authorId: alice.id }, 'alice');
    shared.session.user = alice;
    const { address } = await publish(shared, 'garden', page('Garden'));
    const later = await device(net, 'shared', null);
    expect(await later.getSite(address)).not.toBeNull();
  });

  it('carry several pages and their files, which only those who keep the site fetch', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const bob = await device(net, 'bob', null);
    const carol = await device(net, 'carol', null);
    net.link('alice', 'bob');
    const picture = crypto.getRandomValues(new Uint8Array(60_000));
    const file = { name: 'cat.png', type: 'image/png', hash: await alice.putMedia(picture), size: picture.length };
    const content: SiteContent = {
      ...page('Cats', '<img src="media/cat.png">'), pages: [{ path: 'about', title: 'About', html: '<p>About</p>' }], media: [file],
    };
    const { address } = await publish(alice, 'cats', content);
    await settled(() => bob.getSite(address));
    expect((await bob.getSite(address))?.content).toEqual(content);
    // Held only to pass on: the page is here, its files are not.
    expect(bob.lackedMedia(address)).toEqual([]);
    expect(bob.hasMedia(file.hash)).toBe(false);

    await bob.pinSite(address);
    await settled(() => bob.hasMedia(file.hash));
    net.unlink('alice', 'bob');
    net.link('bob', 'carol');
    expect(await carol.loadSite(`${address}/about`)).toMatchObject({ status: 'ok', site: { content } });
    expect(Array.from((await carol.readMedia(file.hash))!)).toEqual(Array.from(picture));
    expect((await carol.mediaUrls([file])).get('cat.png')).toMatch(/^data:image\/png;base64,/);
    expect(Math.max(...net.sent.map((m) => m.size))).toBeLessThan(47 * 1024);

    // Only the very file is taken.
    const dave = await device(net, 'dave', null);
    await dave.acceptHead(bob.headOf(address));
    await dave.acceptPage(address, (await bob.pageBytes(address, bob.headOf(address)!.hash))!);
    await dave.markOpened(address);
    expect(await dave.acceptMedia(address, file.hash, new Uint8Array(picture.length))).toBe(false);
    expect(await dave.acceptMedia(address, file.hash, picture)).toBe(true);
  });

  it('fetch the files of a site that is opened in a tab without peers', async () => {
    connectTabs();
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const connected = await device(net, 'bob', null);
    net.link('alice', 'bob');
    const picture = crypto.getRandomValues(new Uint8Array(500));
    const file = { name: 'cat.png', type: 'image/png', hash: await alice.putMedia(picture), size: picture.length };
    const { address } = await publish(alice, 'cats', { ...page('Cats'), media: [file] });
    await settled(() => connected.getSite(address));
    const other = await device(new Net(), 'bob', null);
    expect(await other.getSite(address)).not.toBeNull();
    expect(connected.hasMedia(file.hash)).toBe(false);
    await other.markOpened(address);
    await settled(() => connected.hasMedia(file.hash) && other.hasMedia(file.hash));
  });

  it('fetch a page again that an earlier release kept without its extra pages', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const bob = await device(net, 'bob', null);
    net.link('alice', 'bob');
    const content: SiteContent = { ...page('Cats'), pages: [{ path: 'about', title: 'About', html: '<p>About</p>' }] };
    const { address, head } = await publish(alice, 'cats', content);
    await settled(() => bob.getSite(address));
    const db = await new Promise<IDBDatabase>((resolve) => { const req = indexedDB.open('swarm-sites:bob'); req.onsuccess = () => resolve(req.result); });
    await new Promise<void>((resolve) => {
      const tx = db.transaction('pages', 'readwrite');
      tx.objectStore('pages').put({ hash: head.hash, content: page('Cats') }, address);
      tx.oncomplete = () => { db.close(); resolve(); };
    });
    expect(await bob.pageBytes(address, head.hash)).toBeNull();
    expect(await bob.loadSite(address)).toMatchObject({ status: 'ok', offline: false, site: { content } });
  });

  it('refuse to publish files that are missing, or too many for one page', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const bytes = new Uint8Array(900 * 1024);
    const file = (name: string, hash: string) => ({ name, type: 'image/png', hash, size: bytes.length });
    const gone = await alice.publishSite({ address: 'cats', content: { ...page('A'), media: [file('a.png', 'a'.repeat(64))] } });
    expect(gone).toMatchObject({ ok: false, message: expect.stringContaining('a.png') });
    const hash = await alice.putMedia(bytes);
    const media = [file('a.png', hash), file('b.png', hash)];
    const heavy = await alice.publishSite({ address: 'cats', content: { ...page('A', '<img src="media/a.png"><img src="media/b.png">'), media } });
    expect(heavy).toMatchObject({ ok: false, message: expect.stringContaining('too many files') });
    const spread = { ...page('A', '<img src="media/a.png">'), media, pages: [{ path: 'b', title: 'B', html: '<img src="media/b.png">' }] };
    expect((await alice.publishSite({ address: 'cats', content: spread })).ok).toBe(true);
  });

  it('keep the record of a removal when many other sites come in', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const { head } = await publish(alice, 'garden', page('One'));
    await alice.removeSite('garden');
    const bob = await device(net, 'bob', null);
    bob.storeLimits.live = 3;
    await bob.acceptHead(alice.headOf(alice.siteAddress(head)));
    const { proof: _p, ...plain } = head;
    for (let i = 0; i < 5; i++) await bob.acceptHead(await alice.signHead({ ...plain, name: `new-${i}` }, Date.now()));
    expect(await bob.listKnownSites()).toHaveLength(3);
    expect(await bob.acceptHead(head)).toBeNull();
  });

  it('say why a site cannot be published', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const reason = async (address: string, content: SiteContent) => {
      const result = await alice.publishSite({ address, content });
      return result.ok ? null : result.reason;
    };
    expect(await reason('No Spaces', page('A'))).toBe('invalid');
    expect(await reason('ok-name', page(''))).toBe('invalid');
    expect(await reason('ok-name', page('A', 'x'.repeat(300 * 1024)))).toBe('too-large');
    alice.session.unlocked = false;
    expect(await reason('ok-name', page('A'))).toBe('signed-out');
    expect(await alice.listMySites()).toEqual([]);
    alice.session.unlocked = true;
    for (let i = 0; i < alice.MAX_SITES_PER_AUTHOR; i++) await publish(alice, `site-${i}`, page(`S${i}`));
    expect(await reason('one-more', page('A'))).toBe('invalid');
    expect(await reason('site-3', page('Update'))).toBeNull();
    alice.session.user = { ...alice.session.user!, _guest: true };
    expect(await reason('site-3', page('A'))).toBe('signed-out');
  });

  it('hold no more than an author may have, and none of a closed account', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', await member('alice'));
    const { proof: _p, ...head } = (await publish(alice, 'site-0', page('S'))).head;
    const bob = await device(net, 'bob', null);
    const heads: SiteHead[] = [];
    for (let i = 0; i <= alice.MAX_SITES_PER_AUTHOR; i++) heads.push((await alice.signHead({ ...head, name: `flood-${i}` }, Date.now()))!);
    const results = [];
    for (const h of heads) results.push(Boolean(await bob.acceptHead(h)));
    expect(results.filter(Boolean)).toHaveLength(alice.MAX_SITES_PER_AUTHOR);

    const carol = await device(net, 'carol', null);
    retired.add(head.authorId);
    expect(await carol.acceptHead(heads[0])).toBeNull();
    // Closed while this device was off: what it had saved goes too.
    expect(await bob.listKnownSites()).toHaveLength(alice.MAX_SITES_PER_AUTHOR);
    const later = await device(net, 'bob', null);
    expect(await later.allHeads()).toEqual([]);
  });

  it('answer for addresses nobody knows, and for what is no address', async () => {
    const net = new Net();
    const alice = await device(net, 'alice', null);
    await device(net, 'bob', null);
    net.link('alice', 'bob');
    expect(await alice.loadSite('nowhere')).toEqual({ status: 'missing' });
    expect(await alice.loadSite(`nowhere~${'a'.repeat(16)}`)).toEqual({ status: 'missing' });
    for (const bad of ['https://example.com', 'cats~short', 'a b', 'cats~0123456789abcdef~x', '']) {
      expect(await alice.loadSite(bad)).toEqual({ status: 'invalid' });
    }
  });
});
