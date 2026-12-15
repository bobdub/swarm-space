/**
 * Mesh-level Gun ownership: the mesh owns the torrent relay it creates, the
 * stalled-dial inbox is released when its last route ends, the invite knock
 * subscription is released on disable, and the torrent seed listener is
 * registered once per running swarm.
 */
import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setGunModuleLoader } from '../transports/gunRoot';
import { GUN_RELEASE_FLUSH_MS } from '../transports/gunAdapter';
import { MeshRelayLink, type RelayTransport } from '../meshRelayLink';
import { DIAL_STALL_MS } from '../stalledDials';
import { StandaloneSwarmMesh } from '../swarmMesh.standalone';
import { TorrentSwarm, type MeshTransportAdapter } from '../torrentSwarm.standalone';
import { getGlobalCell } from '../globalCell';

interface FakeWire { closed: boolean; close(): void; onclose: unknown; onopen: unknown; onerror: unknown; onmessage: unknown; readyState: number }
const roots: Array<{ wires: FakeWire[]; keys: string[] }> = [];
function fakeGun(opts: { peers?: string[] }) {
  const wires: FakeWire[] = [];
  const peers: Record<string, unknown> = {};
  for (const url of opts.peers ?? []) {
    const wire: FakeWire = { closed: false, readyState: 1, onclose: null, onopen: null, onerror: null, onmessage: null, close() { wire.closed = true; } };
    wires.push(wire);
    peers[url] = { id: url, url, wire };
  }
  const rec = { wires, keys: [] as string[] };
  roots.push(rec);
  const chain = (key: string) => ({
    map: () => ({ on: () => { rec.keys.push(key); } }),
    off: () => {},
    get: () => ({ put: () => {} }),
    set: () => {},
  });
  return { _: { opt: { peers } }, get: chain };
}
const liveWires = () => roots.flatMap(r => r.wires).filter(w => !w.closed).length;

/** Gun's module resolves only when released, so tests can act while a start is in flight. */
let gate: Promise<void> = Promise.resolve();
beforeAll(() => { setGunModuleLoader(async () => { await gate; return { default: fakeGun }; }); });
afterAll(() => { setGunModuleLoader(null); });

type MeshPrivate = {
  phase: string;
  peerId: string;
  peer: unknown;
  relayLink: MeshRelayLink;
  torrentSwarmInstance: TorrentSwarm | null;
  torrentGunRelay: unknown;
  stallTracker: { watchNewDial(id: string): boolean; noteIceFailed(id: string): void; noteOpen(id: string): void; isWatching(id: string): boolean; drop(id: string): void };
  logStalledCandidatePairs: () => Promise<void>;
  startTorrentSwarm(): void;
  stopTorrentSwarm(): void;
  handleLostHard(): void;
  subscribeGlobalCell(): void;
  teardownGlobalCell(): void;
  inviteKnockUnsub: unknown;
};

function makeMesh() {
  localStorage.setItem('swarm-mesh-node-id', 'self');
  const mesh = new StandaloneSwarmMesh();
  const h = mesh as unknown as MeshPrivate;
  h.phase = 'online';
  h.peerId = 'peer-self';
  h.peer = { destroyed: false, disconnected: false, connect: vi.fn(), on: vi.fn() };
  h.logStalledCandidatePairs = vi.fn(async () => {});
  return { mesh, h };
}

/** Let dynamic imports and Gun starts settle. */
async function settle() {
  for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(10);
}

beforeEach(() => {
  vi.useFakeTimers();
  roots.length = 0;
  gate = Promise.resolve();
  localStorage.clear();
});
afterEach(() => vi.useRealTimers());

describe('stalled-dial relay inbox', () => {
  function relayTransport() {
    const t: RelayTransport & { stop: ReturnType<typeof vi.fn> } = {
      start: vi.fn(async () => {}), stop: vi.fn(), send: vi.fn(() => true), onMessage: () => () => {},
    } as never;
    return t;
  }

  it('releases the inbox once the last route ends, counting unanswered routes, and keeps other dial watches', async () => {
    const { h } = makeMesh();
    const transports: Array<ReturnType<typeof relayTransport>> = [];
    h.relayLink = new MeshRelayLink(async () => { const t = relayTransport(); transports.push(t); return t; });
    h.stallTracker.watchNewDial('peer-a');
    h.stallTracker.noteIceFailed('peer-a'); // unanswered route A
    h.stallTracker.watchNewDial('peer-b');
    h.stallTracker.noteIceFailed('peer-b'); // unanswered route B
    h.stallTracker.watchNewDial('peer-c'); // still dialing, not stalled
    await settle();
    expect(transports).toHaveLength(1);
    expect(h.relayLink.isStarted()).toBe(true);

    h.stallTracker.noteOpen('peer-a');
    expect(transports[0].stop).not.toHaveBeenCalled();
    h.stallTracker.drop('peer-b');
    expect(transports[0].stop).toHaveBeenCalledTimes(1);
    expect(h.relayLink.isActive()).toBe(false);
    expect(h.stallTracker.isWatching('peer-c')).toBe(true);

    // A later stall starts the inbox again (once).
    await vi.advanceTimersByTimeAsync(DIAL_STALL_MS);
    await settle();
    expect(transports).toHaveLength(2);
  });
});

describe('torrent Gun relay ownership', () => {
  // Module imports need real time here.
  beforeEach(() => vi.useRealTimers());
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

  it('releases the relay exactly once on stop, and a stop during its start never attaches it', async () => {
    const { h } = makeMesh();
    h.startTorrentSwarm();
    await vi.waitFor(() => expect(h.torrentGunRelay).not.toBeNull(), { timeout: 5000 });
    await vi.waitFor(() => expect(liveWires()).toBeGreaterThan(0));
    h.stopTorrentSwarm();
    h.stopTorrentSwarm();
    await wait(GUN_RELEASE_FLUSH_MS + 50);
    expect(liveWires()).toBe(0);
    expect(h.torrentGunRelay).toBeNull();

    // Hold Gun's import: stop while the relay is still starting.
    let release!: () => void;
    gate = new Promise<void>(r => { release = r; });
    h.startTorrentSwarm();
    await vi.waitFor(() => expect(h.torrentGunRelay).not.toBeNull());
    const swarm = h.torrentSwarmInstance!;
    const attach = vi.spyOn(swarm, 'attachGunRelay');
    h.stopTorrentSwarm();
    release();
    await wait(GUN_RELEASE_FLUSH_MS + 50);
    expect(attach).not.toHaveBeenCalled();
    expect(liveWires()).toBe(0);
  });

  it('ten hard loss / online cycles keep one relay, and an explicit stop releases it', async () => {
    const { mesh, h } = makeMesh();
    for (let i = 0; i < 10; i++) {
      h.startTorrentSwarm();
      // Half the cycles drop the link mid-start, half after the relay is up.
      if (i % 2 === 0) await vi.waitFor(() => expect(liveWires()).toBeGreaterThan(0));
      h.handleLostHard();
      h.phase = 'online';
    }
    h.startTorrentSwarm();
    await vi.waitFor(() => expect(h.torrentGunRelay).not.toBeNull());
    await wait(GUN_RELEASE_FLUSH_MS + 50);
    const perRoot = roots[0].wires.length;
    expect(liveWires()).toBe(perRoot);
    mesh.stop();
    await wait(GUN_RELEASE_FLUSH_MS + 50);
    expect(h.torrentSwarmInstance).toBeNull();
    expect(liveWires()).toBe(0);
  });
});

describe('invite knock subscription', () => {
  it('is released on disable and attached once on enable', async () => {
    const { h } = makeMesh();
    const cell = getGlobalCell() as unknown as { knockListeners: Set<unknown> };
    const before = cell.knockListeners.size;
    h.subscribeGlobalCell();
    h.subscribeGlobalCell();
    await settle();
    expect(cell.knockListeners.size).toBe(before + 1);
    h.teardownGlobalCell();
    expect(cell.knockListeners.size).toBe(before);
    // Disable while the import is pending: nothing attaches late.
    h.subscribeGlobalCell();
    h.phase = 'off';
    h.teardownGlobalCell();
    await settle();
    expect(cell.knockListeners.size).toBe(before);
    getGlobalCell().stop();
  });
});

describe('torrent seed listener', () => {
  function transport(): MeshTransportAdapter {
    return {
      localPeerId: 'me',
      send: async () => true,
      broadcast() {},
      onMessage: () => () => {},
      getConnectedPeerIds: () => [],
    } as MeshTransportAdapter;
  }

  it('runs once per event after a restart, and not at all once stopped', async () => {
    const swarm = new TorrentSwarm(transport());
    const seed = vi.spyOn(swarm, 'seed').mockResolvedValue({ id: 'm' } as never);
    swarm.start();
    swarm.start();
    swarm.stop();
    swarm.start();
    const fire = () => window.dispatchEvent(new CustomEvent('torrent-seed-file', {
      detail: { fileId: 'f', fileName: 'f.webm', file: new File([new Uint8Array([1])], 'f.webm') },
    }));
    fire();
    await settle();
    expect(seed).toHaveBeenCalledTimes(1);
    swarm.stop();
    fire();
    await settle();
    expect(seed).toHaveBeenCalledTimes(1);
  });
});
