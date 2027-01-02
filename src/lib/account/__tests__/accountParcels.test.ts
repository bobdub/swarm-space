import { beforeEach, describe, expect, it, vi } from 'vitest';
import { arrayBufferToBase64, computeUserId } from '@/lib/crypto';
import { AccountParcels, PARCEL_CHANNEL, PARCEL_LIMITS } from '../accountParcels';
import { isParcelGenuine } from '../parcelSeal';
import type { Parcel, ParcelLine, ParcelStore } from '../parcelStore';
import * as sharing from '@/lib/p2p/backgroundSharing';
import { settle } from '@/test/settle';

let privateKey: string | null = null;
vi.mock('@/lib/auth', () => ({ getCachedPrivateKey: async () => privateKey }));

const memoryStore = (device: string): ParcelStore => {
  const parcels = new Map<string, { parcel: Parcel; line: ParcelLine }>();
  return {
    list: async () => [...parcels.values()].map((p) => p.line),
    get: async (owner, id) => parcels.get(`${owner}|${id}`)?.parcel,
    put: async (parcel, print) => { parcels.set(`${parcel.owner}|${parcel.device}`, { parcel, line: { owner: parcel.owner, device: parcel.device, at: parcel.at, size: parcel.data.length, print } }); },
    drop: async (owner, id) => { parcels.delete(`${owner}|${id}`); },
    deviceId: async () => device,
  };
};

/** Browsers on a wire, each holding a set of words that joins with any other. */
function network() {
  const links = new Set<string>();
  const handlers = new Map<string, (peerId: string, payload: unknown) => void>();
  let work: (() => void)[] = [];
  let now = 1_000_000_000_000;
  const linked = (a: string, b: string) => links.has(`${a}-${b}`) || links.has(`${b}-${a}`);
  const all = new Map<string, AccountParcels>();
  const browser = (id: string, account: string | null) => {
    const words = new Set<string>();
    const store = memoryStore(`device-${id}`);
    const parcels = new AccountParcels({
      send: async (channel, to, payload) => {
        if (channel !== PARCEL_CHANNEL || !linked(id, to)) return false;
        const text = JSON.stringify(payload);
        work.push(() => handlers.get(to)?.(id, JSON.parse(text)));
        return true;
      },
      onMessage: (_c, handler) => { handlers.set(id, handler); return () => handlers.delete(id); },
      getConnectedPeerIds: () => [...all.keys()].filter((other) => linked(id, other)),
      provenUserId: () => undefined,
    }, {
      member: () => account,
      state: async () => [...words].sort(),
      accept: async (_me, state) => { for (const w of state as string[]) words.add(w); },
      store,
      now: () => now,
      // The seal itself is tried below; here a letter only says whose it is.
      seal: async (owner, device, at, state) => ({ owner, device, at, iv: 'x', data: `${owner}:${JSON.stringify(state)}`, proof: { publicKey: owner, signedAt: '', signature: 'ok' } }),
      open: async (parcel) => (parcel.owner === account ? JSON.parse(parcel.data.slice(parcel.owner.length + 1)) : null),
      genuine: async (parcel) => parcel.proof.signature === 'ok',
    });
    parcels.start();
    all.set(id, parcels);
    return { words, store, parcels };
  };
  const run = async () => {
    for (let round = 0; round < 6; round++) {
      now += 31_000;
      for (const parcels of all.values()) await parcels.tick();
      for (let i = 0; i < 50; i++) {
        const batch = work; work = [];
        for (const deliver of batch) deliver();
        await new Promise((r) => setTimeout(r, 0));
        if (batch.length === 0 && work.length === 0) break;
      }
    }
  };
  return { browser, run, link: (a: string, b: string) => links.add(`${a}-${b}`), cut: () => links.clear(), later: (ms: number) => { now += ms; } };
}

describe('an account carried by other peers', () => {
  it('reaches a device that was never online with the first, through peers in between', async () => {
    const net = network();
    const phone = net.browser('phone', 'bob');
    const ann = net.browser('ann', 'ann');
    const kim = net.browser('kim', null);
    const laptop = net.browser('laptop', 'bob');
    phone.words.add('bucket');
    net.link('phone', 'ann');
    await net.run();
    net.cut();
    net.link('ann', 'kim');
    await net.run();
    net.cut();
    laptop.words.add('note');
    net.link('kim', 'laptop');
    await net.run();
    expect([...laptop.words].sort()).toEqual(['bucket', 'note']);
    expect([ann.words.size, kim.words.size]).toEqual([0, 0]);
    // And back again the same way.
    net.cut();
    net.link('kim', 'phone');
    await net.run();
    expect([...phone.words].sort()).toEqual(['bucket', 'note']);
  });

  it('does not seal the same thing twice, and settles', async () => {
    const net = network();
    const phone = net.browser('phone', 'bob');
    const laptop = net.browser('laptop', 'bob');
    phone.words.add('bucket');
    net.link('phone', 'laptop');
    await net.run();
    const before = (await phone.store.list()).map((l) => l.at).sort();
    await net.run();
    expect((await phone.store.list()).map((l) => l.at).sort()).toEqual(before);
    expect([...laptop.words]).toEqual(['bucket']);
  });

  it('renews one that has not changed before others would let go of it', async () => {
    const net = network();
    const phone = net.browser('phone', 'bob');
    phone.words.add('bucket');
    await net.run();
    for (let week = 0; week < 6; week++) { net.later(PARCEL_LIMITS.keptMs / 4); await net.run(); }
    net.browser('ann', 'ann');
    net.link('phone', 'ann');
    await net.run();
    net.cut();
    const laptop = net.browser('laptop', 'bob');
    net.link('ann', 'laptop');
    await net.run();
    expect([...laptop.words]).toEqual(['bucket']);
  });

  it('hands over the rest when all of it is too much', async () => {
    const store = memoryStore('d');
    const parcels = new AccountParcels({ send: async () => true, onMessage: () => () => undefined, getConnectedPeerIds: () => [], provenUserId: () => undefined }, {
      member: () => 'bob',
      state: async () => ({ note: 'n', drafts: 'x'.repeat(PARCEL_LIMITS.chars) }),
      lighter: [(state) => ({ ...(state as object), drafts: '' })],
      accept: async () => undefined,
      store,
      seal: async (owner, device, at, state) => ({ owner, device, at, iv: 'x', data: JSON.stringify(state), proof: { publicKey: owner, signedAt: '', signature: 'ok' } }),
    });
    await parcels.tick();
    expect(JSON.parse((await store.get('bob', 'd'))!.data)).toEqual({ note: 'n', drafts: '' });
  });

  it('refuses forged and future ones, and lets go of old ones but never its own', async () => {
    const net = network();
    const ann = net.browser('ann', 'ann');
    ann.words.add('mine');
    await net.run();
    const at = (await ann.store.list())[0].at;
    const hand = async (parcel: object) => {
      const text = JSON.stringify({ kind: 'parcel', parcel });
      await ann.parcels.receive('x', { id: 'm', i: 0, of: 1, text });
    };
    const good = { owner: 'bob', device: 'd', at, iv: 'x', data: 'bob:[]', proof: { publicKey: 'bob', signedAt: '', signature: 'ok' } };
    await hand({ ...good, proof: { ...good.proof, signature: 'no' } });
    await hand({ ...good, at: at + 60 * 60 * 1000 });
    expect((await ann.store.list()).map((l) => l.owner)).toEqual(['ann']);
    for (let i = 0; i < PARCEL_LIMITS.devices + 2; i++) await hand({ ...good, device: `d${i}`, at: at + i });
    expect((await ann.store.list()).filter((l) => l.owner === 'bob')).toHaveLength(PARCEL_LIMITS.devices);
    net.later(PARCEL_LIMITS.keptMs * 2);
    ann.words.add('more');
    await net.run();
    expect((await ann.store.list()).map((l) => l.owner)).toEqual(['ann']);
  });
});

describe('one parcel holder among strangers', () => {
  const T = 1_000_000_000_000;
  function holder(deps: Partial<ConstructorParameters<typeof AccountParcels>[1]> = {}) {
    let now = T;
    const store = memoryStore('d');
    const sent: { to: string; msg: Record<string, unknown> }[] = [];
    let up = true;
    const peers = ['x', 'y'];
    const parcels = new AccountParcels({
      send: async (_c, to, raw) => { if (up) { const part = raw as { i: number; of: number; text: string }; sent.push({ to, msg: part.of === 1 ? JSON.parse(part.text) : { kind: 'part' } }); } return up; },
      onMessage: () => () => undefined, getConnectedPeerIds: () => peers, provenUserId: () => undefined,
    }, {
      member: () => 'ann', state: async () => 'same', accept: async () => undefined, store, now: () => now,
      seal: async (owner, device, at, state) => ({ owner, device, at, iv: 'x', data: JSON.stringify(state), proof: { publicKey: owner, signedAt: '', signature: 'ok' } }),
      open: async (parcel) => JSON.parse(parcel.data), genuine: async () => true, ...deps,
    });
    const hear = (from: string, msg: object) => parcels.receive(from, { id: 'm', i: 0, of: 1, text: JSON.stringify(msg) });
    return { parcels, store, sent, hear, wire: (on: boolean) => { up = on; }, later: (ms: number) => { now += ms; }, now: () => now };
  }
  const parcel = (owner: string, device = 'p', data = 'A') => ({ owner, device, at: T, iv: 'x', data, proof: { publicKey: owner, signedAt: '', signature: 'ok' } });

  it('keeps nothing hidden beside a parcel, and only so many', async () => {
    const { store, hear } = holder();
    await hear('x', { kind: 'parcel', parcel: { ...parcel('bob'), junk: 'j', proof: { ...parcel('bob').proof, junk: 'j'.repeat(1000) } } });
    expect(JSON.stringify(await store.get('bob', 'p'))).not.toContain('junk');
    await hear('x', { kind: 'parcel', parcel: { ...parcel('kim'), iv: 'i'.repeat(1000) } });
    expect(await store.get('kim', 'p')).toBeUndefined();
    for (let i = 0; i < PARCEL_LIMITS.count + 5; i++) await hear('x', { kind: 'parcel', parcel: parcel(`o${i}`) });
    expect((await store.list()).length).toBe(PARCEL_LIMITS.count);
  });

  it('sends a parcel once however often it is asked for', async () => {
    const { store, hear, sent } = holder();
    await store.put(parcel('bob'));
    await hear('x', { kind: 'want', of: Array.from({ length: 500 }, () => ['bob', 'p']) });
    await hear('x', { kind: 'want', of: [['bob', 'p']] });
    await settle();
    await hear('x', { kind: 'want', of: [['bob', 'p']] });
    await settle();
    expect(sent.filter((s) => s.msg.kind === 'parcel')).toHaveLength(1);
    // A newer one is another matter.
    await store.put({ ...parcel('bob'), at: T + 1 });
    await hear('x', { kind: 'want', of: [['bob', 'p']] });
    await settle();
    expect(sent.filter((s) => s.msg.kind === 'parcel')).toHaveLength(2);
  });

  it('carries what is others’ only while files are shared, and always gives its own', async () => {
    const { store, hear, sent } = holder();
    const wait = vi.spyOn(sharing, 'waitToShare').mockResolvedValue(false);
    const owners = () => sent.filter((s) => s.msg.kind === 'parcel').map((s) => (s.msg.parcel as { owner: string }).owner);
    await store.put(parcel('bob'));
    await store.put(parcel('ann'));
    await hear('x', { kind: 'want', of: [['bob', 'p'], ['ann', 'p']] });
    await settle();
    expect(owners()).toEqual(['ann']);
    wait.mockResolvedValue(true);
    await hear('x', { kind: 'want', of: [['bob', 'p']] });
    await settle();
    expect(owners()).toEqual(['ann', 'bob']);
    wait.mockRestore();
  });

  it('asks again until told what a peer holds, and the next one when the first does not deliver', async () => {
    const { parcels, hear, sent, wire, later } = holder();
    wire(false);
    await parcels.tick();
    wire(true);
    later(31_000);
    await parcels.tick();
    expect(sent.filter((s) => s.msg.kind === 'hi').map((s) => s.to)).toEqual(['x', 'y']);
    for (const peer of ['x', 'y']) await hear(peer, { kind: 'have', lines: [['bob', 'p', T, 1]] });
    later(31_000);
    await parcels.tick();
    expect(sent.filter((s) => s.msg.kind === 'want').map((s) => s.to)).toEqual(['x', 'y']);
    later(31_000);
    sent.length = 0;
    await parcels.tick();
    expect(sent.filter((s) => s.msg.kind === 'hi')).toEqual([]);
  });

  it('goes on past a parcel it cannot join in, and seals no oftener than once a minute', async () => {
    let n = 0;
    const { parcels, store, later } = holder({ state: async () => n++, accept: async () => { throw new Error('no'); } });
    await store.put(parcel('ann', 'other', '1'));
    const dates = new Set<number>();
    for (let i = 0; i < 60; i++) {
      parcels.soon();
      await parcels.tick();
      dates.add((await store.list()).find((l) => l.device === 'd')!.at);
      later(5_000);
    }
    expect(dates.size).toBe(5);
  });

  it('does not seal for what always changes, nor try again what was too much', async () => {
    let n = 0;
    const seal = vi.fn(async (owner: string, device: string, at: number) => ({ ...parcel(owner, device), at }));
    const quiet = holder({ state: async () => ({ hunger: n++ }), steady: () => 'same', seal });
    for (let i = 0; i < 20; i++) { await quiet.parcels.tick(); quiet.later(61_000); }
    expect(seal).toHaveBeenCalledTimes(1);
    const big = vi.fn(async (owner: string, device: string, at: number) => ({ ...parcel(owner, device, 'x'.repeat(PARCEL_LIMITS.chars + 1)), at }));
    const full = holder({ seal: big });
    for (let i = 0; i < 5; i++) { await full.parcels.tick(); full.later(61_000); }
    expect(big).toHaveBeenCalledTimes(1);
  });
});

describe('the seal', () => {
  const makeKey = async () => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    return arrayBufferToBase64(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  };
  beforeEach(async () => { privateKey = await makeKey(); });

  it('opens only with the account key, and only as it was sealed', async () => {
    const proof = { publicKey: 'k', signedAt: new Date(5).toISOString(), signature: 's' };
    vi.doMock('@/lib/p2p/identityProof', () => ({ proveAs: async () => proof, provenBy: async () => true }));
    vi.resetModules();
    const { sealParcel, openParcel } = await import('../parcelSeal');
    const parcel = (await sealParcel('bob', 'd1', 5, { secret: 'the note' }))!;
    expect(atob(parcel.data)).not.toContain('note');
    expect(await openParcel(parcel)).toEqual({ secret: 'the note' });
    expect(await openParcel({ ...parcel, device: 'd2' })).toBeNull();
    const mine = privateKey;
    privateKey = await makeKey();
    expect(await openParcel(parcel)).toBeNull();
    privateKey = null;
    expect(await openParcel(parcel)).toBeNull();
    expect(await sealParcel('bob', 'd1', 5, {})).toBeNull();
    privateKey = mine;
    expect(await openParcel(parcel)).toEqual({ secret: 'the note' });
    vi.doUnmock('@/lib/p2p/identityProof');
  });

  it('is refused when its owner did not sign it', async () => {
    const owner = await computeUserId('nobody');
    expect(await isParcelGenuine({ owner, device: 'd', at: 1, iv: 'x', data: 'x', proof: { publicKey: 'nobody', signedAt: new Date().toISOString(), signature: 'AAAA' } })).toBe(false);
  });
});
