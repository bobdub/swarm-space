/**
 * Gun resource ownership: every relay socket has one owner that releases it
 * exactly once, stale starts release only their own resources, and writes
 * wait for a local submission that can actually succeed.
 *
 * Gun itself is replaced by a fake root that records sockets, subscriptions
 * and writes, so these tests are deterministic. Real sockets are counted by
 * scripts/gun-sockets/check.mjs against local relays.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => {
  type Cb = (data: unknown, key?: string) => void;
  interface Wire { readyState: number; closed: boolean; onopen: unknown; onclose: unknown; onerror: unknown; onmessage: unknown; close(): void }
  interface Peer { id?: string; url?: string; wire: Wire | null; defer?: ReturnType<typeof setTimeout>; retry?: number }
  interface Root {
    id: number;
    peerUrls: string[];
    subs: Map<string, Set<Cb>>;
    writes: Array<{ key: string; slot?: string; data: unknown }>;
    offs: string[];
    wires: Wire[];
    _: { opt: { peers: Record<string, Peer> } };
    get(key: string): unknown;
    deliver(key: string, data: unknown): void;
  }
  const state = {
    roots: [] as Root[],
    failNext: 0,
  };
  function makeWire(): Wire {
    const wire: Wire = {
      readyState: 0, closed: false, onopen: null, onclose: null, onerror: null, onmessage: null,
      close() { wire.closed = true; wire.readyState = 3; },
    };
    return wire;
  }
  function gun(opts: { peers?: string[] }): Root {
    if (state.failNext > 0) { state.failNext--; throw new Error('gun init failed'); }
    const peers: Record<string, Peer> = {};
    const wires: Wire[] = [];
    for (const url of opts.peers ?? []) {
      const wire = makeWire();
      wires.push(wire);
      // A peer with a live socket and a pending reconnect timer, as Gun keeps them.
      peers[url] = { id: url, url, wire, defer: setTimeout(() => { /* reconnect */ }, 60_000) };
    }
    const root: Root = {
      id: state.roots.length,
      peerUrls: [...(opts.peers ?? [])],
      subs: new Map(),
      writes: [],
      offs: [],
      wires,
      _: { opt: { peers } },
      get(key: string) {
        return {
          map: () => ({ on: (cb: Cb) => { if (!root.subs.has(key)) root.subs.set(key, new Set()); root.subs.get(key)!.add(cb); } }),
          off: () => { root.offs.push(key); root.subs.delete(key); },
          get: (slot: string) => ({ put: (data: unknown) => { root.writes.push({ key, slot, data }); root.deliver(key, data); } }),
          set: (data: unknown) => { root.writes.push({ key, data }); root.deliver(key, data); },
        };
      },
      deliver(key: string, data: unknown) {
        for (const cb of [...(root.subs.get(key) ?? [])]) cb(data, 'k');
      },
    };
    state.roots.push(root);
    return root;
  }
  return { state, gun };
});

vi.mock('../swarmMesh.standalone', () => ({
  getSwarmMeshStandalone: () => ({ getStats: () => ({ phase: 'offline' }), getPeerId: () => 'peer-self' }),
}));

import { GunAdapter, GUN_RELEASE_FLUSH_MS } from '../transports/gunAdapter';
import { disposeGunRoot, setGunModuleLoader } from '../transports/gunRoot';
import { getGunPoolStats } from '../transports/gunPool';
import { MeshRelayLink, type RelayTransport } from '../meshRelayLink';
import { getGlobalCell, INVITE_KNOCK_TTL_MS, inviteKnockSlot } from '../globalCell';

const RELAYS = ['http://127.0.0.1:1/gun', 'http://127.0.0.1:2/gun', 'http://127.0.0.1:3/gun'];
const flush = () => vi.advanceTimersByTimeAsync(0);
const liveWires = () => fake.state.roots.flatMap(r => r.wires).filter(w => !w.closed).length;
const envelope = (over: Record<string, unknown> = {}) => ({ id: `m-${Math.random()}`, type: 'presence', payload: { ok: 1 }, from: 'peer-other', target: null, transport: 'gun', timestamp: Date.now(), ...over });

// Every adapter in this file builds its roots from the fake Gun.
beforeAll(() => { setGunModuleLoader(async () => ({ default: fake.gun })); });
afterAll(() => { setGunModuleLoader(null); });

beforeEach(() => {
  vi.useFakeTimers();
  fake.state.roots.length = 0;
  fake.state.failNext = 0;
});
afterEach(async () => {
  // Every test releases what it leased: after the flush delay the pool is empty.
  await vi.advanceTimersByTimeAsync(GUN_RELEASE_FLUSH_MS);
  expect(getGunPoolStats()).toEqual([]);
  vi.useRealTimers();
});

describe('GunAdapter lifecycle', () => {
  it('shares one start between two simultaneous starts', async () => {
    const a = new GunAdapter({ peers: RELAYS, graphKey: 'g' });
    const p1 = a.start({ peerId: 'peer-self' });
    const p2 = a.start({ peerId: 'peer-self' });
    expect(p2).toBe(p1);
    await p1;
    expect(fake.state.roots).toHaveLength(1);
    expect(liveWires()).toBe(3);
    expect(a.getStatus().state).toBe('ready');
    a.stop();
    await vi.advanceTimersByTimeAsync(GUN_RELEASE_FLUSH_MS);
    expect(liveWires()).toBe(0);
  });

  it('a stop during the import leaves nothing behind and keeps status idle', async () => {
    const a = new GunAdapter({ peers: RELAYS, graphKey: 'g', channelName: 'gl-test-1' });
    const states: string[] = [];
    a.onStatusChange(s => states.push(s.state));
    const p = a.start({ peerId: 'peer-self' });
    a.stop();
    await p;
    await vi.advanceTimersByTimeAsync(GUN_RELEASE_FLUSH_MS);
    expect(liveWires()).toBe(0);
    expect(a.getStatus().state).toBe('idle');
    expect(states.at(-1)).toBe('idle');
    expect(a.canSubmit()).toBe(false);
    // A stale completion opened no BroadcastChannel and sends nothing.
    expect(a.broadcastToAll('presence', {})).toBe(false);
  });

  it('stop then restart under the same id: the stale start releases only its own root', async () => {
    const a = new GunAdapter({ peers: RELAYS, graphKey: 'g' });
    const first = a.start({ peerId: 'peer-self' });
    a.stop();
    const second = a.start({ peerId: 'peer-self' });
    expect(second).not.toBe(first);
    await Promise.all([first, second]);
    await vi.advanceTimersByTimeAsync(GUN_RELEASE_FLUSH_MS);
    expect(a.getStatus().state).toBe('ready');
    expect(liveWires()).toBe(3);
    const received = vi.fn();
    a.onMessage('presence', received);
    const live = fake.state.roots.find(r => r.wires.some(w => !w.closed))!;
    live.deliver('g', envelope());
    expect(received).toHaveBeenCalledTimes(1);
    a.stop();
  });

  it('a changed peer id releases the old inbox and listens on the new one', async () => {
    const a = new GunAdapter({ peers: RELAYS, graphKey: 'inbox', inbox: true });
    await a.start({ peerId: 'peer-one' });
    await a.start({ peerId: 'peer-two' });
    await vi.advanceTimersByTimeAsync(GUN_RELEASE_FLUSH_MS);
    const received = vi.fn();
    a.onMessage('relay', received);
    const roots = fake.state.roots;
    const subscribed = roots.flatMap(r => [...r.subs.keys()]);
    expect(subscribed).toContain('inbox/peer-two');
    expect(subscribed).not.toContain('inbox/peer-one');
    for (const r of roots) r.deliver('inbox/peer-one', envelope({ type: 'relay', target: 'peer-one' }));
    expect(received).not.toHaveBeenCalled();
    for (const r of roots) r.deliver('inbox/peer-two', envelope({ type: 'relay', target: 'peer-two' }));
    expect(received).toHaveBeenCalledTimes(1);
    expect(liveWires()).toBe(3);
    a.stop();
  });

  it('a stopped owner receives nothing, even from callbacks Gun still holds', async () => {
    const a = new GunAdapter({ peers: RELAYS, graphKey: 'g' });
    await a.start({ peerId: 'peer-self' });
    const root = fake.state.roots[0];
    const held = [...root.subs.get('g')!];
    const received = vi.fn();
    a.onMessage('presence', received);
    a.stop();
    for (const cb of held) cb(envelope());
    expect(received).not.toHaveBeenCalled();
  });

  it('stop is idempotent and announces idle once', async () => {
    const a = new GunAdapter({ peers: RELAYS, graphKey: 'g' });
    await a.start({ peerId: 'peer-self' });
    const states: string[] = [];
    a.onStatusChange(s => states.push(s.state));
    a.stop();
    a.stop();
    expect(states).toEqual(['ready', 'idle']);
  });

  it('failed initialization retries once, releases partial resources and degrades', async () => {
    fake.state.failNext = 2;
    const a = new GunAdapter({ peers: RELAYS, graphKey: 'g' });
    const p = a.start({ peerId: 'peer-self' });
    await vi.advanceTimersByTimeAsync(2_000);
    await p;
    expect(a.getStatus().state).toBe('degraded');
    expect(liveWires()).toBe(0);
    a.stop();
  });

  it('a false broadcast result is not success: nothing to submit to returns false', () => {
    const a = new GunAdapter({ peers: RELAYS, graphKey: 'g' });
    expect(a.broadcastToAll('presence', {})).toBe(false);
    expect(a.send('presence', 'peer-x', {})).toBe(false);
  });
});

describe('disposeGunRoot', () => {
  it('closes every relay socket, clears retries and leaves pending hidden-tab timers nothing to open', () => {
    const root = fake.gun({ peers: RELAYS }) as unknown as { _: { opt: { peers: Record<string, unknown> } }; wires: Array<{ closed: boolean; onclose: unknown }> };
    const peers = Object.values(root._.opt.peers) as Array<{ url?: string; defer?: unknown }>;
    disposeGunRoot(root);
    expect(root.wires.every(w => w.closed && w.onclose === null)).toBe(true);
    expect(Object.keys(root._.opt.peers)).toHaveLength(0);
    // Gun's untracked hidden-tab timer calls open(peer): with no URL it opens nothing.
    expect(peers.every(p => p.url === undefined && p.defer === undefined)).toBe(true);
    disposeGunRoot(root); // twice is safe
  });

  it('also stops a peer whose socket closed and already left the peer table, retry still pending', async () => {
    const { createGunRoot } = await import('../transports/gunRoot');
    const root = createGunRoot(fake.gun as never, RELAYS) as { _: { opt: { peers: Record<string, { url?: string; defer?: unknown }> } } };
    const dropped = root._.opt.peers[RELAYS[0]];
    // Gun's bye handler removes a closed peer while its reconnect timer is pending.
    delete root._.opt.peers[RELAYS[0]];
    dropped.defer = setTimeout(() => { /* reconnect */ }, 2_000);
    disposeGunRoot(root);
    expect(dropped.url).toBeUndefined();
    expect(dropped.defer).toBeUndefined();
  });
});

describe('Global Cell invite knocks and registry writes', () => {
  type CellHarness = {
    sendInviteKnock(t: string): boolean;
    publishRegistry(c: string, s: string, p: unknown): boolean;
    flushPendingKnocks(): void;
    flushRegistry(): void;
    getPendingKnockTargets(): string[];
    gunAdapter: unknown;
    pendingKnocks: Map<string, number>;
    pendingRegistry: Map<string, unknown>;
  };
  const cell = () => getGlobalCell() as unknown as CellHarness;
  beforeEach(() => {
    cell().gunAdapter = null;
    cell().pendingKnocks.clear();
    cell().pendingRegistry.clear();
  });

  it('queues a knock while the adapter is still starting, then sends it to its own slot', () => {
    const broadcastToAll = vi.fn(() => true);
    cell().gunAdapter = { canSubmit: () => false, broadcastToAll };
    expect(cell().sendInviteKnock('peer-a')).toBe(false);
    expect(broadcastToAll).not.toHaveBeenCalled();
    expect(cell().getPendingKnockTargets()).toEqual(['peer-a']);
    cell().gunAdapter = { canSubmit: () => true, broadcastToAll };
    cell().flushPendingKnocks();
    expect(broadcastToAll).toHaveBeenCalledTimes(1);
    expect((broadcastToAll.mock.calls[0] as unknown[])[2]).toEqual({ slot: inviteKnockSlot('peer-self', 'peer-a') });
    expect(cell().getPendingKnockTargets()).toEqual([]);
  });

  it('a false broadcast result keeps the knock pending instead of counting as sent', () => {
    cell().gunAdapter = { canSubmit: () => true, broadcastToAll: () => false };
    expect(cell().sendInviteKnock('peer-a')).toBe(false);
    expect(cell().getPendingKnockTargets()).toEqual(['peer-a']);
  });

  it('keeps one knock per target with its original 30 s expiry', () => {
    const broadcastToAll = vi.fn(() => true);
    cell().sendInviteKnock('peer-a');
    vi.advanceTimersByTime(20_000);
    cell().sendInviteKnock('peer-a'); // repeat does not extend the expiry
    expect(cell().pendingKnocks.size).toBe(1);
    vi.advanceTimersByTime(INVITE_KNOCK_TTL_MS - 20_000 + 1);
    cell().gunAdapter = { canSubmit: () => true, broadcastToAll };
    cell().flushPendingKnocks();
    expect(broadcastToAll).not.toHaveBeenCalled();
    expect(cell().pendingKnocks.size).toBe(0);
  });

  it('holds registry writes (latest per slot) until a local submission succeeds', () => {
    const broadcastToAll = vi.fn(() => true);
    expect(cell().publishRegistry('public-cells', 'slot-1', 'v1')).toBe(false);
    expect(cell().publishRegistry('public-cells', 'slot-1', 'v2')).toBe(false);
    cell().gunAdapter = { canSubmit: () => true, broadcastToAll: () => false };
    expect(cell().publishRegistry('public-cells', 'slot-1', 'v3')).toBe(false);
    cell().gunAdapter = { canSubmit: () => true, broadcastToAll, onMessage: () => () => {} };
    cell().flushRegistry();
    expect(broadcastToAll.mock.calls).toEqual([['public-cells', 'v3', { slot: 'slot-1' }]]);
    expect(cell().pendingRegistry.size).toBe(0);
  });
});

describe('MeshRelayLink lifecycle', () => {
  function transport(): RelayTransport & { stop: ReturnType<typeof vi.fn>; send: ReturnType<typeof vi.fn> } {
    return {
      start: vi.fn(async () => {}),
      stop: vi.fn(),
      send: vi.fn(() => true),
      onMessage: () => () => {},
    } as never;
  }

  it('stop during start followed at once by a new start: the stale start releases its transport and drops its queue', async () => {
    const t1 = transport();
    const t2 = transport();
    const queue = [t1, t2];
    const link = new MeshRelayLink(async () => queue.shift()!);
    const first = link.ensureStarted('peer-self');
    link.send('peer-a', 'old');
    link.stop();
    const second = link.ensureStarted('peer-self');
    link.send('peer-b', 'new');
    await Promise.all([first, second]);
    expect(t1.stop).toHaveBeenCalledTimes(1);
    expect(t1.send).not.toHaveBeenCalled();
    expect(t2.stop).not.toHaveBeenCalled();
    expect(t2.send.mock.calls).toEqual([['mesh-relay', 'peer-b', 'new']]);
    expect(link.isStarted()).toBe(true);
    link.stop();
    expect(t2.stop).toHaveBeenCalledTimes(1);
    link.stop();
    expect(t2.stop).toHaveBeenCalledTimes(1);
  });

  it('concurrent starts for one peer share a single transport', async () => {
    const made: RelayTransport[] = [];
    const link = new MeshRelayLink(async () => { const t = transport(); made.push(t); return t; });
    await Promise.all([link.ensureStarted('peer-self'), link.ensureStarted('peer-self')]);
    expect(made).toHaveLength(1);
    link.stop();
  });
});

describe('shared Gun roots (gunPool)', () => {
  const coord = (graphKey: string, extra: Record<string, unknown> = {}) =>
    new GunAdapter({ peers: RELAYS, graphKey, trafficClass: 'coordination', ...extra });

  it('consumers of one traffic class share a root; torrent and other relay lists get their own', async () => {
    const cellA = coord('swarm-space/presence', { registryMode: true });
    const relay = coord('swarm-space/mesh-relay', { inbox: true });
    const roomPeers = coord('swarm-space/rooms/r/peers', { registryMode: true });
    const roomInbox = coord('swarm-space/rooms/r/inbox', { inbox: true });
    const torrent = new GunAdapter({ peers: RELAYS, graphKey: 'swarm-space/torrent', trafficClass: 'torrent' });
    const other = new GunAdapter({ peers: [RELAYS[0]], graphKey: 'x', trafficClass: 'coordination' });
    await Promise.all([cellA, relay, roomPeers, roomInbox, torrent].map(a => a.start({ peerId: 'peer-self' })));
    expect(fake.state.roots).toHaveLength(2);
    expect(liveWires()).toBe(6);
    await other.start({ peerId: 'peer-self' });
    expect(fake.state.roots).toHaveLength(3);
    for (const a of [cellA, relay, roomPeers, roomInbox, torrent, other]) a.stop();
    await vi.advanceTimersByTimeAsync(GUN_RELEASE_FLUSH_MS);
    expect(liveWires()).toBe(0);
  });

  it('concurrent acquisitions share one initialization', async () => {
    const adapters = Array.from({ length: 5 }, (_, i) => coord(`k${i}`));
    await Promise.all(adapters.map(a => a.start({ peerId: 'peer-self' })));
    expect(fake.state.roots).toHaveLength(1);
    adapters.forEach(a => a.stop());
  });

  it('keeps each consumer\'s messages, filters and status separate', async () => {
    const presence = coord('swarm-space/presence', { registryMode: true });
    const inbox = coord('swarm-space/mesh-relay', { inbox: true, maxAgeMs: 60_000 });
    await presence.start({ peerId: 'peer-self' });
    await inbox.start({ peerId: 'peer-self' });
    const gotPresence = vi.fn();
    const gotRelay = vi.fn();
    presence.onMessage('presence', gotPresence);
    inbox.onMessage('mesh-relay', gotRelay);
    const root = fake.state.roots[0];
    root.deliver('swarm-space/presence', envelope());
    root.deliver('swarm-space/mesh-relay/peer-self', envelope({ type: 'mesh-relay', target: 'peer-self' }));
    root.deliver('swarm-space/mesh-relay/peer-self', envelope({ type: 'mesh-relay', target: 'peer-self', timestamp: Date.now() - 120_000 }));
    expect(gotPresence).toHaveBeenCalledTimes(1);
    expect(gotRelay).toHaveBeenCalledTimes(1);
    presence.stop();
    expect(presence.getStatus().state).toBe('idle');
    expect(inbox.getStatus().state).not.toBe('idle');
    inbox.stop();
  });

  it('overlapping same-key subscribers: one leaving never silences the other', async () => {
    const oldOwner = coord('swarm-space/rooms/r/peers', { registryMode: true });
    const newOwner = coord('swarm-space/rooms/r/peers', { registryMode: true });
    await oldOwner.start({ peerId: 'peer-self' });
    await newOwner.start({ peerId: 'peer-self' });
    const got = vi.fn();
    newOwner.onMessage('room-presence', got);
    oldOwner.stop();
    const root = fake.state.roots[0];
    expect(root.offs).toEqual([]);
    root.deliver('swarm-space/rooms/r/peers', envelope({ type: 'room-presence' }));
    expect(got).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(GUN_RELEASE_FLUSH_MS);
    expect(root.offs).toEqual([]);
    root.deliver('swarm-space/rooms/r/peers', envelope({ type: 'room-presence' }));
    expect(got).toHaveBeenCalledTimes(2);
    newOwner.stop();
    await vi.advanceTimersByTimeAsync(GUN_RELEASE_FLUSH_MS);
    expect(root.offs).toEqual(['swarm-space/rooms/r/peers']);
  });

  it('releasing one consumer keeps the sockets; the last release closes them after the flush delay', async () => {
    const a = coord('a');
    const b = coord('b');
    await a.start({ peerId: 'peer-self' });
    await b.start({ peerId: 'peer-self' });
    a.stop();
    await vi.advanceTimersByTimeAsync(GUN_RELEASE_FLUSH_MS * 2);
    expect(liveWires()).toBe(3);
    b.stop();
    expect(liveWires()).toBe(3); // a last leave write still gets out
    // Re-acquired inside the flush window: the same root is kept.
    const c = coord('c');
    await c.start({ peerId: 'peer-self' });
    await vi.advanceTimersByTimeAsync(GUN_RELEASE_FLUSH_MS * 2);
    expect(fake.state.roots).toHaveLength(1);
    expect(liveWires()).toBe(3);
    c.stop();
    await vi.advanceTimersByTimeAsync(GUN_RELEASE_FLUSH_MS);
    expect(liveWires()).toBe(0);
  });

  it('a failed initialization is not reused: the next acquisition builds a fresh root', async () => {
    fake.state.failNext = 2;
    const a = coord('a');
    const p = a.start({ peerId: 'peer-self' });
    await vi.advanceTimersByTimeAsync(2_000);
    await p;
    expect(a.getStatus().state).toBe('degraded');
    const b = coord('b');
    await b.start({ peerId: 'peer-self' });
    expect(b.getStatus().state).toBe('ready');
    expect(liveWires()).toBe(3);
    a.stop();
    b.stop();
  });

  it('room joins and stalled routes add no roots once the Global Cell holds one', async () => {
    const { joinRoomGraph, leaveRoomGraph, setRoomGraphTransportFactory } = await import('@/lib/streaming/roomGraph');
    const { defaultRelayTransportFactory } = await import('../meshRelayLink');
    setRoomGraphTransportFactory(async (options) => new GunAdapter({ peers: RELAYS, ...options, trafficClass: 'coordination' }) as never);
    const cellAdapter = coord('swarm-space/presence', { registryMode: true });
    await cellAdapter.start({ peerId: 'peer-self' });
    for (let i = 0; i < 10; i++) {
      joinRoomGraph(`room-${i % 3}`, 'peer-self');
      await flush();
      leaveRoomGraph();
    }
    joinRoomGraph('room-x', 'peer-self');
    await flush();
    expect(fake.state.roots).toHaveLength(1);
    expect(liveWires()).toBe(3);
    leaveRoomGraph();
    setRoomGraphTransportFactory(null);
    // The default stalled-dial transport is a coordination adapter on GUN_RELAYS;
    // here we only check it is pooled by class, not a private root.
    const relay = (await defaultRelayTransportFactory()) as unknown as { options: { trafficClass?: string } };
    expect(relay.options.trafficClass).toBe('coordination');
    cellAdapter.stop();
  });
});
