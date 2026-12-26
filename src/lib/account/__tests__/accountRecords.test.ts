import { beforeEach, describe, expect, it, vi } from 'vitest';

// Two browsers in one process: each has its own database and its own localStorage.
interface Device { db: Map<string, Map<string, unknown>>; local: Record<string, string> }
let here: Device;
const table = (name: string) => {
  if (!here.db.has(name)) here.db.set(name, new Map());
  return here.db.get(name)!;
};
vi.mock('@/lib/store', () => ({
  get: async (s: string, k: string) => structuredClone(table(s).get(k)),
  getAll: async (s: string) => structuredClone([...table(s).values()]),
  getAllByIndex: async (s: string, _i: string, user: string) => structuredClone([...table(s).values()].filter((r) => (r as { userId: string }).userId === user)),
  put: async (s: string, v: { id?: string; postId?: string; k?: string }) => { table(s).set((v.id ?? v.k ?? v.postId)!, structuredClone(v)); },
  remove: async (s: string, k: string) => { table(s).delete(k); },
  openDB: async () => ({ transaction: (s: string) => ({ objectStore: () => ({ index: () => ({ get: (key: string) => {
    const req: { result?: unknown; onsuccess?: () => void } = {};
    const found = [...table(s).values()].find((r) => (r as { userAchievementKey: string }).userAchievementKey === key);
    queueMicrotask(() => { req.result = found; req.onsuccess?.(); });
    return req;
  } }) }) }) }),
}));
let clock = Date.parse('2026-12-27T00:00:00.000Z');
vi.mock('@/lib/time/networkClock', () => ({ networkNow: () => clock }));
let signedIn = 'bob';
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => ({ id: signedIn }) }));

import { markAchievementUnlocked, saveAchievementProgressRecord } from '@/lib/achievementsStore';
import { addCustomToken, listCustomTokens, removeCustomToken } from '@/lib/blockchain/deposits/customTokens';
import { _resetLifeForTest, bindLifeUser, getLife, onLifeDeath, takeLife, tickLife } from '@/lib/brain/life/lifeStore';
import { blockUser, createConnection, disconnectUsers, getBlockedUserIds, getUserConnections, unblockUser } from '@/lib/connections';
import { getHiddenPostIds, hidePostForUser, unhidePostForUser } from '@/lib/hiddenPosts';
import { isPostFavorited, setPostFavorited } from '@/lib/p2p/contentLifecycle';
import { createTask, deleteTask, getTasks, updateTask } from '@/lib/tasks';
import { acceptAccountRecords, accountRecords } from '../accountRecords';

const TOKENS = 'swarm-custom-tokens:';
let a: Device;
let b: Device;
const on = async <T>(d: Device, work: () => Promise<T>): Promise<T> => {
  here = d;
  localStorage.clear();
  for (const [k, v] of Object.entries(d.local)) localStorage.setItem(k, v);
  try { return await work(); } finally {
    d.local = Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)!]));
    // Imported tokens are written to the database unawaited: see them there before another device's turn.
    for (const [k, v] of Object.entries(d.local)) {
      if (k.startsWith(TOKENS)) await vi.waitFor(() => expect((table('meta').get(k) as { v?: unknown } | undefined)?.v).toEqual(JSON.parse(v)));
    }
  }
};
const carry = async (from: Device, to: Device, who = 'bob') => {
  clock += 1_000;
  const sent = JSON.parse(JSON.stringify(await on(from, () => accountRecords(who))));
  return on(to, () => acceptAccountRecords(who, sent));
};
/** Both ways, until neither has anything new. */
const settle = async () => {
  for (let i = 0; i < 6; i++) {
    const moved = [await carry(a, b), await carry(b, a)];
    if (!moved.includes(true)) return;
  }
  throw new Error('never settled');
};
const task = (title: string, createdBy = 'bob') => createTask({ title, status: 'backlog', tags: [], attachments: [], createdBy });
const titles = async (d: Device) => (await on(d, () => getTasks())).map((t) => t.title).sort();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: clock });
  a = { db: new Map(), local: {} };
  b = { db: new Map(), local: {} };
  _resetLifeForTest();
});

describe('small records on two devices', () => {
  it('brings each what the other has, and settles', async () => {
    await on(a, () => task('from a'));
    await on(b, () => task('from b'));
    await settle();
    expect(await titles(a)).toEqual(['from a', 'from b']);
    expect(await titles(b)).toEqual(['from a', 'from b']);
    const before = await on(a, () => accountRecords('bob'));
    expect(await on(a, () => accountRecords('bob'))).toEqual(before);
  });

  it('takes the newest edit, and a deletion is not undone by a device that was away', async () => {
    const [kept, dropped] = [await on(a, () => task('one')), await on(a, () => task('two'))];
    await settle();
    vi.setSystemTime(clock += 5_000);
    await on(b, () => updateTask(kept.id, { title: 'one, on b' }));
    await on(a, () => deleteTask(dropped.id));
    await settle();
    expect(await titles(a)).toEqual(['one, on b']);
    expect(await titles(b)).toEqual(['one, on b']);
  });

  it('fills a wiped browser again instead of emptying the other', async () => {
    await on(a, async () => { await task('one'); addCustomToken('bob', { address: `0x${'a'.repeat(40)}`, symbol: 'ABC', decimals: 12 }); });
    await settle();
    b = { db: new Map(), local: {} };
    // And one whose localStorage alone was cleared.
    a.local = {};
    await settle();
    expect(await titles(a)).toEqual(['one']);
    expect(await titles(b)).toEqual(['one']);
    await on(b, async () => { addCustomToken('bob', { address: `0x${'b'.repeat(40)}`, symbol: 'DEF', decimals: 12 }); });
    a.local = {};
    await settle();
    expect(await on(a, async () => listCustomTokens('bob').map((t) => t.symbol))).toEqual(['DEF']);
  });

  it('leaves the records of another account in the same browser alone', async () => {
    await on(a, async () => { await task('ann', 'ann'); await blockUser('ann', 'x'); });
    await settle();
    expect(await titles(b)).toEqual([]);
    expect(await on(b, () => getBlockedUserIds('ann'))).toEqual([]);
  });

  it('remembers a deletion of something it never held', async () => {
    const row = { id: 't', title: 'x', createdBy: 'bob', updatedAt: '' };
    await on(b, () => acceptAccountRecords('bob', [{ kind: 'tasks', id: 't', at: clock }]));
    await on(b, () => acceptAccountRecords('bob', [{ kind: 'tasks', id: 't', at: clock - 100, value: row }]));
    expect(await titles(b)).toEqual([]);
  });

  it('refuses what is not a record of this account, and dates far ahead', async () => {
    const row = { id: 't', title: 'x', createdBy: 'ann', updatedAt: '' };
    expect(await on(a, () => acceptAccountRecords('bob', [
      { kind: 'tasks', id: 't', at: clock, value: row },
      { kind: 'tasks', id: 'u', at: clock + 1e9, value: { ...row, id: 'u', createdBy: 'bob' } },
      { kind: 'nope', id: 't', at: 1, value: 1 }, null, 'x',
    ]))).toBe(false);
  });
});

describe('each kind of record', () => {
  it('friends and blocks', async () => {
    await on(a, async () => { await createConnection('bob', 'kim', 'Kim', 'peer-1'); await blockUser('bob', 'troll'); });
    await on(b, () => createConnection('bob', 'troll', 'Troll', 'peer-2'));
    await settle();
    expect(await on(b, async () => (await getUserConnections('bob')).map((c) => [c.connectedUserId, c.peerId]))).toEqual([['kim', undefined]]);
    expect(await on(b, () => getBlockedUserIds('bob'))).toEqual(['troll']);
    await on(b, () => unblockUser('bob', 'troll'));
    await settle();
    expect(await on(a, () => getBlockedUserIds('bob'))).toEqual([]);
  });

  it('favourites, hidden posts and imported tokens', async () => {
    const address = `0x${'c'.repeat(40)}`;
    await on(a, async () => {
      await setPostFavorited('p1', true);
      await hidePostForUser('bob', 'p2');
      addCustomToken('bob', { address, symbol: 'ABC', decimals: 12 });
    });
    await settle();
    expect(await on(b, () => isPostFavorited('p1'))).toBe(true);
    expect(await on(b, () => getHiddenPostIds('bob'))).toEqual(['p2']);
    expect(await on(b, async () => listCustomTokens('bob').length)).toBe(1);
    await on(b, async () => { await setPostFavorited('p1', false); await unhidePostForUser('bob', 'p2'); removeCustomToken('bob', address); });
    await settle();
    expect(await on(a, () => isPostFavorited('p1'))).toBe(false);
    expect(await on(a, () => getHiddenPostIds('bob'))).toEqual([]);
    expect(await on(a, async () => listCustomTokens('bob').length)).toBe(0);
  });

  it('a favourite of one account stays when another in the browser has the same one', async () => {
    await on(a, () => setPostFavorited('p1', true));
    await settle();
    signedIn = 'ann';
    await on(a, () => setPostFavorited('p1', true));
    signedIn = 'bob';
    await settle();
    expect(await on(b, () => isPostFavorited('p1'))).toBe(true);
    signedIn = 'ann';
    await on(a, () => setPostFavorited('p1', false));
    expect(await on(a, () => isPostFavorited('p1'))).toBe(false);
    signedIn = 'bob';
    expect(await on(a, () => isPostFavorited('p1'))).toBe(true);
  });

  it('one favourite of two accounts keeps a date for each, and settles', async () => {
    for (const d of [a, b]) for (const who of ['ann', 'bob']) {
      signedIn = who;
      vi.setSystemTime(clock += 60_000);
      await on(d, () => setPostFavorited('p1', true));
    }
    await settle();
    signedIn = 'ann';
    expect(await on(b, () => isPostFavorited('p1'))).toBe(true);
    signedIn = 'bob';
    await settle();
  });

  it('a friendship held under the other member, when both use the browser', async () => {
    await on(a, async () => { await createConnection('ann', 'bob', 'Bob'); await createConnection('bob', 'ann'); });
    await settle();
    expect(await on(b, async () => (await getUserConnections('bob')).map((c) => [c.connectedUserId, c.connectedUserName]))).toEqual([['ann', undefined]]);
    vi.setSystemTime(clock += 60_000);
    await on(b, () => disconnectUsers('bob', 'ann'));
    await settle();
    expect(await on(a, () => getUserConnections('bob'))).toEqual([]);
  });

  it('an achievement reached stays reached', async () => {
    await on(a, () => markAchievementUnlocked({ id: 'x1', userId: 'bob', achievementId: 'first' }));
    vi.setSystemTime(clock += 60_000);
    await on(b, () => saveAchievementProgressRecord({ id: 'x2', userId: 'bob', achievementId: 'first', unlocked: false, progress: 0.5, lastUpdated: new Date().toISOString() }));
    await settle();
    for (const d of [a, b]) {
      const rows = await on(d, async () => [...table('achievementProgress').values()] as { unlocked: boolean }[]);
      expect(rows.map((r) => r.unlocked)).toEqual([true]);
    }
  });

  it('life goes on from the device last played on, and keeps the distance swum', async () => {
    await on(a, async () => {
      bindLifeUser('bob');
      tickLife({ dt: 1, swimming: true, swimMetres: 40 });
      bindLifeUser(null);
    });
    b.local['brain-life-v1:bob'] = JSON.stringify({ v: 1, health: 60, hunger: 50, stamina: 50, ghost: false, swumM: 5, deaths: 0 });
    await settle();
    const lives = [a, b].map((d) => JSON.parse(d.local['brain-life-v1:bob']));
    expect(lives[0]).toEqual(lives[1]);
    expect(lives[0]).toMatchObject({ swumM: 40, deaths: 0 });
    expect(getLife().health).toBeGreaterThan(0);
  });

  it('a death on the other device is met here like any other', () => {
    bindLifeUser('bob');
    const died = vi.fn();
    const off = onLifeDeath(died);
    takeLife('bob', { v: 1, health: 0, hunger: 0, stamina: 0, ghost: true, swumM: 0, deaths: 1 });
    takeLife('bob', { v: 1, health: 0, hunger: 0, stamina: 0, ghost: true, swumM: 0, deaths: 1 });
    off();
    expect(died).toHaveBeenCalledTimes(1);
    expect(died.mock.calls[0][0]).toBe('elsewhere');
  });

  it('a new browser does not bring a ghost back', async () => {
    a.local['brain-life-v1:bob'] = JSON.stringify({ v: 1, health: 0, hunger: 0, stamina: 0, ghost: true, swumM: 9, deaths: 1 });
    await on(a, () => accountRecords('bob'));
    clock += 60_000;
    // Playing on the new one, so its life is the newer.
    const life = { v: 1, health: 1000, hunger: 900, stamina: 1000, ghost: false, swumM: 0, deaths: 0 };
    b.local['brain-life-v1:bob'] = JSON.stringify(life);
    await on(b, () => accountRecords('bob'));
    b.local['brain-life-v1:bob'] = JSON.stringify({ ...life, hunger: 890 });
    await settle();
    for (const d of [a, b]) expect(JSON.parse(d.local['brain-life-v1:bob'])).toMatchObject({ ghost: true, deaths: 1, swumM: 9 });
  });
});
