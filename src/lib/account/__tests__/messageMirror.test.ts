import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Browsers in one process: each has its own database, and works only in its turn.
type Table = Map<string, Record<string, unknown>>;
interface Browser { tables: Map<string, Table>; /** The history key of each account in it. */ keys: Map<string, CryptoKey> }
let here: Browser;
const table = (name: string) => {
  if (!here.tables.has(name)) here.tables.set(name, new Map());
  return here.tables.get(name)!;
};
vi.mock('@/lib/store', () => ({
  get: async (s: string, k: string) => structuredClone(table(s).get(k)),
  getAll: async (s: string) => structuredClone([...table(s).values()]),
  getAllByIndex: async (s: string, i: string, v: string) => structuredClone([...table(s).values()].filter((r) => r[i] === v)),
  put: async (s: string, v: Record<string, unknown>) => { table(s).set((v.id ?? v.k) as string, structuredClone(v)); },
}));

import { conversationIdFor, createIndexedDbDirectMessageStore, DirectMessenger, type DirectMessageRecord } from '@/lib/chat/directMessages';
import { reactionLine } from '@/lib/chat/reactions';
import { MESSAGE_CHANNEL, MessageMirror } from '../messageMirror';
import { heldMessages, thisDevice, WaitingMessages } from '../waitingMessages';

const WITH_ANN = conversationIdFor('ann', 'bob');
let now = 0;
let sent: { from: string; to: string; payload: unknown }[] = [];
let devices: Map<string, Device>;
/** `proven` is the account a device proved to others; a stranger proves another. */
interface Device { browser: Browser; proven: string; online: boolean; locked: boolean; messenger: DirectMessenger; mirror: MessageMirror; waiting: WaitingMessages; heard: string[] }

const newBrowser = (): Browser => ({ tables: new Map(), keys: new Map() });
const newKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

async function device(id: string, account = 'bob', browser = newBrowser()): Promise<Device> {
  const key = browser.keys.get(account) ?? await newKey();
  browser.keys.set(account, key);
  const d = { browser, proven: account, online: true, locked: false, heard: [] as string[] } as Device;
  const linked = (to: string) => d.online && !!devices.get(to)?.online && to !== id;
  const mesh = {
    getConnectedPeerIds: () => [...devices.keys()].filter(linked),
    provenUserId: (peer: string) => (linked(peer) ? devices.get(peer)!.proven : undefined),
    onMessage: () => () => {},
    send: async (channel: string, to: string, payload: unknown) => {
      if (channel !== MESSAGE_CHANNEL || !linked(to)) return false;
      sent.push({ from: id, to, payload: JSON.parse(JSON.stringify(payload)) });
      return true;
    },
  };
  const store = createIndexedDbDirectMessageStore(async () => (d.locked ? null : key), account);
  d.messenger = new DirectMessenger(mesh, store, { userId: account, displayName: account, isLocked: () => d.locked });
  d.messenger.subscribe((e) => d.heard.push(e.type));
  // The notes meet in this process' one localStorage, as the account's records would.
  d.waiting = new WaitingMessages(() => id, () => id);
  d.mirror = new MessageMirror(mesh, () => account, () => d.messenger, () => now, d.waiting);
  devices.set(id, d);
  return d;
}

const on = async <T>(d: Device, work: () => Promise<T>): Promise<T> => { here = d.browser; return work(); };
/** Ticks and deliveries, one at a time. Returns how many messages went over the wire. */
const run = async (rounds = 3) => {
  let count = 0;
  for (let i = 0; i < rounds; i++) {
    now += 61_000;
    for (const d of devices.values()) await on(d, () => d.mirror.tick());
    while (sent.length > 0) {
      const { from, to, payload } = sent.shift()!;
      const d = devices.get(to)!;
      await on(d, () => d.mirror.receive(from, payload));
      if (++count > 5_000) throw new Error('never settled');
    }
  }
  return count;
};
let at = 1_700_000_000_000;
const line = (id: string, text: string, from = 'ann', more: Partial<DirectMessageRecord> = {}): DirectMessageRecord => ({
  id, conversationId: WITH_ANN, peerId: 'peer-ann', peerUserId: 'ann', senderId: from, text, timestamp: at++,
  read: from !== 'ann', status: from === 'ann' ? 'delivered' : 'sent', seq: 1, vector: { [from]: 1 }, ...more,
});
const storeOf = (d: Device) => (d.messenger as unknown as { store: { put(r: DirectMessageRecord): Promise<void>; get(id: string): Promise<DirectMessageRecord | undefined> } }).store;
const write = (d: Device, ...lines: DirectMessageRecord[]) => on(d, async () => { for (const l of lines) await storeOf(d).put(l); });
const read = (d: Device, id: string) => on(d, () => storeOf(d).get(id));
const texts = async (d: Device, conversation = WITH_ANN) => (await on(d, () => d.messenger.history(conversation))).map((r) => r.text);

// The mirror ticks by itself a moment after news. That tick would come in some
// other browser's turn on a slow machine, so only the ticks of `run` count.
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
afterEach(() => { vi.useRealTimers(); });
beforeEach(() => { devices = new Map(); sent = []; now = 0; localStorage.clear(); heldMessages.forget(); });

describe('direct messages on two devices of one account', () => {
  it('gives each what the other sent and received, sealed under its own key, and settles', async () => {
    const [phone, laptop] = [await device('phone'), await device('laptop')];
    await write(phone, line('m1', 'hello bob'), line('m2', 'hello ann', 'bob', { seq: 4, vector: { bob: 4, ann: 1 } }));
    await write(laptop, line('m3', 'from the laptop', 'bob', { status: 'delivered' }));
    await run();
    for (const d of [phone, laptop]) {
      expect(await texts(d)).toEqual(['hello bob', 'hello ann', 'from the laptop']);
      expect(JSON.stringify([...d.browser.tables.get('direct_messages')!.values()])).not.toContain('hello');
    }
    expect(await read(laptop, 'm2')).toEqual(await read(phone, 'm2'));
    const stored = (d: Device) => d.browser.tables.get('direct_messages')!.get('m1')!.sealed;
    expect(stored(laptop)).not.toEqual(stored(phone));
    expect(await run()).toBe(0);
  });

  it('carries read marks and receipts, and never takes one back', async () => {
    const [phone, laptop] = [await device('phone'), await device('laptop')];
    await write(phone, line('in', 'for bob'), line('out', 'for ann', 'bob', { status: 'failed' }));
    await run();
    expect((await on(laptop, () => laptop.messenger.unreadCounts())).get(WITH_ANN)).toBe(1);
    expect((await read(laptop, 'out'))?.status).toBe('failed');
    await on(laptop, () => laptop.messenger.markRead(WITH_ANN));
    await write(phone, line('out', 'for ann', 'bob', { status: 'read' }));
    await run();
    expect((await on(phone, () => phone.messenger.unreadCounts())).size).toBe(0);
    expect((await read(laptop, 'out'))?.status).toBe('read');
    // An older copy turning up again changes nothing.
    const old = { id: 'in', with: 'ann', mine: false, link: 'peer-ann', text: 'for bob', ts: 1, seq: 1, clock: [0, 1], state: 0 };
    await on(phone, () => phone.messenger.takeOver([old, old]));
    expect((await read(phone, 'in'))?.read).toBe(true);
    expect(await run()).toBe(0);
  });

  it('sends a new message on at once, without going through the store again', async () => {
    const [phone, laptop] = [await device('phone'), await device('laptop')];
    await run();
    const held = vi.spyOn(phone.messenger, 'held');
    const fresh = line('new', 'just now');
    await write(phone, fresh);
    (phone.messenger as unknown as { emit(e: unknown): void }).emit({ type: 'message', record: fresh });
    await on(phone, () => phone.mirror.tick());
    expect(held).not.toHaveBeenCalled();
    await run(1);
    expect(await texts(laptop)).toEqual(['just now']);
    await vi.waitFor(() => expect(laptop.heard).toContain('history'));
    // It didn't come from ann just now: nothing chirps for it.
    expect(laptop.heard).not.toContain('message');
  });

  it('catches up a device that was away', async () => {
    const [phone, laptop] = [await device('phone'), await device('laptop')];
    laptop.online = false;
    await write(phone, line('m1', 'while you were out'));
    await run();
    expect(await texts(laptop)).toEqual([]);
    laptop.online = true;
    await run();
    expect(await texts(laptop)).toEqual(['while you were out']);
  });

  it('fills a wiped browser again, and a lost message is never taken for a deleted one', async () => {
    const phone = await device('phone');
    let laptop = await device('laptop');
    await write(phone, line('m1', 'one'), line('m2', 'two'));
    await run();
    phone.browser.tables.get('direct_messages')!.delete('m1');
    devices.delete('laptop');
    await run();
    laptop = await device('laptop', 'bob', laptop.browser);
    await run();
    expect(await texts(phone)).toEqual(['one', 'two']);
    devices.delete('laptop');
    await run();
    laptop = await device('laptop');
    await run();
    expect(await texts(laptop)).toEqual(['one', 'two']);
    expect(await texts(phone)).toEqual(['one', 'two']);
  });

  it('hands over a long history in pages', async () => {
    const [phone, laptop] = [await device('phone'), await device('laptop')];
    const long = 'x'.repeat(20_000);
    await write(phone, ...Array.from({ length: 450 }, (_, i) => line(`m${i}`, i < 30 ? long : `line ${i}`)));
    const take = vi.spyOn(laptop.messenger, 'takeOver');
    await run();
    expect(await texts(laptop)).toHaveLength(450);
    expect(take.mock.calls.length).toBeGreaterThan(4);
    for (const [page] of take.mock.calls) expect(JSON.stringify(page).length).toBeLessThan(250_000);
    // Newest first.
    expect((take.mock.calls[0][0][0] as { id: string }).id).toBe('m449');
    expect(await run()).toBe(0);
  });

  it('stores nothing while locked, and goes on after the unlock', async () => {
    const [phone, laptop] = [await device('phone'), await device('laptop')];
    await run();
    laptop.locked = true;
    await write(phone, line('m1', 'keep this safe'));
    await run();
    expect(laptop.browser.tables.get('direct_messages')?.size ?? 0).toBe(0);
    laptop.locked = false;
    phone.locked = true;
    await run();
    expect(await texts(laptop)).toEqual([]);
    phone.locked = false;
    await run(4);
    expect(await texts(laptop)).toEqual(['keep this safe']);
  });

  it('tells a peer of another account nothing, and takes nothing from one', async () => {
    const phone = await device('phone');
    const eve = await device('eve', 'eve');
    await write(phone, line('m1', 'private'));
    expect(await run()).toBe(0);
    for (const message of [{ kind: 'hi' }, { kind: 'lines', lines: [{ id: 'x', with: 'ann', mine: true, link: 'l', text: 'forged', ts: 1, seq: 1, clock: [1, 0], state: 0 }] }]) {
      await on(phone, () => phone.mirror.receive('eve', { id: 'p', i: 0, of: 1, text: JSON.stringify(message) }));
    }
    expect(sent).toEqual([]);
    expect(await texts(phone)).toEqual(['private']);
    expect(await texts(eve)).toEqual([]);
  });

  it('keeps two accounts in one browser apart, even when they write to each other', async () => {
    const shared = newBrowser();
    const bobHere = await device('bob-1', 'bob', shared);
    await write(bobHere, line('m1', 'hi ann', 'bob', { status: 'delivered' }), line('m2', 'hi kim', 'bob', { conversationId: conversationIdFor('bob', 'kim'), peerUserId: 'kim' }));
    // Ann has the same line on her own device, and signs in here too.
    const annHome = await device('ann-1', 'ann');
    await write(annHome, line('m1', 'hi ann', 'bob', { peerId: 'peer-bob', peerUserId: 'bob', read: false, status: 'delivered' }));
    const annHere = await device('ann-2', 'ann', shared);
    await run();
    expect(await texts(annHere)).toEqual(['hi ann']);
    expect((await on(annHere, () => annHere.messenger.unreadCounts())).get(WITH_ANN)).toBe(1);
    expect((await on(bobHere, () => bobHere.messenger.unreadCounts())).size).toBe(0);
    expect(await texts(bobHere)).toEqual(['hi ann']);
    expect(await texts(annHome, conversationIdFor('bob', 'kim'))).toEqual([]);
    await on(annHere, () => annHere.messenger.markRead(WITH_ANN));
    await run();
    expect((await read(annHome, 'm1'))?.read).toBe(true);
    expect((await read(annHere, 'm1'))?.id).toBe('m1');
    expect((await read(bobHere, 'm1'))?.status).toBe('delivered');
    expect(await run()).toBe(0);
  });

  it('reaches a third device through the second', async () => {
    const [phone, laptop, tablet] = [await device('phone'), await device('laptop'), await device('tablet')];
    tablet.online = false;
    await write(phone, line('m1', 'pass it on'));
    await run();
    phone.online = false;
    tablet.online = true;
    await run();
    expect(await texts(tablet)).toEqual(['pass it on']);
    expect(await texts(laptop)).toEqual(['pass it on']);
  });

  it('refuses what is not a message of this account', async () => {
    const phone = await device('phone');
    const good = { id: 'x', with: 'ann', mine: false, link: 'l', text: 'hi', ts: 1, seq: 1, clock: [0, 1], state: 0 };
    const bad = [null, 'x', { ...good, with: 'bob' }, { ...good, text: '' }, { ...good, text: 5 }, { ...good, ts: NaN }, { ...good, clock: [1] }, { ...good, mine: 'yes' }];
    expect(await on(phone, () => phone.messenger.takeOver([...bad, good]))).toEqual([good]);
    // Nor another line under an id already held.
    await on(phone, () => phone.messenger.takeOver([{ ...good, with: 'kim', text: 'other' }, { ...good, mine: true, text: 'other' }]));
    expect(await texts(phone)).toEqual(['hi']);
  });
});

describe('messages waiting on another device', () => {
  it('are told of by name, without a word of them leaving, until both have met', async () => {
    const [phone, laptop] = [await device('phone'), await device('laptop')];
    await write(phone, line('old', 'read long ago'));
    await run();
    expect([phone.waiting.now(), laptop.waiting.now()]).toEqual([[], []]);
    phone.online = false;
    const fresh = line('new', 'a secret');
    await write(phone, fresh);
    (phone.messenger as unknown as { emit(e: unknown): void }).emit({ type: 'message', record: fresh });
    await run();
    expect([phone.waiting.now(), laptop.waiting.now()]).toEqual([[], ['phone']]);
    expect(JSON.stringify({ ...localStorage })).not.toMatch(/secret|ann/);
    phone.online = true;
    await run();
    expect(laptop.waiting.now()).toEqual([]);
    expect(await texts(laptop)).toContain('a secret');
  });

  it('stay hidden once hidden, and later ones are told of again', async () => {
    const [phone, laptop] = [await device('phone'), await device('laptop')];
    phone.online = false;
    const arrive = async (id: string) => {
      const record = line(id, id);
      await write(phone, record);
      (phone.messenger as unknown as { emit(e: unknown): void }).emit({ type: 'message', record });
      await run();
    };
    await arrive('m1');
    expect(laptop.waiting.now()).toEqual(['phone']);
    laptop.waiting.dismiss('bob');
    await run();
    expect(laptop.waiting.now()).toEqual([]);
    await arrive('m2');
    expect(laptop.waiting.now()).toEqual(['phone']);
  });

  it('are not told of for a reaction, and reactions push no message out of the note', async () => {
    const [phone, laptop] = [await device('phone'), await device('laptop')];
    phone.online = false;
    const react = (n: number) => line(`r${n}`, reactionLine({ target: 'm0', emoji: '👍', on: n % 2 === 0 }));
    await write(phone, react(0));
    await run();
    expect(laptop.waiting.now()).toEqual([]);
    const real = line('m0', 'hello');
    const later = Array.from({ length: 90 }, (_, n) => react(n + 1));
    await write(phone, real, ...later);
    for (const record of [real, ...later]) (phone.messenger as unknown as { emit(e: unknown): void }).emit({ type: 'message', record });
    await run();
    expect(laptop.waiting.now()).toEqual(['phone']);
  });

  it('are not told of while devices that are connected are still swapping them, nor on a device gone for a month', async () => {
    const waiting = new WaitingMessages(() => 'laptop', () => 'laptop');
    heldMessages.take('bob', { phone: { on: 'phone', at: 1, ids: [['m1', 1_000]] } });
    waiting.look('bob', () => false, 2_000);
    waiting.look('bob', () => false, 10_000);
    expect(waiting.now()).toEqual([]);
    waiting.look('bob', () => false, 18_000);
    expect(waiting.now()).toEqual(['phone']);
    waiting.look('bob', () => false, 29 * 24 * 60 * 60 * 1000);
    expect(waiting.now()).toEqual([]);
  });

  it('are found by the name of the browser and the kind of device', () => {
    expect(thisDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0')).toBe('Edge on your computer');
    expect(thisDevice('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36')).toBe('Chrome on your phone');
    expect(thisDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')).toBe('Safari on your phone');
  });
});
