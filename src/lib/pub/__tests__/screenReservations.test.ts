import { act, renderHook } from '@testing-library/react';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { SwarmTransaction } from '@/lib/blockchain/types';
import type { PubScreenMessage } from '@/lib/pub/pubScreenStore';

interface Member { id: string; publicKey: string; key: string; _guest?: boolean }
const m = vi.hoisted(() => ({
  me: null as unknown, locked: false, offline: null as string | null, now: Date.UTC(2026, 11, 26, 20), funded: true, ledger: new Map<string, unknown>(), paid: [] as unknown[], n: 0,
}));
vi.mock('@/lib/auth', () => ({
  getCurrentUser: () => m.me, getCachedPrivateKey: async () => (m.locked ? null : (m.me as Member).key),
}));
vi.mock('@/lib/time/networkClock', () => ({ networkNow: () => m.now }));
vi.mock('@/lib/world/playMode', () => ({ offlineSpendProblem: () => m.offline }));
vi.mock('@/lib/world/worldPlacementsStore', () => ({ getActiveUniverse: () => 'global' }));
vi.mock('@/lib/blockchain/token', () => ({ swarmSpendProblem: async () => (m.funded ? null : 'Too little SWARM.') }));
vi.mock('@/lib/blockchain/chain', () => ({
  getSwarmChain: () => ({
    whenReady: async () => {}, getChain: () => [], getPendingTransactions: () => [...m.ledger.values()], hasTransaction: (id: string) => m.ledger.has(id),
    acceptSwarmTransfer: async (tx: SwarmTransaction) => { if (m.funded) m.ledger.set(tx.id, tx); return m.funded; },
  }),
}));
vi.mock('@/lib/blockchain/vaultSale', () => ({
  vaultPrice: async (swarm: number) => ({ swarm, credits: swarm * 200 }),
  payVault: async (from: string, price: { swarm: number; credits: number }, currency: string, _label: string, meta: object) => {
    const { signWalletTip } = await import('@/lib/blockchain/wallets/tipSignature');
    const swarm = currency === 'SWARM';
    const tx = await signWalletTip({
      id: `tx-${++m.n}`, type: swarm ? 'token_transfer' : 'custom_token_transfer', from, to: 'community-pool', amount: swarm ? price.swarm : price.credits,
      timestamp: new Date(m.now).toISOString(), signature: '', publicKey: (m.me as Member).publicKey, nonce: m.n, fee: 0,
      meta: { ...meta, marketVault: true, ...(!swarm && { currency: 'CREDITS' }) },
    } as SwarmTransaction, (m.me as Member).key);
    m.paid.push(tx);
    return tx;
  },
}));

const store = await import('@/lib/pub/pubScreenStore');
const { __resetReservations, buyScreenTime, comingSlots, nextSpot, listReservations, minutesLeft, QUARTER_MS, reservationPrice, screenHolder, screenSlots, useScreenHolder, waitingSlot } = await import('@/lib/pub/screenReservations');
const { arrayBufferToBase64, computeUserId } = await import('@/lib/crypto');

const FILM = 'aqz-KE-bpKQ';
const OTHER = 'dQw4w9WgXcQ';
const wire = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
let ann: Member, bo: Member, cy: Member;
async function member(): Promise<Member> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = arrayBufferToBase64(await crypto.subtle.exportKey('spki', pair.publicKey));
  return { id: await computeUserId(publicKey), publicKey, key: arrayBufferToBase64(await crypto.subtle.exportKey('pkcs8', pair.privateKey)) };
}
beforeAll(async () => { ann = await member(); bo = await member(); cy = await member(); });

/** Somebody else's device, which has heard nothing yet. */
const device = (who: Member | null) => { store.__resetPubScreen(); __resetReservations(); m.me = who; };
/** What this device would tell a peer, once its last change is signed. */
const told = () => vi.waitFor(() => { const msg = store.pubScreenMessage('global'); expect(msg?.state).toBeTruthy(); return wire(msg!); });
const reserve = async (quarters = 1, currency: 'SWARM' | 'CREDITS' = 'SWARM', name = 'Ann') =>
  store.reservePubScreen(quarters, currency, await reservationPrice(quarters), name);
const film = () => store.getPubScreen()?.videoId ?? null;

beforeEach(() => {
  Object.assign(m, { locked: false, offline: null, now: Date.UTC(2026, 11, 26, 20), funded: true, ledger: new Map(), paid: [] });
  device(ann);
});

it('costs 5 SWARM a quarter of an hour, or the same value in Credits', async () => {
  await reserve();
  await reserve(2, 'CREDITS');
  expect(m.paid).toMatchObject([{ type: 'token_transfer', amount: 5 }, { type: 'custom_token_transfer', amount: 2000 }]);
  expect(JSON.stringify(m.paid)).not.toContain('global');
  expect(screenSlots()).toEqual([{ ownerId: ann.id, name: 'Ann', from: m.now, until: m.now + 3 * QUARTER_MS }]);
});

it('lets only the holder change the screen, on every device, until the time is up', async () => {
  store.showOnPubScreen(OTHER, 'Bo');
  await reserve();
  store.showOnPubScreen(FILM, 'Ann');
  const fromAnn = await told();

  device(bo);
  await store.receivePubScreen(fromAnn);
  expect([film(), screenHolder()?.name]).toEqual([FILM, 'Ann']);
  expect(store.showOnPubScreen(OTHER, 'Bo')).toBe(false);
  store.setPubScreenPlaying(false, 'Bo');
  store.seekPubScreen(500, 'Bo');
  store.turnOffPubScreen('Bo');
  expect(store.getPubScreen()).toMatchObject({ videoId: FILM, playing: true, positionSec: 0 });

  // Another app version that doesn't ask, unsigned, signed as itself, or with Ann's signature on a different film.
  const forged = (over: object): PubScreenMessage => ({ sentAt: m.now, scope: 'global', state: { ...fromAnn.state!, rev: 99, id: 'zzzz', videoId: OTHER, ...over } });
  await store.receivePubScreen(forged({ signed: undefined }));
  await store.receivePubScreen(forged({}));
  await store.receivePubScreen(forged({ signed: { ...fromAnn.state!.signed!, ownerId: bo.id, publicKey: bo.publicKey } }));
  expect(film()).toBe(FILM);

  m.now += QUARTER_MS;
  expect(screenHolder()).toBeNull();
  expect(store.showOnPubScreen(OTHER, 'Bo')).toBe(true);
});

it('plays the holder’s film where the holder put it, whatever somebody in between says', async () => {
  await reserve();
  store.showOnPubScreen(FILM, 'Ann', 90);
  const fromAnn = await told();
  device(bo);
  await store.receivePubScreen({ ...fromAnn, state: { ...fromAnn.state!, anchorMs: m.now + 9e6 } });
  expect(film()).toBeNull();
  await store.receivePubScreen({ ...fromAnn, sentAt: m.now - 9e6 });
  expect(store.getPubScreen()).toMatchObject({ videoId: FILM, positionSec: 90, anchorMs: fromAnn.state!.anchorMs });
});

it('gives the screen back to its holder on a device that heard of the reservation late', async () => {
  await reserve();
  store.showOnPubScreen(FILM, 'Ann');
  const fromAnn = await told();
  device(bo);
  for (let i = 0; i < 9; i++) store.showOnPubScreen(OTHER, 'Bo');
  await store.receivePubScreen(fromAnn);
  expect(film()).toBe(FILM);
  // And the news goes on, also through a device in between.
  const passedOn = await told();
  device(null);
  await store.receivePubScreen(passedOn);
  expect([film(), screenHolder()?.ownerId]).toEqual([FILM, ann.id]);
});

it('believes no reservation that was not paid for, for this screen and this time', async () => {
  await reserve();
  const good = (await told()).reservations![0];
  const say = async (r: object, scope = 'global') => { await store.receivePubScreen({ state: null, sentAt: m.now, scope, reservations: [wire(r)] }); };
  device(bo);
  await say({ ...good, quarters: 4 });
  await say({ ...good, startsAt: good.startsAt + 1000 });
  await say({ ...good, name: 'Bo' });
  await say({ ...good, scope: 'project-x' }, 'project-x');
  await say({ ...good, payment: { ...good.payment, from: bo.id } });
  await say({ ...good, payment: { ...good.payment, amount: 4 } });
  await say({ ...good, payment: { ...good.payment, signature: '' } });
  m.funded = false;
  m.ledger.clear();
  await say(good);
  expect([listReservations('global'), listReservations('project-x')]).toEqual([[], []]);
  // An old payment's id on the ledger proves nothing.
  m.ledger.set(good.payment.id, { ...good.payment, signature: 'other' });
  await say(good);
  expect(listReservations('global')).toEqual([]);
  m.ledger.clear();
  m.funded = true;
  await say(good);
  expect(screenHolder()?.ownerId).toBe(ann.id);
});

it('gives both their time when two pay at once, in the same order everywhere', async () => {
  await buyScreenTime(1, 'SWARM', await reservationPrice(1), 'Ann');
  const a = store.pubScreenMessage('global')!;
  device(bo);
  m.now += 500;
  await buyScreenTime(1, 'SWARM', await reservationPrice(1), 'Bo');
  const b = store.pubScreenMessage('global')!;
  await store.receivePubScreen(wire(a));
  const here = screenSlots();
  expect(here.map((s) => s.name)).toEqual(['Ann', 'Bo']);
  expect(here[1].until - here[1].from).toBe(QUARTER_MS);
  expect(waitingSlot(bo.id)?.from).toBe(here[0].until);
  device(ann);
  await store.receivePubScreen(wire(b));
  await store.receivePubScreen(wire(a));
  expect(screenSlots()).toEqual(here);
});

it('moves nobody’s time when an old reservation is forgotten', async () => {
  const start = m.now;
  const all: PubScreenMessage[] = [];
  for (const [who, name] of [[ann, 'Ann'], [bo, 'Bo'], [cy, 'Cy']] as const) {
    device(who);
    m.now += 100;
    await buyScreenTime(4, 'SWARM', await reservationPrice(4), name);
    all.push(wire(store.pubScreenMessage('global')!));
  }
  device(null);
  for (const msg of all) await store.receivePubScreen(msg);
  const everything = wire(store.pubScreenMessage('global')!);
  m.now = start + 130 * 60_000;
  expect(screenHolder()?.name).toBe('Cy');
  // Somebody who comes in now, and a new reservation, which clears out old ones.
  device(cy);
  await store.receivePubScreen(everything);
  await buyScreenTime(1, 'SWARM', await reservationPrice(1), 'Cy');
  expect(screenHolder()).toMatchObject({ name: 'Cy', until: start + 100 + 195 * 60_000 });
  m.now += 5 * 60 * 60_000;
  await buyScreenTime(1, 'SWARM', await reservationPrice(1), 'Cy');
  expect(listReservations('global')).toHaveLength(1);
});

it('charges nothing when the screen can’t be reserved', async () => {
  const fails = (why: RegExp, quarters = 1) => expect(reserve(quarters)).rejects.toThrow(why);
  m.offline = 'You are offline.'; await fails(/offline/); m.offline = null;
  m.funded = false; await fails(/Too little/); m.funded = true;
  m.locked = true; await fails(/locked/); m.locked = false;
  await fails(/that long/, 3.5);
  m.me = { ...ann, _guest: true }; await fails(/Sign in/); m.me = ann;
  expect(m.paid).toEqual([]);
  await reserve(4);
  await reserve(4);
  await fails(/two hours at most/);
  m.me = bo;
  await fails(/taken for the next two hours/);
  expect(m.paid).toHaveLength(2);
});

it('lets somebody else reserve the next spot, which begins when the time paid for is over', async () => {
  await reserve(2);
  const anns = screenHolder()!;
  m.me = bo;
  m.now += 60_000;
  expect(nextSpot()).toBe(anns.until);
  await reserve(1);
  expect(screenHolder()).toEqual(anns);
  expect(waitingSlot(bo.id)).toMatchObject({ from: anns.until, until: anns.until + QUARTER_MS });
  expect(comingSlots().map((s) => s.ownerId)).toEqual([bo.id]);
  // More time for the one who has it goes after the next spot, and moves nobody.
  m.me = ann;
  await reserve(1);
  expect(screenSlots().map((s) => [s.ownerId, s.from])).toEqual([[ann.id, anns.from], [bo.id, anns.until], [ann.id, anns.until + QUARTER_MS]]);
  m.now = anns.until + 1;
  expect(screenHolder()?.ownerId).toBe(bo.id);
  expect(waitingSlot(bo.id)).toBeNull();
});

it('is still reserved after a reload', async () => {
  await reserve();
  vi.resetModules();
  const again = await import('@/lib/pub/screenReservations');
  expect(again.screenHolder()?.ownerId).toBe(ann.id);
});

it('counts the minutes down with nothing on', async () => {
  await reserve();
  vi.useFakeTimers();
  try {
    const { result, unmount } = renderHook(() => { const holder = useScreenHolder(); return holder && minutesLeft(holder.until); });
    expect(result.current).toBe('15 minutes');
    m.now += 14 * 60_000;
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current).toBe('1 minute');
    m.now += 60_000;
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current).toBeNull();
    unmount();
  } finally { vi.useRealTimers(); }
});
