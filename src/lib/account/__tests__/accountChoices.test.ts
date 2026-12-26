import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notification, Post, User } from '@/types';

/**
 * What a member chose, follows, muted, blocked and found, on two devices. Each
 * device has its own database, its own localStorage and its own copy of the
 * modules, so nothing is shared but what is carried across.
 */
interface Device { idb: IDBFactory; db: Map<string, Map<string, unknown>>; local: Record<string, string>; app: Awaited<ReturnType<typeof load>> }
let here: Pick<Device, 'db'>;
const table = (name: string) => {
  if (!here.db.has(name)) here.db.set(name, new Map());
  return here.db.get(name)!;
};
vi.mock('@/lib/store', () => ({
  get: async (s: string, k: string) => structuredClone(table(s).get(k)),
  getAll: async (s: string) => structuredClone([...table(s).values()]),
  getAllByIndex: async (s: string, field: string, is: string) => structuredClone([...table(s).values()].filter((r) => (r as Record<string, unknown>)[field] === is)),
  put: async (s: string, v: { id?: string; k?: string }) => { table(s).set((v.id ?? v.k)!, structuredClone(v)); },
  remove: async (s: string, k: string) => { table(s).delete(k); },
}));
let clock = Date.parse('2026-12-27T00:00:00.000Z');
vi.mock('@/lib/time/networkClock', () => ({ networkNow: () => clock }));
const session = () => JSON.parse(localStorage.getItem('me') ?? 'null') as User | null;
vi.mock('@/lib/auth', () => ({
  getCurrentUser: () => session(),
  updateActiveSessionUser: async (user: Partial<User>) => { if (session()?.id === user.id) localStorage.setItem('me', JSON.stringify({ ...session(), ...user })); },
}));
vi.mock('@/lib/p2p/contentLifecycle', () => ({
  isAccountRetired: async () => false, onAccountRetired: () => () => {}, listFavoritesOf: async () => [], setFavoriteOf: async () => {},
}));

async function load() {
  vi.resetModules();
  const [records, kinds, follows, profile, mutes, content, blocklist, nodeBlocks, hub, stars, species, sites, feed, tour, chats, notices] = await Promise.all([
    import('../accountRecords'), import('../recordKinds'), import('@/lib/entanglements'), import('@/lib/ownProfile'), import('@/lib/brain/mutedPeersStore'),
    import('@/lib/content/blockedNodeContent'), import('@/lib/p2p/blocklistStore'), import('@/lib/p2p/accountNodeBlocks'), import('@/lib/virtualHub/avatars'),
    import('@/lib/brain/starHuntStore'), import('@/lib/world/speciesNamesStore'), import('@/lib/sites/siteStore'), import('@/lib/feed'),
    import('@/lib/onboarding/tour'), import('@/lib/chat/chatReads'), import('@/lib/noticeReads'),
  ]);
  return { ...records, ...kinds, ...follows, ...profile, ...mutes, ...content, ...blocklist, ...nodeBlocks, ...hub, ...stars, ...species, ...sites, ...feed, ...tour, ...chats, ...notices };
}
type App = Device['app'];

const NEW = ['follows', 'profile', 'mutes', 'node-blocks', 'hub-prefs', 'stars', 'species', 'site-pins', 'feed-filter', 'tour', 'chats-read', 'notices-read'];
const member = (id: string) => ({ id, username: id, displayName: id, publicKey: `pk-${id}`, wrappedKeyRef: `meta:wrappedKey:${id}`, createdAt: '2026-01-01' });

let a: Device;
let b: Device;
async function on<T>(d: Device, work: (app: App) => T | Promise<T>): Promise<T> {
  here = d;
  vi.stubGlobal('indexedDB', d.idb);
  localStorage.clear();
  for (const [k, v] of Object.entries(d.local)) localStorage.setItem(k, v);
  window.dispatchEvent(new StorageEvent('storage', { key: null }));
  try { return await work(d.app); } finally {
    d.local = Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)!]));
  }
}
const signIn = (d: Device, who: string | null) => on(d, () => {
  if (who === null) localStorage.removeItem('me');
  else {
    if (!table('users').has(who)) table('users').set(who, member(who));
    localStorage.setItem('me', JSON.stringify(table('users').get(who)));
  }
  window.dispatchEvent(new Event(who ? 'user-login' : 'user-logout'));
});
async function browser(who: string | null = 'bob'): Promise<Device> {
  const d = { idb: new IDBFactory(), db: new Map(), local: {} } as unknown as Device;
  here = d;
  localStorage.clear();
  vi.stubGlobal('indexedDB', d.idb);
  d.app = await load();
  await signIn(d, who);
  return d;
}
const kindsOf = (app: App) => app.RECORD_KINDS.filter(({ name }) => NEW.includes(name));
const look = (d: Device, who = 'bob') => on(d, (app) => app.accountRecords(who, kindsOf(app)));
const tick = (ms = 60_000) => { vi.setSystemTime(clock += ms); };
const carry = async (from: Device, to: Device, who = 'bob') => {
  tick(1_000);
  const sent = JSON.parse(JSON.stringify(await look(from, who)));
  return on(to, (app) => app.acceptAccountRecords(who, sent, kindsOf(app)));
};
/** Both ways, until neither has anything new. */
const settle = async (who = 'bob') => {
  for (let i = 0; i < 6; i++) if (![await carry(a, b, who), await carry(b, a, who)].includes(true)) return;
  throw new Error('never settled');
};
const heard = async (name: string, work: () => Promise<unknown>) => {
  const fn = vi.fn();
  window.addEventListener(name, fn);
  try { await work(); } finally { window.removeEventListener(name, fn); }
  return fn.mock.calls.length;
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: clock });
  vi.stubGlobal('BroadcastChannel', undefined);
  a = await browser();
  b = await browser();
});

/** Every kind: something of bob's, how to see it, and how to take it away where that can be done. */
const garden = `garden~${'a'.repeat(16)}`;
const notice = (id: string, userId = 'bob'): Notification => ({ id, userId, type: 'wallet_deposit', triggeredBy: 'kim', triggeredByName: 'Kim', read: true, createdAt: new Date(clock).toISOString() });
const EVERY: { name: string; make(app: App): unknown; see(app: App): unknown; seen: unknown; undo?(app: App): unknown }[] = [
  { name: 'follows', make: (app) => app.entangle('bob', 'kim', 'Kim'), see: (app) => app.getEntangledUserIds(session()!.id), seen: ['kim'], undo: (app) => app.detangle('bob', 'kim') },
  { name: 'mutes', make: (app) => app.mutePeer({ peerId: 'peer-k', userId: 'kim', username: 'Kim' }), see: (app) => app.listMutedPeers().map((m) => m.userId), seen: ['kim'], undo: (app) => app.unmutePeer('kim') },
  {
    name: 'node-blocks',
    make: (app) => { app.recordBlockedNode('peer-k', ['kim']); app.noteNodeBlock('peer-k', ['kim']); },
    see: (app) => [...(app.nodeBlocksOf(session()!.id)?.keys() ?? [])],
    seen: ['peer-k'],
    undo: (app) => { app.forgetBlockedNode('peer-k'); app.dropNodeBlock('peer-k'); },
  },
  { name: 'hub-prefs', make: (app) => app.setActiveAvatarId('dragon'), see: (app) => app.accountHubPrefsOf(session()!.id)?.avatarId ?? null, seen: 'dragon' },
  { name: 'stars', make: (app) => app.logFind('cat', 7), see: (app) => Object.keys(app.getStarHunt().log), seen: ['cat'] },
  { name: 'species', make: (app) => app.recordDiscovery(5, { swatch: '#aabbcc', rooted: true, elements: [1, 0, 0, 0, 0, 0] }, clock), see: (app) => app.listDiscoveries().map((d) => d.speciesId), seen: [5] },
  { name: 'site-pins', make: (app) => app.takePin('bob', garden, clock), see: async (app) => Object.keys((await app.pinsOf(session()!.id)) ?? {}), seen: [garden], undo: (app) => app.unpinSite(garden) },
  { name: 'feed-filter', make: (app) => app.setMyContentOnly(true), see: (app) => app.getMyContentOnly(), seen: true },
  { name: 'tour', make: (app) => app.tourDone.set(true), see: (app) => app.tourDone.get(), seen: true },
  { name: 'chats-read', make: (app) => app.chatReads.set((r) => ({ ...r, lobby: 500 })), see: (app) => app.chatReads.get().lobby ?? null, seen: 500 },
  { name: 'notices-read', make: () => { table('notifications').set('wallet-tip:1', notice('wallet-tip:1')); }, see: async (app) => [...(await app.readNoticesOf(session()!.id)).keys()], seen: ['wallet-tip:1'] },
  {
    name: 'profile',
    make: (app) => app.saveOwnProfile(session()!, { displayName: 'Bobby', bio: 'hello', location: '', website: '', github: '', twitter: '', avatarRef: 'pic', bannerRef: '' }),
    see: async (app) => (await app.ownProfileOf(session()!.id))?.bio ?? null,
    seen: 'hello',
  },
];

describe.each(EVERY)('$name', ({ make, see, seen, undo }) => {
  it('comes to the other device, stays the same there, and fills a wiped browser', async () => {
    const none = await on(b, see);
    expect(none).not.toEqual(seen);
    await on(a, make);
    await settle();
    expect(await on(b, see)).toEqual(seen);
    const before = await look(a);
    tick();
    expect(await look(a)).toEqual(before);
    // Wiped: it must neither empty the other device nor stay empty.
    a = await browser();
    await settle();
    expect(await on(b, see)).toEqual(seen);
    expect(await on(a, see)).toEqual(seen);
  });

  it('keeps two accounts in one browser apart', async () => {
    await on(a, make);
    await settle();
    await signIn(b, 'ann');
    expect(await on(b, see)).not.toEqual(seen);
    await signIn(a, 'ann');
    await settle('ann');
    expect((await look(a, 'ann')).filter((r) => r.value !== undefined)).toEqual([]);
    expect((await look(b, 'ann')).filter((r) => r.value !== undefined)).toEqual([]);
    await signIn(b, 'bob');
    expect(await on(b, see)).toEqual(seen);
  });

  if (undo) it('taken away on one device goes on the other, and a device that was away does not bring it back', async () => {
    await on(a, make);
    await settle();
    const old = await look(a);
    tick();
    await on(b, undo);
    await settle();
    expect(await on(a, see)).toEqual([]);
    await on(b, (app) => app.acceptAccountRecords('bob', JSON.parse(JSON.stringify(old)), kindsOf(app)));
    expect(await on(b, see)).toEqual([]);
    tick();
    await on(a, make);
    await settle();
    expect(await on(b, see)).toEqual(seen);
  });
});

describe('follows', () => {
  it('followed on both devices stay one row on each, whatever its id', async () => {
    await on(a, (app) => app.entangle('bob', 'kim', 'Kim'));
    tick();
    await on(b, (app) => app.entangle('bob', 'kim', 'Kimmy'));
    await settle();
    for (const d of [a, b]) expect(await on(d, () => [...table('entanglements').values()].length)).toBe(1);
    expect(await heard('entanglements-updated', async () => { await on(a, (app) => app.detangle('bob', 'kim')); await carry(a, b); })).toBe(2);
    expect(await on(b, (app) => app.getFollowerIds('kim'))).toEqual([]);
  });
});

describe('the own profile', () => {
  const edit = (app: App, over: Partial<Parameters<App['saveOwnProfile']>[1]>, opened = session()!) => app.saveOwnProfile(opened, {
    displayName: opened.displayName ?? opened.username, bio: opened.profile?.bio ?? '', location: opened.profile?.location ?? '', website: opened.profile?.website ?? '',
    github: opened.profile?.links?.github ?? '', twitter: opened.profile?.links?.twitter ?? '', avatarRef: opened.profile?.avatarRef ?? '', bannerRef: opened.profile?.bannerRef ?? '', ...over,
  });

  it('takes the newest edit, a removed picture included, into the row and the session, and tells the screens', async () => {
    await on(a, (app) => edit(app, { displayName: 'Bobby', avatarRef: 'pic-1' }));
    expect(await heard('profile-updated', settle)).toBe(1);
    tick();
    await on(b, (app) => edit(app, { avatarRef: '', bio: 'new' }));
    await settle();
    expect(await on(a, () => [session()!.displayName, session()!.profile?.avatarRef, session()!.profile?.bio])).toEqual(['Bobby', undefined, 'new']);
    expect(await on(a, () => (table('users').get('bob') as User).profile?.bio)).toBe('new');
  });

  it('never carries the key, its reference or anything but the listed fields', async () => {
    await on(a, (app) => edit(app, { bio: 'x' }));
    await on(b, () => { table('users').set('bob', { ...member('bob'), wrappedKeyRef: 'ref-on-b', credits: 7 }); });
    const [record] = (await look(a)).filter((r) => r.kind === 'profile');
    expect(Object.keys(record.value as object).sort()).toEqual(['avatarRef', 'bannerRef', 'bio', 'displayName', 'editedAt', 'github', 'location', 'twitter', 'website']);
    await settle();
    expect(await on(b, () => table('users').get('bob'))).toMatchObject({ publicKey: 'pk-bob', wrappedKeyRef: 'ref-on-b', credits: 7, profile: { bio: 'x' } });
  });

  it('keeps what the other device changed while the editor was open here', async () => {
    const opened = await on(a, () => session()!);
    await on(b, (app) => edit(app, { avatarRef: 'pic-2' }));
    await settle();
    tick();
    await on(a, (app) => edit(app, { bio: 'mine' }, opened));
    await settle();
    for (const d of [a, b]) expect(await on(d, () => [session()!.profile?.avatarRef, session()!.profile?.bio])).toEqual(['pic-2', 'mine']);
  });

  it('an old post or an old backup does not beat a newer edit', async () => {
    await on(a, (app) => edit(app, { avatarRef: 'old' }));
    const backup = await on(a, () => structuredClone(table('users').get('bob')));
    await settle();
    tick();
    await on(a, (app) => edit(app, { avatarRef: 'new' }));
    await settle();
    // Edited: a post has no say.
    expect(await on(b, (app) => app.filledFromPosts(table('users').get('bob') as User, { avatarRef: 'old' }))).toBeNull();
    tick();
    await on(b, () => { table('users').set('bob', backup); });
    await settle();
    for (const d of [a, b]) expect(await on(d, async (app) => (await app.ownProfileOf('bob'))?.avatarRef)).toBe('new');
  });

  it('a picture filled in from posts on a new device is not an edit', async () => {
    await on(a, () => { table('users').set('bob', { ...member('bob'), profile: { avatarRef: 'legacy', bio: 'from before' } }); });
    await on(b, (app) => {
      const filled = app.filledFromPosts(table('users').get('bob') as User, { avatarRef: 'ancient' });
      expect(filled?.profile?.avatarRef).toBe('ancient');
      table('users').set('bob', filled);
    });
    expect((await look(b)).filter((r) => r.kind === 'profile')).toEqual([]);
    await settle();
    for (const d of [a, b]) expect(await on(d, async (app) => (await app.ownProfileOf('bob'))?.avatarRef)).toBe('legacy');
  });

  it('two profiles from before edits had a time lose nothing', async () => {
    await on(a, () => { table('users').set('bob', { ...member('bob'), profile: { bio: 'from a' } }); });
    await on(b, () => { table('users').set('bob', { ...member('bob'), profile: { location: 'from b' } }); });
    await settle();
    for (const d of [a, b]) expect(await on(d, async (app) => app.ownProfileOf('bob'))).toMatchObject({ bio: 'from a', location: 'from b' });
  });
});

describe('mutes and blocked nodes', () => {
  it('of a device alone stay where they were made', async () => {
    await on(a, (app) => { app.mutePeer({ peerId: 'peer-x', username: 'x' }); app.recordBlockedNode('peer-y'); app.noteNodeBlock('peer-y', []); });
    await settle();
    expect(await on(b, (app) => app.listMutedPeers())).toEqual([]);
    expect(await on(b, (app) => app.listBlockedNodeContent())).toEqual([]);
    expect(await on(a, (app) => app.isPeerMuted('peer-x'))).toBe(true);
    // The account behind it is learned: now it is about somebody.
    await on(a, (app) => app.recordBlockedNode('peer-y', ['kim']));
    await settle();
    expect(await on(b, (app) => app.isAuthorBlocked('kim'))).toBe(true);
  });

  it('muting one device alone leaves the other mutes', async () => {
    await on(a, (app) => {
      app.mutePeer({ userId: 'kim', username: 'Kim' });
      app.mutePeer({ peerId: 'peer-x', username: 'x' });
      app.mutePeer({ peerId: 'peer-z', username: 'z' });
      expect(app.listMutedPeers()).toHaveLength(3);
    });
  });

  it('are in force on the other device, and never against the account itself', async () => {
    const block = (app: App) => { app.recordBlockedNode('peer-k', ['kim']); app.noteNodeBlock('peer-k', ['kim']); };
    await on(a, (app) => { block(app); app.recordBlockedNode('peer-own', ['bob']); app.noteNodeBlock('peer-own', ['bob']); });
    expect(await heard('account-node-blocks', settle)).toBe(1);
    expect(await on(b, (app) => [app.isAuthorBlocked('kim'), app.isAuthorBlocked('bob')])).toEqual([true, false]);
    expect(await on(b, (app) => app.loadBlocklistFromStorage().map((e) => [e.peerId, e.direction]))).toEqual([['peer-k', 'all']]);
    await on(a, (app) => { app.forgetBlockedNode('peer-k'); app.dropNodeBlock('peer-k'); });
    await settle();
    expect(await on(b, (app) => [app.isAuthorBlocked('kim'), app.loadBlocklistFromStorage()])).toEqual([false, []]);
  });

  it('lifted here by another account, a block comes back when its maker signs in', async () => {
    await on(a, (app) => { app.recordBlockedNode('peer-k', ['kim']); app.noteNodeBlock('peer-k', ['kim']); });
    await signIn(a, 'ann');
    await on(a, (app) => { app.forgetBlockedNode('peer-k'); app.dropNodeBlock('peer-k'); });
    await signIn(a, 'bob');
    await on(a, (app) => app.applyNodeBlocks('bob'));
    expect(await on(a, (app) => app.isAuthorBlocked('kim'))).toBe(true);
  });
});

describe('the Brain', () => {
  it('a new device going in with what was offered does not change the shape everywhere, and an open scene follows', async () => {
    await on(b, (app) => app.saveHubPrefs({ avatarId: 'rabbit', infinityVoice: true, audioInputId: 'mic-b' }));
    await on(a, (app) => { app.saveHubPrefs({ avatarId: 'cat', infinityChatMode: 'text', infinityVoice: false, audioInputId: 'mic-a', guestInfinityChatMode: 'off' }); });
    const shapes: string[] = [];
    const off = b.app.subscribeAvatarChange((id) => shapes.push(id));
    await settle();
    off();
    expect(shapes).toEqual(['cat']);
    expect(await on(b, (app) => app.loadHubPrefs())).toEqual({ avatarId: 'cat', infinityChatMode: 'text', infinityVoice: false, audioInputId: 'mic-b' });
    tick();
    await on(b, (app) => app.saveHubPrefs({ infinityChatMode: 'off' }));
    await settle();
    expect(await on(a, (app) => app.loadHubPrefs().infinityChatMode)).toBe('off');
  });

  it('one figure logged on both devices keeps the earliest and latest night and the larger count', async () => {
    await on(a, (app) => { app.logFind('cat', 3); app.logFind('cat', 9); });
    await on(b, (app) => { for (const night of [5, 6, 7]) app.logFind('cat', night); });
    await settle();
    for (const d of [a, b]) expect(await on(d, (app) => app.getStarHunt().log)).toEqual({ cat: { firstNight: 3, lastNight: 9, count: 3 } });
  });

  it('species are added up, and one that made room here is not deleted there', async () => {
    const seen = (app: App, id: number, at: number) => app.recordDiscovery(id, { swatch: '#aabbcc', rooted: false, elements: [0, 1, 0, 0, 0, 0] }, at);
    await on(a, (app) => { seen(app, 1, 50); seen(app, 2, 60); });
    await on(b, (app) => { seen(app, 2, 40); seen(app, 3, 70); });
    await settle();
    for (const d of [a, b]) expect(await on(d, (app) => app.listDiscoveries().map((s) => [s.speciesId, s.discoveredAt]))).toEqual([[3, 70], [1, 50], [2, 40]]);
    await on(a, (app) => { for (let i = 0; i < app.MAX_DISCOVERIES; i++) seen(app, 100 + i, 1_000 + i); });
    const sent = await look(a);
    expect(sent.filter((r) => r.kind === 'species' && r.look === null)).toEqual([]);
    expect(sent.filter((r) => r.kind === 'species')).toHaveLength(a.app.MAX_DISCOVERIES);
  });
});

describe('sites, the feed, the tour, chats and notices', () => {
  it('a pin on a site not known yet waits for it', async () => {
    await on(a, (app) => app.takePin('bob', garden, clock));
    await settle();
    expect(await on(b, async (app) => [app.isPinned(garden), await app.listPinned()])).toEqual([true, []]);
  });

  it('screens are told when the filter, the tour or a read chat changes elsewhere', async () => {
    await on(a, (app) => { app.setMyContentOnly(true); app.tourProgress.set({ current: 'mesh', completed: ['welcome'], dismissed: true }); app.chatReads.set({ lobby: 900 }); });
    await on(b, (app) => app.chatReads.set({ lobby: 300, other: 20 }));
    const read = vi.fn();
    const off = b.app.chatReads.subscribe(read);
    expect(await heard('network-content-toggle', () => carry(a, b))).toBeGreaterThan(0);
    off();
    expect(read).toHaveBeenCalled();
    await settle();
    expect(await on(b, (app) => [app.tourProgress.get()?.dismissed, app.tourDone.get()])).toEqual([true, false]);
    for (const d of [a, b]) expect(await on(d, (app) => app.chatReads.get())).toEqual({ lobby: 900, other: 20 });
  });

  it('a tour under way on one device does not reopen one that is over', async () => {
    await on(a, (app) => app.tourDone.set(true));
    await on(b, (app) => app.tourProgress.set({ current: 'mesh', completed: ['welcome'], dismissed: false }));
    await settle();
    for (const d of [a, b]) expect(await on(d, (app) => app.tourDone.get())).toBe(true);
  });

  it('a notice read before it comes in here is not new, and only notices with a shared id count', async () => {
    const [random, update] = ['00000001-0000-4000-8000-000000000000', 'app-update:bob:r9'];
    await on(a, () => { for (const id of ['wallet-tip:1', random, update]) table('notifications').set(id, notice(id)); });
    await on(b, () => { for (const id of [random, update]) table('notifications').set(id, { ...notice(id), read: false }); });
    await settle();
    expect(await on(b, (app) => app.isReadElsewhere('wallet-tip:1'))).toBe(true);
    expect(await on(b, () => [random, update].map((id) => (table('notifications').get(id) as Notification).read))).toEqual([false, false]);
    // Two months on it is forgotten on both, without either deleting it on the other.
    tick(61 * 24 * 60 * 60 * 1000);
    await settle();
    expect((await look(a)).filter((r) => r.kind === 'notices-read')).toEqual([]);
    expect((await look(b)).filter((r) => r.kind === 'notices-read')).toEqual([]);
  });
});

describe('what the browser kept for everybody', () => {
  it('goes to the member who signs in, once; a guest starts and stays with their own', async () => {
    const d = await browser(null);
    d.local = {
      'brain:muted-peers:v1': JSON.stringify([{ userId: 'kim', username: 'Kim', mutedAt: 5 }]),
      'swarm-virtual-hub-prefs': JSON.stringify({ avatarId: 'cat', infinityChatMode: 'text', audioInputId: 'mic', guestInfinityChatMode: 'off' }),
      'brain.starHunt.v1': JSON.stringify({ log: { cat: { firstNight: 1, lastNight: 1, count: 1 } } }),
      'brain-species-found-v1': JSON.stringify([{ speciesId: 5, swatch: '#aabbcc', rooted: true, elements: [1, 0, 0, 0, 0, 0], discoveredAt: 9 }]),
      'feed.myContentOnly': 'true',
      flux_walkthrough_done: 'true',
      'swarm-chat-last-read:lobby': '77',
      'swarm:blocked-node-content:v1': JSON.stringify([{ peerId: 'peer-k', userIds: ['kim'], blockedAt: 5 }]),
    };
    const all = (app: App) => [
      app.listMutedPeers().length, app.loadHubPrefs().avatarId, Object.keys(app.getStarHunt().log).length, app.listDiscoveries().length,
      app.getMyContentOnly(), app.tourDone.get(), app.chatReads.get().lobby ?? 0,
    ];
    const FULL = [1, 'cat', 1, 1, true, true, 77];
    const EMPTY = [0, 'rabbit', 0, 0, false, false, 0];
    expect(await on(d, all)).toEqual(FULL);
    await signIn(d, 'bob');
    expect(await on(d, all)).toEqual(FULL);
    expect(await on(d, (app) => [app.loadHubPrefs().audioInputId, app.nodeBlocksOf('bob')?.size])).toEqual(['mic', 1]);
    await signIn(d, 'ann');
    expect(await on(d, all)).toEqual(EMPTY);
    expect(await on(d, (app) => [app.loadHubPrefs().audioInputId, app.nodeBlocksOf('ann')])).toEqual(['mic', null]);
    await signIn(d, null);
    expect(await on(d, all)).toEqual(EMPTY);
    await on(d, () => { localStorage.setItem('me', JSON.stringify({ ...member('g'), _guest: true })); window.dispatchEvent(new Event('user-login')); });
    await on(d, (app) => { app.setActiveAvatarId('dragon'); app.logFind('ship', 2); });
    expect(await on(d, (app) => [app.loadHubPrefs().avatarId, app.loadHubPrefs().guestInfinityChatMode])).toEqual(['dragon', 'off']);
    await signIn(d, 'bob');
    expect(await on(d, all)).toEqual(FULL);
  });
});
