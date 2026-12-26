import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../swarmMesh.standalone', () => ({ getSwarmMeshStandalone: () => { throw new Error('not used'); } }));

import {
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
  other!: FakeConn;
  constructor(public peer: string) { super(); }
  send(data: unknown): void { queueMicrotask(() => this.other.emit('data', data)); }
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
  afterEach(() => vi.useRealTimers());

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

    expect(newcomerMesh.dials).toEqual(['peer-veteran0001']);
    // The holder only answers; it never dials, so the pair cannot glare.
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
});
