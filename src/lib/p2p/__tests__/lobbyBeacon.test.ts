import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../swarmMesh.standalone', () => ({ getSwarmMeshStandalone: () => { throw new Error('not used'); } }));

import {
  LOBBY_CLAIM_INTERVAL_CONNECTED_MS,
  LOBBY_CLAIM_INTERVAL_ISOLATED_MS,
  LOBBY_DIALS_PER_LIST,
  LOBBY_FLUSH_MS,
  LOBBY_HOLD_MS,
  LOBBY_PROBE_INTERVAL_CONNECTED_MS,
  LOBBY_PROBE_TTL_MS,
  LOBBY_REST_MS,
  LOBBY_SHARED_PEERS,
  LOBBY_PROBE_INTERVAL_MS,
  LOBBY_SLOT_COUNT,
  LOBBY_TARGET_LINKS,
  LOBBY_UNHEARD_MS,
  LobbyBeacon,
  lobbySlotId,
  parseLobbyHello,
  slotsToClaim,
  type LobbyHello,
  type LobbyMesh,
} from '../lobbyBeacon';

type Handler = (...args: unknown[]) => void;

class Emitter {
  private handlers = new Map<string, Handler[]>();
  on(event: string, fn: Handler): void {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]);
  }
  emit(event: string, ...args: unknown[]): void {
    for (const fn of this.handlers.get(event) ?? []) fn(...args);
  }
}

/** A tiny signaling server: ids are unique, connect() reaches the holder. */
class FakeSignaling {
  peers = new Map<string, FakePeer>();
  /** Every id somebody tried to register, and every message sent over a connection. */
  made: string[] = [];
  sent: Array<{ to: string; msg: LobbyHello }> = [];
  /** No direct connection to these comes about: they only hear of the dial, over signaling. */
  unreachable = new Set<string>();
  /** How long a dial to one of those takes to fail, as PeerJS says it: an error, then a close. */
  failsAfterMs = Infinity;
  make = async (id: string) => { this.made.push(id); return new FakePeer(this, id); };
  slots(): number[] { return [0, 1, 2, 3].filter((i) => this.peers.has(lobbySlotId(i))); }
}

class FakeConn extends Emitter {
  static delayMs = 0;
  /** What was sent this shortly before the peer is destroyed is lost, like a data channel's buffer. */
  static bufferMs = 50;
  other!: FakeConn;
  metadata?: unknown;
  private closed = false;
  private abortedAt = Infinity;
  constructor(public peer: string, private server: FakeSignaling) { super(); }
  send(data: unknown): void {
    const at = Date.now();
    this.server.sent.push({ to: this.peer, msg: JSON.parse(String(data)) as LobbyHello });
    this.later(() => { if (this.abortedAt - at >= FakeConn.bufferMs) this.other.emit('data', data); });
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.emit('close');
    if (this.other) this.later(() => this.other.close());
  }
  abort(): void { this.abortedAt = Date.now(); this.close(); }
  private later(fn: () => void): void {
    if (FakeConn.delayMs) setTimeout(fn, FakeConn.delayMs);
    else queueMicrotask(fn);
  }
}

class FakePeer extends Emitter {
  destroyed = false;
  private conns: FakeConn[] = [];
  constructor(private server: FakeSignaling, public id: string) {
    super();
    // Opens on a later turn, like a real signaling round trip.
    setTimeout(() => {
      if (this.destroyed) return;
      if (server.peers.has(id)) { this.emit('error', { type: 'unavailable-id' }); return; }
      server.peers.set(id, this);
      this.emit('open');
    }, 1);
  }
  connect(target: string, options?: Record<string, unknown>): FakeConn {
    const mine = new FakeConn(target, this.server);
    this.conns.push(mine);
    queueMicrotask(() => {
      const holder = this.server.peers.get(target);
      if (!holder || holder.destroyed) {
        this.emit('error', { type: 'peer-unavailable', message: `Could not connect to peer ${target}` });
        return;
      }
      const theirs = new FakeConn(this.id, this.server);
      theirs.metadata = options?.metadata;
      if (this.server.unreachable.has(target)) {
        holder.emit('connection', theirs);
        if (this.server.failsAfterMs < Infinity) setTimeout(() => { mine.emit('error', { type: 'negotiation-failed' }); mine.close(); }, this.server.failsAfterMs);
        return;
      }
      holder.conns.push(theirs);
      mine.other = theirs;
      theirs.other = mine;
      holder.emit('connection', theirs);
      mine.emit('open');
      theirs.emit('open');
    });
    return mine;
  }
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.server.peers.get(this.id) === this) this.server.peers.delete(this.id);
    for (const conn of this.conns) conn.abort();
  }
}

interface FakeMesh extends LobbyMesh {
  dials: string[];
  connected: string[];
  knocks: string[];
  relays: Array<[via: string, newcomer: string]>;
}

function fakeMesh(peerId: string, connected: string[] = []): FakeMesh {
  const dials: string[] = [];
  const knocks: string[] = [];
  const relays: FakeMesh['relays'] = [];
  return {
    dials,
    connected,
    knocks,
    relays,
    getSignalingEndpoint: () => ({ id: 'cloud' }),
    getPhase: () => 'online',
    getPeerId: () => peerId,
    getConnectedPeerIds: () => connected,
    isBlocked: () => false,
    isKeptApart: () => false,
    isAutoConnectEnabled: () => true,
    dialViaBus: (id: string) => { dials.push(id); return true; },
    knockBack: (id: string) => { knocks.push(id); return true; },
    relayKnock: (via: string, id: string) => { relays.push([via, id]); return true; },
  };
}

/** Enough links not to look for more. */
const LINKS = Array.from({ length: LOBBY_TARGET_LINKS }, (_, i) => `peer-link${i}`);

/** A holder of an older version: answers every hello, but does not say how long it has held. */
async function oldHolder(server: FakeSignaling, slot: number, peerId = `peer-old${slot}`): Promise<FakePeer> {
  const peer = await server.make(lobbySlotId(slot));
  peer.on('connection', (conn) => (conn as FakeConn).on('data', () => (conn as FakeConn).send(JSON.stringify({ type: 'lobby-hello', peerId, covers: true }))));
  await flush();
  return peer;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await vi.advanceTimersByTimeAsync(1);
}

describe('lobby beacon', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); FakeConn.delayMs = 0; });

  it('parses only well-formed hellos', () => {
    expect(parseLobbyHello('{"type":"lobby-hello","peerId":"peer-abc123"}')).toEqual({ type: 'lobby-hello', peerId: 'peer-abc123' });
    expect(parseLobbyHello({ type: 'lobby-hello', peerId: 'peer-abc123' })).not.toBeNull();
    expect(parseLobbyHello({ type: 'lobby-hello', peerId: 'not a peer' })).toBeNull();
    expect(parseLobbyHello({ type: 'other', peerId: 'peer-abc123' })).toBeNull();
    expect(parseLobbyHello('nonsense')).toBeNull();
  });

  it('tries every slot', () => {
    expect(slotsToClaim().sort()).toEqual(Array.from({ length: LOBBY_SLOT_COUNT }, (_, i) => i));
  });

  it('lets a brand-new node find a connected node with no Gun at all', async () => {
    const server = new FakeSignaling();
    const t = 0;
    const veteranMesh = fakeMesh('peer-veteran0001', ['peer-friend00001']);
    const veteran = new LobbyBeacon(() => veteranMesh, server.make, () => t);
    veteran.start();
    await flush();
    expect(veteran.heldSlot()).not.toBeNull();
    expect(server.peers.has(lobbySlotId(veteran.heldSlot()!))).toBe(true);

    const newcomerMesh = fakeMesh('peer-newcomer001');
    const newcomer = new LobbyBeacon(() => newcomerMesh, server.make, () => t);
    newcomer.start();
    await flush();

    // The holder, and the peer it is connected to: not everybody on the holder alone.
    expect(newcomerMesh.dials).toEqual(['peer-veteran0001', 'peer-friend00001']);
    // The other ends dial too: the holder itself, and its friend, whom it tells.
    expect(veteranMesh.knocks).toEqual(['peer-newcomer001']);
    expect(veteranMesh.relays).toEqual([['peer-friend00001', 'peer-newcomer001']]);
    veteran.stop();
    newcomer.stop();
  });

  it('does not dial a hello that arrives after Auto-connect was switched off', async () => {
    const server = new FakeSignaling();
    const veteranMesh = fakeMesh('peer-veteran0002', ['peer-friend00002']);
    const veteran = new LobbyBeacon(() => veteranMesh, server.make, () => 0);
    veteran.start();
    await flush();

    let auto = true;
    const newcomerMesh = { ...fakeMesh('peer-newcomer002'), isAutoConnectEnabled: () => auto };
    const dials: string[] = [];
    newcomerMesh.dialViaBus = (id: string) => { dials.push(id); return true; };
    const newcomer = new LobbyBeacon(() => newcomerMesh, server.make, () => 0);
    newcomer.start();
    auto = false; // switched off while the probe is still opening
    await flush();
    expect(dials).toEqual([]);
    veteran.stop();
    newcomer.stop();
  });

  it('lets two newcomers find each other', async () => {
    const server = new FakeSignaling();
    let t = 0;
    const aMesh = fakeMesh('peer-aaaaaaaa0001');
    const a = new LobbyBeacon(() => aMesh, server.make, () => t);
    a.start();
    await flush();
    const bMesh = fakeMesh('peer-bbbbbbbb0001');
    const b = new LobbyBeacon(() => bMesh, server.make, () => t);
    b.start();
    await flush();

    expect(a.heldSlot()).not.toBe(b.heldSlot());
    expect(bMesh.dials).toContain('peer-aaaaaaaa0001');

    // A's next probe also reaches B.
    for (let i = 0; i < 4; i++) {
      t += LOBBY_PROBE_INTERVAL_MS / 3;
      await vi.advanceTimersByTimeAsync(LOBBY_PROBE_INTERVAL_MS / 3);
    }
    await flush();
    expect(aMesh.dials).toContain('peer-bbbbbbbb0001');
    a.stop();
    b.stop();
  });

  it('does not probe while Auto-connect is off and lets the slot go when the mesh goes off', async () => {
    const server = new FakeSignaling();
    const holderMesh = fakeMesh('peer-holder00001', ['peer-x0000000001']);
    const holder = new LobbyBeacon(() => holderMesh, server.make, () => 0);
    holder.start();
    await flush();

    const quietMesh = { ...fakeMesh('peer-quiet000001'), isAutoConnectEnabled: () => false };
    const dials: string[] = [];
    quietMesh.dialViaBus = (id: string) => { dials.push(id); return true; };
    const quiet = new LobbyBeacon(() => quietMesh, server.make, () => 0);
    quiet.start();
    await flush();
    expect(dials).toEqual([]);

    const slot = holder.heldSlot()!;
    let phase = 'online';
    const goingOff = { ...fakeMesh('peer-leaving0001'), getPhase: () => phase };
    const leaving = new LobbyBeacon(() => goingOff, server.make, () => 0);
    holder.stop();
    expect(server.peers.has(lobbySlotId(slot))).toBe(false);
    leaving.start();
    await flush();
    expect(leaving.heldSlot()).not.toBeNull();
    phase = 'off';
    leaving.tick();
    expect(leaving.heldSlot()).toBeNull();
    leaving.stop();
    quiet.stop();
  });

  it('moves its slot along when the mesh changes signaling servers', async () => {
    const servers = { nearby: new FakeSignaling(), cloud: new FakeSignaling() };
    let on: keyof typeof servers = 'nearby';
    const mesh = { ...fakeMesh('peer-mover000001', ['peer-friend00001']), getSignalingEndpoint: () => ({ id: on }) };
    const lobby = new LobbyBeacon(() => mesh, id => servers[on].make(id), () => 0);
    lobby.start();
    await flush();
    expect(servers.nearby.peers.size).toBe(1);
    // The mesh is online before and after, so no tick sees it away.
    on = 'cloud';
    lobby.tick();
    await flush();
    expect(servers.nearby.peers.size).toBe(0);
    expect(servers.cloud.peers.has(lobbySlotId(lobby.heldSlot()!))).toBe(true);
    lobby.stop();
  });

  /** Beacons on the fake timers' clock. */
  function clock() {
    return { now: () => Date.now(), run: async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); await flush(); } };
  }

  it('reads the optional parts of a hello, and drops what is malformed', () => {
    const many = Array.from({ length: 20 }, (_, i) => `peer-many${i}`);
    expect(parseLobbyHello({ type: 'lobby-hello', peerId: 'peer-abc123', peers: many })?.peers).toHaveLength(LOBBY_SHARED_PEERS);
    expect(parseLobbyHello({ type: 'lobby-hello', peerId: 'peer-abc123', peers: ['peer-good1', 'bad id', 7, 'peer-good1'], leaving: 'x', covers: 1, wants: 'no', replace: 1, released: 'true', heldMs: '5' }))
      .toEqual({ type: 'lobby-hello', peerId: 'peer-abc123', peers: ['peer-good1'] });
    for (const heldMs of [-1, NaN, Infinity, null]) expect(parseLobbyHello({ type: 'lobby-hello', peerId: 'peer-abc123', heldMs })).not.toHaveProperty('heldMs');
    const full = { type: 'lobby-hello', peerId: 'peer-abc123', peers: [], heldMs: 0, wants: false, leaving: true, covers: false, replace: true, released: false };
    expect(parseLobbyHello(JSON.stringify(full))).toEqual(full);
  });

  it('dials only a few of a long list, never itself, blocked or connected peers', async () => {
    const server = new FakeSignaling();
    const friends = Array.from({ length: 12 }, (_, i) => `peer-friend${i}`);
    const holder = new LobbyBeacon(() => fakeMesh('peer-holder1', friends), server.make, () => 0);
    holder.start();
    await flush();
    const mesh = { ...fakeMesh('peer-newcomer1'), isBlocked: (id: string) => id !== 'peer-holder1' && Number(id.slice(11)) % 2 === 0 };
    const newcomer = new LobbyBeacon(() => mesh, server.make, () => 0);
    newcomer.start();
    await flush();
    expect(mesh.dials[0]).toBe('peer-holder1');
    expect(mesh.dials.length).toBeLessThanOrEqual(1 + LOBBY_DIALS_PER_LIST);
    expect(mesh.dials.slice(1).every((id) => Number(id.slice(11)) % 2 === 1)).toBe(true);
    holder.stop();
    newcomer.stop();
  });

  it('keeps asking while it has only the holder, and stops once it has enough links', async () => {
    const server = new FakeSignaling();
    const c = clock();
    const holderMesh = fakeMesh('peer-holder1', ['peer-newcomer1']);
    const holder = new LobbyBeacon(() => holderMesh, server.make, c.now);
    holder.start();
    await flush();
    const mesh = fakeMesh('peer-newcomer1', ['peer-holder1']);
    const node = new LobbyBeacon(() => mesh, server.make, c.now);
    node.start();
    await flush();
    expect(mesh.dials).toEqual([]);
    holderMesh.connected.push('peer-later1');
    // The holder may be resting when it asks first.
    await c.run(3 * LOBBY_PROBE_INTERVAL_CONNECTED_MS + LOBBY_PROBE_TTL_MS);
    expect(mesh.dials).toEqual(['peer-later1']);

    mesh.connected.push('peer-later1', 'peer-other1');
    holderMesh.connected.push('peer-later2');
    await c.run(10 * 60_000);
    expect(mesh.dials).toEqual(['peer-later1']);
    holder.stop();
    node.stop();
  });

  it('keeps the slot while nobody else can answer newcomers', async () => {
    const server = new FakeSignaling();
    const c = clock();
    const only = new LobbyBeacon(() => fakeMesh('peer-first1', ['peer-x1', 'peer-x2', 'peer-x3']), server.make, c.now);
    only.start();
    await flush();
    const slot = only.heldSlot();
    await c.run(3 * LOBBY_HOLD_MS);
    expect(only.heldSlot()).toBe(slot);
    only.stop();
  });

  it.each([
    ['one after the other', 5_000, 0],
    ['at the same moment', 0, 0],
    ['at the same moment, over a slow link', 0, 100],
    ['at the same moment, over a very slow link', 0, 4_000],
  ])('holders who claimed %s take turns, and the lobby is never empty', async (_name, apart, delay) => {
    FakeConn.delayMs = delay;
    const server = new FakeSignaling();
    const c = clock();
    const first = new LobbyBeacon(() => fakeMesh('peer-first1', ['peer-second1', 'peer-x2', 'peer-x3']), server.make, c.now);
    first.start();
    if (apart) await c.run(apart);
    const second = new LobbyBeacon(() => fakeMesh('peer-second1', ['peer-first1', 'peer-x2', 'peer-x3']), server.make, c.now);
    second.start();
    await flush();
    expect(second.heldSlot()).not.toBeNull();
    let firstLeft = false;
    let firstBack = false;
    let secondLeft = false;
    for (let i = 0; i < 400; i++) {
      await c.run(5_000);
      const held = [first, second].filter((b) => b.heldSlot() !== null).length;
      expect(held).toBeGreaterThan(0);
      if (first.heldSlot() === null) firstLeft = true;
      else if (firstLeft) firstBack = true;
      if (second.heldSlot() === null) secondLeft = true;
    }
    expect({ firstLeft, firstBack, secondLeft }).toEqual({ firstLeft: true, firstBack: true, secondLeft: true });
    first.stop();
    second.stop();
  });

  it('claims again at once when it is cut off while resting', async () => {
    const server = new FakeSignaling();
    const c = clock();
    const mesh = fakeMesh('peer-first1', ['peer-x1', 'peer-x2', 'peer-x3']);
    const node = new LobbyBeacon(() => mesh, server.make, c.now);
    node.start();
    await flush();
    // Somebody with a slot from an older version, which never lets go.
    const free = [0, 1, 2, 3].find((i) => i !== node.heldSlot())!;
    await oldHolder(server, free);
    for (let i = 0; i < 200 && node.heldSlot() !== null; i++) await c.run(5_000);
    expect(node.heldSlot()).toBeNull();
    mesh.connected.length = 0;
    await c.run(LOBBY_REST_MS / 2);
    expect(node.heldSlot()).not.toBeNull();
    node.stop();
  });

  it('a probe that has already gone does not cost the holder its slot', async () => {
    const server = new FakeSignaling();
    const node = new LobbyBeacon(() => fakeMesh('peer-first1', ['peer-x1']), server.make, () => 0);
    node.start();
    await flush();
    const slot = node.heldSlot()!;
    server.peers.get(lobbySlotId(slot))!.emit('error', { type: 'peer-unavailable' });
    expect(node.heldSlot()).toBe(slot);
    node.stop();
  });

  async function hold(beacon: LobbyBeacon, slot: number): Promise<void> {
    // Without its own ticks it neither picks a slot at random nor asks to leave by itself.
    vi.spyOn(beacon, 'tick').mockImplementation(() => {});
    beacon.start();
    void (beacon as unknown as { tryHold(slot: number): Promise<boolean> }).tryHold(slot);
    await flush();
    expect(beacon.heldSlot()).toBe(slot);
  }

  /** One holder a mesh in slots 0, 1, …, the first one the oldest, bound by no promise. */
  async function fullLobby(server: FakeSignaling, meshes: LobbyMesh[]): Promise<LobbyBeacon[]> {
    const holders: LobbyBeacon[] = [];
    for (const mesh of meshes) {
      const holder = new LobbyBeacon(() => mesh, server.make);
      await hold(holder, holders.length);
      holders.push(holder);
      await vi.advanceTimersByTimeAsync(1_000);
    }
    return holders;
  }
  const holderMeshes = () => [1, 2, 3, 4].map((i) => fakeMesh(`peer-holder${i}`, [...LINKS]));
  const heldSlots = (beacons: LobbyBeacon[]) => beacons.map((b) => b.heldSlot());

  it('hands the slot held longest to the newest node when all are taken', async () => {
    const server = new FakeSignaling();
    const meshes = holderMeshes();
    const holders = await fullLobby(server, meshes);
    await vi.advanceTimersByTimeAsync(LOBBY_HOLD_MS);
    const mesh = fakeMesh('peer-newest1', [...LINKS]);
    const newest = new LobbyBeacon(() => mesh, server.make);
    newest.start();
    await flush();
    await vi.advanceTimersByTimeAsync(0);
    // Given up at once, but the slot peer lives until its yes has left.
    expect(heldSlots(holders)).toEqual([null, 1, 2, 3]);
    expect(server.slots()).toEqual([0, 1, 2, 3]);
    await vi.advanceTimersByTimeAsync(LOBBY_FLUSH_MS);
    expect(server.slots()).toEqual([1, 2, 3]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(newest.heldSlot()).toBe(0);
    // Everybody has enough links: rotating dials nobody.
    for (const m of [mesh, ...meshes]) expect([m.dials, m.knocks, m.relays]).toEqual([[], [], []]);
    [newest, ...holders].forEach((b) => b.stop());
  });

  it('asks nobody who has not held long enough', async () => {
    const server = new FakeSignaling();
    const holders = await fullLobby(server, holderMeshes());
    const newest = new LobbyBeacon(() => fakeMesh('peer-newest1', [...LINKS]), server.make);
    newest.start();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(heldSlots(holders)).toEqual([0, 1, 2, 3]);
    expect(server.sent.some(({ msg }) => msg.replace)).toBe(false);
    [newest, ...holders].forEach((b) => b.stop());
  });

  it('has a single winner when two take over at the same moment', async () => {
    FakeConn.delayMs = 100; // both have heard everybody before either asks
    const server = new FakeSignaling();
    const holders = await fullLobby(server, holderMeshes());
    await vi.advanceTimersByTimeAsync(LOBBY_HOLD_MS);
    const rivals = ['peer-rival1', 'peer-rival2'].map((id) => new LobbyBeacon(() => fakeMesh(id, [...LINKS]), server.make));
    rivals.forEach((b) => b.start());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(server.sent.filter(({ msg }) => msg.replace)).toHaveLength(2);
    expect(server.sent.filter(({ msg }) => msg.released)).toHaveLength(1);
    expect(heldSlots(holders)).toEqual([null, 1, 2, 3]);
    expect(heldSlots(rivals).filter((slot) => slot !== null)).toEqual([0]);
    [...rivals, ...holders].forEach((b) => b.stop());
  });

  it('takes the next-oldest slot when older holders cannot hand over', async () => {
    const server = new FakeSignaling();
    await oldHolder(server, 0);
    await oldHolder(server, 1);
    // Isolated: whoever is alone keeps being reachable.
    const loner = new LobbyBeacon(() => fakeMesh('peer-loner1'), server.make);
    await hold(loner, 2);
    await vi.advanceTimersByTimeAsync(1_000);
    const next = new LobbyBeacon(() => fakeMesh('peer-next1', [...LINKS]), server.make);
    await hold(next, 3);
    await vi.advanceTimersByTimeAsync(LOBBY_HOLD_MS);
    const newest = new LobbyBeacon(() => fakeMesh('peer-newest1', [...LINKS]), server.make);
    newest.start();
    await vi.advanceTimersByTimeAsync(5_000);
    // The old versions are not even asked; the loner is, and refuses.
    expect(server.sent.filter(({ msg }) => msg.replace).map(({ to }) => to)).toEqual([lobbySlotId(2), lobbySlotId(3)]);
    expect(heldSlots([loner, next, newest])).toEqual([2, null, 3]);
    [loner, next, newest].forEach((b) => b.stop());
  });

  it('leaves on the promise of the latest holder, and binds nobody else', async () => {
    const server = new FakeSignaling();
    const holders = await fullLobby(server, holderMeshes());
    await vi.advanceTimersByTimeAsync(LOBBY_HOLD_MS);
    server.sent.length = 0;
    vi.mocked(holders[0].tick).mockRestore();
    holders[0].tick();
    await flush();
    expect(server.sent.filter(({ msg }) => msg.leaving).map(({ to }) => to)).toEqual([lobbySlotId(3)]);
    expect(heldSlots(holders)).toEqual([null, 1, 2, 3]);
    holders.forEach((b) => b.stop());
  });

  it('a holder who promised to stay promises nobody else, and hands over to nobody', async () => {
    const server = new FakeSignaling();
    const holders = await fullLobby(server, holderMeshes());
    await vi.advanceTimersByTimeAsync(LOBBY_HOLD_MS);
    const probe = await server.make('lobbyprobe-test');
    await flush();
    const answers: LobbyHello[] = [];
    const conn = probe.connect(lobbySlotId(0));
    conn.on('data', (raw) => answers.push(parseLobbyHello(raw)!));
    await flush();
    conn.send(JSON.stringify({ type: 'lobby-hello', peerId: 'peer-asker1', leaving: true, wants: false }));
    await flush();
    conn.send(JSON.stringify({ type: 'lobby-hello', peerId: 'peer-asker2', leaving: true, wants: false }));
    await flush();
    conn.send(JSON.stringify({ type: 'lobby-hello', peerId: 'peer-asker2', replace: true, wants: false }));
    await flush();
    expect(answers.map((a) => [a.covers, a.released])).toEqual([[true, undefined], [false, undefined], [undefined, false]]);
    expect(holders[0].heldSlot()).toBe(0);
    holders.forEach((b) => b.stop());
  });

  it('asks every slot, and dials what all the holders name, each peer once', async () => {
    const server = new FakeSignaling();
    const meshes = [fakeMesh('peer-holder1', ['peer-shared1', 'peer-one1']), fakeMesh('peer-holder2', ['peer-shared1', 'peer-two1'])];
    const holders = await fullLobby(server, meshes);
    const mesh = fakeMesh('peer-newcomer1');
    const newcomer = new LobbyBeacon(() => mesh, server.make);
    newcomer.start();
    await flush();
    expect([...mesh.dials].sort()).toEqual(['peer-holder1', 'peer-holder2', 'peer-one1', 'peer-shared1', 'peer-two1']);
    for (const m of meshes) {
      expect(m.knocks).toEqual(['peer-newcomer1']);
      expect([...m.relays].sort()).toEqual(m.connected.map((id) => [id, 'peer-newcomer1']).sort());
    }
    // Everything answered or proved empty: the probe does not linger.
    expect([...server.peers.keys()].filter((id) => id.startsWith('lobbyprobe-'))).toEqual([]);
    [newcomer, ...holders].forEach((b) => b.stop());
  });

  it('reaches all four holders in one probe', async () => {
    const server = new FakeSignaling();
    const meshes = holderMeshes();
    const holders = await fullLobby(server, meshes);
    const mesh = fakeMesh('peer-newcomer1');
    const newcomer = new LobbyBeacon(() => mesh, server.make);
    newcomer.start();
    await flush();
    expect(meshes.map((m) => m.knocks)).toEqual(meshes.map(() => ['peer-newcomer1']));
    [newcomer, ...holders].forEach((b) => b.stop());
  });

  it('has exactly those peers knock whom the newcomer dials from a long list', async () => {
    const server = new FakeSignaling();
    const holderMesh = fakeMesh('peer-holder1', Array.from({ length: 12 }, (_, i) => `peer-friend${i}`));
    const [holder] = await fullLobby(server, [holderMesh]);
    const mesh = fakeMesh('peer-newcomer1');
    const newcomer = new LobbyBeacon(() => mesh, server.make);
    newcomer.start();
    await flush();
    expect(holderMesh.relays).toHaveLength(LOBBY_DIALS_PER_LIST);
    expect(holderMesh.relays.map(([via]) => via)).toEqual(mesh.dials.slice(1));
    holder.stop();
    newcomer.stop();
  });

  it('knocks only for hellos that look for peers, once per connection', async () => {
    const server = new FakeSignaling();
    const holderMesh = fakeMesh('peer-holder1', ['peer-friend1']);
    const [holder] = await fullLobby(server, [holderMesh]);
    const probe = await server.make('lobbyprobe-test');
    await flush();
    const say = async (...hellos: Array<Partial<LobbyHello>>) => {
      const conn = probe.connect(lobbySlotId(0));
      await flush();
      for (const hello of hellos) conn.send(JSON.stringify({ type: 'lobby-hello', peerId: 'peer-asker1', ...hello }));
      await flush();
      return holderMesh.knocks.splice(0).length + holderMesh.relays.splice(0).length;
    };
    expect(await say({ wants: false })).toBe(0);
    expect(await say({ leaving: true })).toBe(0);
    expect(await say({ replace: true })).toBe(0);
    expect(await say({ leaving: true, wants: true })).toBe(2);
    expect(await say({}, {})).toBe(2); // older versions do not say
    holder.stop();
  });

  it('neither shares nor dials peers who are kept apart', async () => {
    const server = new FakeSignaling();
    const holderMesh = { ...fakeMesh('peer-holder1', ['peer-apart1', 'peer-friend1', 'peer-friend2']), isKeptApart: (id: string) => id === 'peer-apart1' };
    const [holder] = await fullLobby(server, [holderMesh]);
    const mesh = { ...fakeMesh('peer-newcomer1'), isKeptApart: (id: string) => id === 'peer-friend2' };
    const newcomer = new LobbyBeacon(() => mesh, server.make);
    newcomer.start();
    await flush();
    expect(server.sent.flatMap(({ msg }) => msg.peers ?? []).sort()).toEqual(['peer-friend1', 'peer-friend2']);
    expect(holderMesh.relays.map(([via]) => via)).not.toContain('peer-apart1');
    expect(mesh.dials).toEqual(['peer-holder1', 'peer-friend1']);
    holder.stop();
    newcomer.stop();
  });

  it('stays out of the lobby while Auto-connect is off', async () => {
    const server = new FakeSignaling();
    let auto = false;
    const node = new LobbyBeacon(() => ({ ...fakeMesh('peer-quiet1'), isAutoConnectEnabled: () => auto }), server.make);
    node.start();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(server.made).toEqual([]);
    auto = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(node.heldSlot()).not.toBeNull();
    auto = false;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(node.heldSlot()).toBeNull();
    expect(server.peers.size).toBe(0);
    node.stop();
  });

  it('closes a slot it handed over even when it is stopped meanwhile', async () => {
    const server = new FakeSignaling();
    const [holder] = await fullLobby(server, [fakeMesh('peer-holder1', [...LINKS])]);
    await vi.advanceTimersByTimeAsync(LOBBY_HOLD_MS);
    const probe = await server.make('lobbyprobe-test');
    await flush();
    const conn = probe.connect(lobbySlotId(0));
    await flush();
    conn.send(JSON.stringify({ type: 'lobby-hello', peerId: 'peer-asker1', replace: true }));
    await flush();
    expect(holder.heldSlot()).toBeNull();
    holder.stop();
    await vi.advanceTimersByTimeAsync(LOBBY_FLUSH_MS);
    expect(server.slots()).toEqual([]);
  });

  it('asks ever less often while connected and no slot is to be had, but not when isolated', async () => {
    const server = new FakeSignaling();
    for (let slot = 0; slot < LOBBY_SLOT_COUNT; slot++) await oldHolder(server, slot);
    const attempts = async (connected: string[], ms: number) => {
      const node = new LobbyBeacon(() => fakeMesh('peer-late1', connected), server.make);
      server.made.length = 0;
      node.start();
      await vi.advanceTimersByTimeAsync(ms);
      node.stop();
      return server.made.filter((id) => id.startsWith('swarm-lobby')).length / LOBBY_SLOT_COUNT;
    };
    // At 0, 1, 3, 7, 15, 25, 35, 45 and 55 minutes.
    expect(await attempts([...LINKS], 60 * 60_000 - 10_000)).toBe(9);
    expect(await attempts([], 10 * LOBBY_CLAIM_INTERVAL_ISOLATED_MS - 5_000)).toBe(10);
  });

  it.each([
    ['fast', 0, 10, 4 * LOBBY_HOLD_MS],
    ['slow', 100, 10, 4 * LOBBY_HOLD_MS],
    // Asking takes four trips of four seconds, and often comes at a bad moment.
    ['very slow', 4_000, 5, 15 * LOBBY_HOLD_MS],
  ])('six nodes rotate through the slots over %s links, and the lobby is never empty', async (_name, delay, minTurns, maxHold) => {
    FakeConn.delayMs = delay;
    const server = new FakeSignaling();
    const ids = Array.from({ length: 6 }, (_, i) => `peer-node${i}`);
    const nodes = ids.map((id) => new LobbyBeacon(() => fakeMesh(id, ids.filter((other) => other !== id)), server.make));
    const turns = ids.map(() => 0);
    let before = nodes.map(() => null as number | null);
    let fewest = LOBBY_SLOT_COUNT;
    let longest = 0;
    const heldFor = ids.map(() => 0);
    for (const node of nodes) { node.start(); await vi.advanceTimersByTimeAsync(700); }
    for (let s = 0; s < 3_600; s++) {
      await vi.advanceTimersByTimeAsync(1_000);
      fewest = Math.min(fewest, server.slots().length);
      const held = heldSlots(nodes);
      held.forEach((slot, i) => {
        if (slot !== null && slot !== before[i]) { turns[i]++; heldFor[i] = 0; }
        if (slot !== null) longest = Math.max(longest, ++heldFor[i]);
      });
      before = held;
    }
    expect(fewest).toBeGreaterThan(0);
    // An hour gives everybody many turns, and nobody sits on a slot.
    expect(Math.min(...turns)).toBeGreaterThanOrEqual(minTurns);
    expect(longest * 1_000).toBeLessThan(maxHold);
    nodes.forEach((b) => b.stop());
  });

  describe('holders that do not answer', () => {
    /** Registered, alive at the server, and never heard of. */
    const silence = async (server: FakeSignaling, slots: number[]) => {
      for (const slot of slots) { await server.make(lobbySlotId(slot)); server.unreachable.add(lobbySlotId(slot)); }
      await flush();
    };

    it.each([Infinity, 5_000])('two newcomers find each other though every slot of the first row is silent (dials fail after %d ms)', async (failsAfterMs) => {
      const server = new FakeSignaling();
      server.failsAfterMs = failsAfterMs;
      await silence(server, [0, 1, 2, 3]);
      const [a, b] = [fakeMesh('peer-newcomer00a'), fakeMesh('peer-newcomer00b')];
      const lobbies = [a, b].map((mesh) => new LobbyBeacon(() => mesh, server.make));
      for (const lobby of lobbies) lobby.start();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(lobbies.every((lobby) => (lobby.heldSlot() ?? 0) >= LOBBY_SLOT_COUNT)).toBe(true);
      expect(a.dials).toContain('peer-newcomer00b');
      expect(b.dials).toContain('peer-newcomer00a');
      for (const lobby of lobbies) lobby.stop();
    });

    it('a connected node stands in the next row, where a newcomer finds it', async () => {
      const server = new FakeSignaling();
      await silence(server, [0, 1, 2, 3]);
      const veteran = new LobbyBeacon(() => fakeMesh('peer-veteran0001', LINKS), server.make);
      veteran.start();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(veteran.heldSlot()).toBeGreaterThanOrEqual(LOBBY_SLOT_COUNT);

      const mesh = fakeMesh('peer-newcomer001');
      const newcomer = new LobbyBeacon(() => mesh, server.make);
      newcomer.start();
      await vi.advanceTimersByTimeAsync(LOBBY_PROBE_TTL_MS + 1_000);
      expect(mesh.dials).toContain('peer-veteran0001');
      for (const lobby of [veteran, newcomer]) lobby.stop();
    });

    it('nobody looks behind the first row while somebody in it answers', async () => {
      const server = new FakeSignaling();
      await silence(server, [0, 1, 2]);
      await oldHolder(server, 3);
      const mesh = fakeMesh('peer-newcomer001');
      const newcomer = new LobbyBeacon(() => mesh, server.make);
      newcomer.start();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(mesh.dials).toContain('peer-old3');
      expect(newcomer.heldSlot()).toBeNull();
      expect(server.made.filter((id) => id.startsWith('swarm-lobby')).every((id) => Number(id.split('-').pop()) < LOBBY_SLOT_COUNT)).toBe(true);
      newcomer.stop();
    });

    it('a holder that no connection reaches still hears who is looking, and tells its peers', async () => {
      const server = new FakeSignaling();
      const mesh = fakeMesh('peer-veteran0001', ['peer-friend00001']);
      const veteran = new LobbyBeacon(() => mesh, server.make);
      veteran.start();
      await flush();
      const id = lobbySlotId(veteran.heldSlot()!);
      server.unreachable.add(id);
      const probe = await server.make('lobbyprobe-x');
      await flush();
      probe.connect(id, { metadata: { type: 'lobby-hello', peerId: 'peer-newcomer001', wants: true } });
      probe.connect(id, { metadata: { type: 'lobby-hello', peerId: 'peer-content0001', wants: false } });
      probe.connect(id, { metadata: 'nonsense' });
      await vi.advanceTimersByTimeAsync(LOBBY_UNHEARD_MS + 10);
      expect(mesh.knocks).toEqual(['peer-newcomer001']);
      expect(mesh.relays).toEqual([['peer-friend00001', 'peer-newcomer001']]);
      veteran.stop();
    });

    it('a late connection is told of the same peers that were told to dial', async () => {
      const server = new FakeSignaling();
      const mesh = fakeMesh('peer-veteran0001', Array.from({ length: 30 }, (_, i) => `peer-friend${i}`));
      const veteran = new LobbyBeacon(() => mesh, server.make);
      veteran.start();
      await flush();
      const probe = await server.make('lobbyprobe-x');
      await flush();
      const hello = { type: 'lobby-hello', peerId: 'peer-newcomer001', wants: true };
      const conn = probe.connect(lobbySlotId(veteran.heldSlot()!), { metadata: hello });
      const answers: LobbyHello[] = [];
      conn.on('data', (raw) => answers.push(parseLobbyHello(raw)!));
      await vi.advanceTimersByTimeAsync(LOBBY_UNHEARD_MS + 10);
      conn.send(JSON.stringify(hello));
      await flush();
      expect(mesh.relays).toHaveLength(LOBBY_DIALS_PER_LIST);
      expect(answers[0].peers!.slice(0, LOBBY_DIALS_PER_LIST)).toEqual(mesh.relays.map(([via]) => via));
      veteran.stop();
    });
  });
});
