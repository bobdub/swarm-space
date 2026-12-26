import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreditBalance, CreditTransaction } from '@/types';

// Two browsers in one process: each has its own database and its own storage.
type Device = { id: string; db: Map<string, Map<string, unknown>>; bag: BagRows; bagRevision: number; tools: string[]; records: SentRecord[] };
let here: Device;
const table = (name: string) => {
  if (!here.db.has(name)) here.db.set(name, new Map());
  return here.db.get(name)!;
};
vi.mock('@/lib/store', () => ({
  get: async (s: string, k: string) => structuredClone(table(s).get(k)),
  getAll: async (s: string) => structuredClone([...table(s).values()]),
  put: async (s: string, v: { id?: string; userId?: string; k?: string }) => {
    table(s).set((s === 'creditBalances' ? v.userId : v.id ?? v.k)!, structuredClone(v));
  },
}));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => ({ id: 'bob' }) }));
vi.mock('@/lib/achievements', () => ({ evaluateAchievementEvent: async () => {}, notifyAchievements: async () => {} }));

import { awardAchievementCredits, awardTaskCredits, awardVaultCredits, deductCredits, getCreditBalance } from '@/lib/credits';
import { handleMeshCreditTransfer } from '@/components/CreditEventListener';
import { bagTotals, mergeBagRows, readBagRows, rowsFromCounts, tallyBag, type BagRows } from '@/lib/remix/bagRows';
import { acceptCreditState, creditStateFor, entriesTotal } from '../creditAccount';
import type { SentRecord } from '../accountRecords';
import { AccountMirror, type AccountData, type AccountMesh } from '../accountMirror';

const device = (id: string): Device => ({ id, db: new Map(), bag: {}, bagRevision: 0, tools: [], records: [] });
let a: Device;
let b: Device;
const on = async <T>(d: Device, work: () => Promise<T>): Promise<T> => {
  const before = here;
  here = d;
  try { return await work(); } finally { here = before; }
};
const balance = (d: Device, who = 'bob') => on(d, () => getCreditBalance(who));
const carry = async (from: Device, to: Device) => {
  const { rows, entries } = structuredClone(await on(from, () => creditStateFor('bob')));
  return on(to, () => acceptCreditState('bob', { rows, entries }));
};
const start = (d: Device, held: number) => on(d, async () => {
  table('creditBalances').set('bob', { userId: 'bob', balance: held, totalEarned: held, totalSpent: 0, totalBurned: 0, lastUpdated: '' } satisfies CreditBalance);
});
const gift = (id: string, amount: number): CreditTransaction =>
  ({ id, fromUserId: 'friend', toUserId: 'bob', amount, type: 'transfer', createdAt: '2026-12-26T00:00:00.000Z' });

beforeEach(() => {
  localStorage.clear();
  a = device('a');
  b = device('b');
  here = a;
  (window as { __p2pStatus?: string }).__p2pStatus = 'online';
});

describe('one Credits balance on two devices', () => {
  it('adds up what each device earned and spent, and settles', async () => {
    await start(a, 74.2);
    await on(b, () => awardVaultCredits('bob', 20, 'sold SWARM'));
    await carry(a, b);
    await carry(b, a);
    expect(await balance(a)).toBe(94.2);
    expect(await balance(b)).toBe(94.2);
    await on(b, () => deductCredits('bob', 90, 'a tool'));
    await carry(b, a);
    expect(await balance(a)).toBe(4.2);
    expect(await carry(a, b)).toBe(false);
    expect(await carry(b, a)).toBe(false);
  });

  it('counts a transfer both devices received once', async () => {
    for (const d of [a, b]) await on(d, () => handleMeshCreditTransfer(gift('g1', 50), false));
    await carry(a, b);
    await carry(b, a);
    expect([await balance(a), await balance(b)]).toEqual([50, 50]);
    // And when the mirror brought it before the mesh did.
    await on(a, () => handleMeshCreditTransfer(gift('g2', 5), false));
    await carry(a, b);
    await on(b, () => handleMeshCreditTransfer(gift('g2', 5), false));
    expect(await balance(b)).toBe(55);
  });

  it('remembers Credits spent on both devices while apart, and repays them first', async () => {
    for (const d of [a, b]) await on(d, () => handleMeshCreditTransfer(gift('g1', 50), false));
    for (const d of [a, b]) await on(d, () => deductCredits('bob', 45, 'a tool'));
    await carry(a, b);
    await carry(b, a);
    expect([await balance(a), await balance(b)]).toEqual([0, 0]);
    await on(a, () => handleMeshCreditTransfer(gift('g2', 60), false));
    await carry(a, b);
    // 50 + 60 came in, 90 went out.
    expect([await balance(a), await balance(b)]).toEqual([20, 20]);
  });

  it('pays an achievement once per account', async () => {
    const won = { userId: 'bob', amount: 1, achievementId: 'first-post', achievementSlug: 's', achievementTitle: 't', skipAchievementEvent: true };
    await on(a, () => awardAchievementCredits(won));
    await carry(a, b);
    await on(b, () => awardAchievementCredits(won));
    expect(await balance(b)).toBe(1);
    const old = (id: string): CreditTransaction => ({ ...gift(id, 1), fromUserId: 'system', type: 'achievement_reward', meta: { achievementId: 'x' } });
    expect(entriesTotal('bob', [old('1'), old('2')])).toBe(1);
  });

  it('pays once when the mirror brings a reward while it is being paid here', async () => {
    const won = { userId: 'bob', amount: 1, achievementId: 'first-post', achievementSlug: 's', achievementTitle: 't', skipAchievementEvent: true };
    await on(a, async () => { await awardAchievementCredits(won); await awardTaskCredits('bob', 10, 'day', 'x'); });
    const sent = structuredClone(await on(a, () => creditStateFor('bob')));
    await on(b, () => Promise.all([
      awardAchievementCredits(won), awardTaskCredits('bob', 10, 'day', 'x'), acceptCreditState('bob', sent),
    ]));
    expect(await balance(b)).toBe(11);
    await carry(b, a);
    expect(await balance(a)).toBe(11);
  });

  it('gives a device that lost its records everything back', async () => {
    await start(a, 30);
    await start(b, 12);
    await carry(a, b);
    await carry(b, a);
    b.db.clear();
    await on(b, () => awardVaultCredits('bob', 3, 'sold SWARM'));
    await carry(a, b);
    expect(await balance(b)).toBe(45);
    await carry(b, a);
    expect(await balance(a)).toBe(45);
  });

  it('keeps two accounts that share a browser apart', async () => {
    const paid = { ...gift('p1', 10), fromUserId: 'bob', toUserId: 'ann' };
    // Bob's transfer to Ann reaches this browser through his mirror first, then she signs in here.
    await on(b, () => acceptCreditState('bob', { rows: {}, entries: [paid] }));
    await on(a, () => acceptCreditState('ann', { rows: {}, entries: [paid] }));
    expect([await balance(a, 'ann'), await balance(b, 'ann')]).toEqual([10, 0]);
    const swap = async (from: Device, to: Device) => {
      const sent = await on(from, () => creditStateFor('ann'));
      expect(sent.entries.every((tx) => !('countedFor' in tx))).toBe(true);
      await on(to, () => acceptCreditState('ann', structuredClone(sent)));
    };
    await swap(b, a);
    await swap(a, b);
    await swap(b, a);
    expect([await balance(a, 'ann'), await balance(b, 'ann')]).toEqual([10, 10]);
    expect(await on(b, async () => (await creditStateFor('bob')).entries.length)).toBe(1);
  });

  it('refuses entries that are not this account’s', async () => {
    await on(a, () => acceptCreditState('bob', {
      rows: { x: { v: Infinity, rev: 1 }, y: { v: 5, rev: 0 } },
      entries: [{ ...gift('n', 9), toUserId: 'someone' }, gift('m', -4), null],
    }));
    expect(await balance(a)).toBe(0);
  });
});

it('takes Credits away at once when they are spent offline', async () => {
  await start(a, 50);
  (window as { __p2pStatus?: string }).__p2pStatus = 'offline';
  await deductCredits('bob', 45, 'a tool');
  await expect(deductCredits('bob', 45, 'the same again')).rejects.toThrow('Insufficient');
  expect(await balance(a)).toBe(5);
});

describe('supplies counted by device', () => {
  it('joins in any order, counting the starting supplies once', () => {
    const one = rowsFromCounts({ H: 24, O: 12, C: 92, N: 4, 'good:honey': 7 }, 'a');
    const two = rowsFromCounts({ H: 20, O: 12, C: 12, N: 4, Si: 6 }, 'b');
    const x = structuredClone(one); mergeBagRows(x, two); mergeBagRows(x, two);
    const y = structuredClone(two); mergeBagRows(y, one);
    const held = (r: BagRows) => Object.fromEntries([...bagTotals(r)].filter(([, n]) => n !== 0).sort());
    expect(held(x)).toEqual(held(y));
    expect(held(x)).toEqual({ H: 20, O: 12, C: 92, N: 4, Si: 6, 'good:honey': 7 });
  });

  it('leaves out rows that make no sense', () => {
    expect(readBagRows({ a: { C: [1, 2], H: [-1, 0], O: 'x', N: [NaN, 0] }, b: null })).toEqual({ a: { C: [1, 2] } });
  });
});

describe('the two devices talking', () => {
  const data = (d: Device): AccountData => ({
    credits: (u) => on(d, () => creditStateFor(u)),
    acceptCredits: (u, s) => on(d, () => acceptCreditState(u, s)),
    bag: () => ({ rows: structuredClone(d.bag), revision: d.bagRevision }),
    acceptBag: async (_u, sent) => { const c = mergeBagRows(d.bag, readBagRows(sent)); if (c) d.bagRevision += 1; return c; },
    tools: () => d.tools,
    acceptTools: (_u, ids) => { d.tools = [...new Set([...d.tools, ...ids])]; },
    records: async () => structuredClone(d.records),
    acceptRecords: async (_u, raw) => { d.records.push(...(raw as SentRecord[]).filter((r) => !d.records.some((h) => h.id === r.id))); return true; },
  });
  /** Two meshes joined by a wire that delivers when told to. */
  const wire = (proven: string | undefined) => {
    const handlers = new Map<string, (peerId: string, payload: unknown) => void>();
    const post: (() => void)[] = [];
    const sent: unknown[] = [];
    const mesh = (self: string, other: string): AccountMesh => ({
      send: async (_c, _p, payload) => { sent.push(payload); post.push(() => handlers.get(other)?.(self, structuredClone(payload))); return true; },
      onMessage: (_c, h) => { handlers.set(self, h); return () => handlers.delete(self); },
      getConnectedPeerIds: () => [other],
      provenUserId: () => proven,
    });
    return { mesh, sent, post };
  };

  it('ends with both holding the same, then falls quiet', async () => {
    await start(a, 40);
    await start(b, 2);
    tallyBag(a.bag, 'a', 'C', 80);
    tallyBag(b.bag, 'b', 'good:honey', 3);
    a.tools = ['fishing_rod'];
    a.records = [{ kind: 'tasks', id: 't1', at: 5, look: 'x', value: { id: 't1' } }];
    b.records = [{ kind: 'tasks', id: 't2', at: 6, look: null }];
    const { mesh, sent, post } = wire('bob');
    let clock = 0;
    const now = () => (clock += 5_000);
    const ma = new AccountMirror(mesh('A', 'B'), () => 'bob', data(a), now);
    const mb = new AccountMirror(mesh('B', 'A'), () => 'bob', data(b), now);
    mesh('A', 'B').onMessage('', (p, m) => { waits.push(ma.receive(p, m)); });
    mesh('B', 'A').onMessage('', (p, m) => { waits.push(mb.receive(p, m)); });
    const waits: Promise<void>[] = [];
    const round = async () => {
      await ma.tick(); await mb.tick();
      while (post.length || waits.length) { post.splice(0).forEach((deliver) => deliver()); await Promise.all(waits.splice(0)); }
    };
    for (let i = 0; i < 5; i++) await round();
    expect([await balance(a), await balance(b)]).toEqual([42, 42]);
    expect(bagTotals(a.bag)).toEqual(new Map([['C', 80], ['good:honey', 3]]));
    expect(b.bag).toEqual(a.bag);
    expect(b.tools).toEqual(['fishing_rod']);
    expect([a, b].map((d) => d.records.map((r) => r.id).sort())).toEqual([['t1', 't2'], ['t1', 't2']]);
    const before = sent.length;
    await round();
    expect(sent.length).toBe(before);
  });

  it('says and takes nothing until the peer has proved to be this account', async () => {
    await start(a, 40);
    for (const who of [undefined, 'friend']) {
      const { mesh, sent } = wire(who);
      const m = new AccountMirror(mesh('A', 'B'), () => 'bob', data(a));
      await m.tick();
      await m.receive('B', { kind: 'state', credits: { z: { v: 999, rev: 1 } }, bag: { z: { C: [999, 0] } } });
      expect(sent).toEqual([]);
    }
    expect(await balance(a)).toBe(40);
    expect(a.bag).toEqual({});
  });
});
