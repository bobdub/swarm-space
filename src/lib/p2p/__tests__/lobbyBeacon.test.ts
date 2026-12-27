import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../swarmMesh.standalone', () => ({ getSwarmMeshStandalone: () => { throw new Error('not used'); } }));

import {
  LOBBY_CLAIM_INTERVAL_CONNECTED_MS,
  LOBBY_DIALS_PER_LIST,
  LOBBY_HOLD_MS,
  LOBBY_PROBE_INTERVAL_CONNECTED_MS,
  LOBBY_PROBE_TTL_MS,
  LOBBY_REST_MS,
  LOBBY_SHARED_PEERS,
  LOBBY_PROBE_INTERVAL_MS,
  LOBBY_SLOT_COUNT,
  LobbyBeacon,
  lobbySlotId,
  parseLobbyHello,
  slotsToClaim,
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
  make = async (id: string) => new FakePeer(this, id);
}

class FakeConn extends Emitter {
  static delayMs = 0;
  other!: FakeConn;
  constructor(public peer: string) { super(); }
  send(data: unknown): void {
    const deliver = () => this.other.emit('data', data);
    if (FakeConn.delayMs) setTimeout(deliver, FakeConn.delayMs);
    else queueMicrotask(deliver);
  }
  close(): void { this.emit('close'); }
}

class FakePeer extends Emitter {
  destroyed = false;
  constructor(private server: FakeSignaling, public id: string) {
    super();
    // Opens on a later turn, like a real signaling round trip.
    setTimeout(() => {
      if (server.peers.has(id)) { this.emit('error', { type: 'unavailable-id' }); return; }
      server.peers.set(id, this);
      this.emit('open');
    }, 1);
  }
  connect(target: string): FakeConn {
    const mine = new FakeConn(target);
    const holder = this.server.peers.get(target);
    queueMicrotask(() => {
      if (!holder || holder.destroyed) { this.emit('error', { type: 'peer-unavailable' }); mine.emit('error'); return; }
      const theirs = new FakeConn(this.id);
      mine.other = theirs;
      theirs.other = mine;
      holder.emit('connection', theirs);
      mine.emit('open');
      theirs.emit('open');
    });
    return mine;
  }
  destroy(): void {
    this.destroyed = true;
    if (this.server.peers.get(this.id) === this) this.server.peers.delete(this.id);
  }
}

function fakeMesh(peerId: string, connected: string[] = []): LobbyMesh & { dials: string[]; connected: string[] } {
  const dials: string[] = [];
  return {
    dials,
    connected,
    getSignalingEndpoint: () => ({ id: 'cloud' }),
    getPhase: () => 'online',
    getPeerId: () => peerId,
    getConnectedPeerIds: () => connected,
    isBlocked: () => false,
    isAutoConnectEnabled: () => true,
    dialViaBus: (id: string) => { dials.push(id); return true; },
  };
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

  it('tries every slot when isolated and one when connected', () => {
    expect(slotsToClaim(true).sort()).toEqual(Array.from({ length: LOBBY_SLOT_COUNT }, (_, i) => i));
    expect(slotsToClaim(false)).toHaveLength(1);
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
    // The holder only answers.
    expect(veteranMesh.dials).toEqual([]);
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
    // Isolated, so it tries every free slot rather than one random pick.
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

  /** Move the shared clock and the timers together. */
  function clock() {
    const c = { t: 0, now: () => c.t, run: async (ms: number) => {
      for (let left = ms; left > 0; left -= 5_000) { c.t += Math.min(5_000, left); await vi.advanceTimersByTimeAsync(Math.min(5_000, left)); }
      await flush();
    } };
    return c;
  }

  it('reads the peers and hold time in a hello, and drops what is malformed', () => {
    const many = Array.from({ length: 20 }, (_, i) => `peer-many${i}`);
    expect(parseLobbyHello({ type: 'lobby-hello', peerId: 'peer-abc123', peers: many })?.peers).toHaveLength(LOBBY_SHARED_PEERS);
    expect(parseLobbyHello({ type: 'lobby-hello', peerId: 'peer-abc123', peers: ['peer-good1', 'bad id', 7, 'peer-good1'], leaving: 'x', covers: 1 }))
      .toEqual({ type: 'lobby-hello', peerId: 'peer-abc123', peers: ['peer-good1'] });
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
    await c.run(LOBBY_PROBE_INTERVAL_CONNECTED_MS + LOBBY_PROBE_TTL_MS);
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
    // The one random slot it tries may be taken: let it try again.
    while (second.heldSlot() === null) await c.run(LOBBY_CLAIM_INTERVAL_CONNECTED_MS);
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
    const old = await server.make(lobbySlotId(free));
    old.on('connection', (conn) => (conn as FakeConn).on('data', () => (conn as FakeConn).send('{"type":"lobby-hello","peerId":"peer-old1"}')));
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
});
