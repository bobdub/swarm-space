import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GOODBYE_FLUSH_MS, LINKS_ANNOUNCE_MS, StandaloneSwarmMesh } from '../swarmMesh.standalone';
import { noteLinkOpened } from '../linkVisit';

const cell = vi.hoisted(() => ({ sendInviteKnock: vi.fn(), pulsePresence: vi.fn() }));
vi.mock('../globalCell', () => ({ getGlobalCell: () => cell }));

const FAR = 'peer-far1';
const HUB = 'peer-hub1';

class FakeConn {
  open = false;
  metadata = { source: 'exchange' };
  peerConnection = { remoteDescription: null };
  send = vi.fn();
  private handlers: Array<[string, (arg?: unknown) => void]> = [];
  constructor(readonly peer: string) {}
  on(event: string, fn: (arg?: unknown) => void) { this.handlers.push([event, fn]); }
  emit(event: string, arg?: unknown) { for (const [name, fn] of [...this.handlers]) if (name === event) fn(arg); }
  opens() { this.open = true; this.emit('open'); }
  close = vi.fn(() => { if (this.open) { this.open = false; this.emit('close'); } });
  sent() { return this.send.mock.calls.map(([raw]) => JSON.parse(raw as string) as Record<string, unknown>); }
}

type Harness = {
  peerId: string;
  phase: string;
  flags: { enabled: boolean };
  toggles: { autoConnect: boolean; mining: boolean };
  peer: { destroyed: boolean; disconnected: boolean; connect(id: string): FakeConn };
  connections: Map<string, unknown>;
  library: Map<string, { lastConnectedAt?: number }>;
  handleMessage(from: string, raw: unknown): void;
  handleIncomingInviteKnock(id: string): void;
  handleConnection(conn: unknown, source: string): void;
  setupPeerHandlers(peer: unknown): void;
  flushQueuedManualDials(): void;
  addToLibrary(id: string, source: string): void;
  rejoinKnownPeers(reason: string): void;
  autoConnectLibrary(): void;
  isDialPending(id: string): boolean;
};

function setup() {
  localStorage.setItem('swarm-mesh-node-id', 'self');
  const mesh = new StandaloneSwarmMesh();
  const h = mesh as unknown as Harness;
  h.peerId = 'peer-self';
  h.phase = 'online';
  h.flags.enabled = true;
  h.toggles.autoConnect = true;
  h.toggles.mining = false;
  const made: FakeConn[] = [];
  h.peer = { destroyed: false, disconnected: false, connect: id => { const c = new FakeConn(id); made.push(c); return c; } };
  const hub = new FakeConn(HUB);
  hub.open = true;
  h.connections.set(HUB, hub);
  const link = (id = FAR) => {
    const conn = new FakeConn(id);
    h.handleConnection(conn, 'exchange');
    conn.opens();
    return conn;
  };
  const says = (from: string, msg: Record<string, unknown>) => h.handleMessage(from, JSON.stringify({ from, ...msg }));
  const departed = vi.fn();
  mesh.onPeerDeparted(departed);
  return { mesh, h, made, link, says, departed, dials: () => made.map(c => c.peer) };
}
type Setup = ReturnType<typeof setup>;

/** Every way the app dials a peer by itself. */
const AUTOMATIC: Array<[string, (s: Setup) => void]> = [
  ['dialViaBus', s => { s.mesh.dialViaBus(FAR); }],
  ['a room target', s => { s.mesh.dialViaBus(FAR, 'manual'); }],
  ['registerPeerConnection', s => { s.mesh.registerPeerConnection(FAR); }],
  ['punchRoomPeer', s => { s.mesh.punchRoomPeer(FAR); }],
  ["a neighbour's links", s => s.says(HUB, { type: 'heartbeat', links: [FAR] })],
  ['connectToPeer for the app', s => { s.mesh.connectToPeer(FAR, 'auto'); }],
  ['a passed-on knock', s => s.says(HUB, { type: 'mesh-knock', peerId: FAR })],
  ['rejoining known peers', s => { s.h.addToLibrary(FAR, 'manual'); s.h.rejoinKnownPeers('test'); }],
  ['the library pass', s => { s.h.addToLibrary(FAR, 'manual'); s.h.autoConnectLibrary(); }],
];
/** Theirs to use: they end a disconnect the peer made, never one made here. */
const KNOCKS: typeof AUTOMATIC = [
  ['a Gun knock', s => s.h.handleIncomingInviteKnock(FAR)],
  ['a lobby knock', s => { s.mesh.knockBack(FAR); }],
];

beforeEach(() => {
  localStorage.clear();
  cell.sendInviteKnock.mockClear();
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000_000);
  noteLinkOpened(0);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('a peer disconnected here', () => {
  it('is told, then the channel closes', async () => {
    const { mesh, h, link } = setup();
    const conn = link();
    conn.send.mockClear();
    mesh.disconnectPeer(FAR);
    expect(mesh.getConnectedPeerIds()).toEqual([HUB]);
    expect(conn.sent()).toEqual([expect.objectContaining({ type: 'goodbye', apart: true })]);
    expect(conn.close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(GOODBYE_FLUSH_MS);
    expect(conn.close).toHaveBeenCalled();
    expect(h.connections.has(FAR)).toBe(false);
    expect(mesh.isKeptApart(FAR)).toBe(true);
  });

  it.each([...AUTOMATIC, ...KNOCKS])('is not dialed by %s, also after a reload', (_name, dial) => {
    // Without the disconnect this very call dials.
    const before = setup();
    dial(before);
    expect(before.dials()).toEqual([FAR]);

    localStorage.clear();
    const s = setup();
    s.mesh.disconnectPeer(FAR);
    dial(s);
    expect(s.dials()).toEqual([]);

    const reloaded = setup();
    dial(reloaded);
    expect(reloaded.dials()).toEqual([]);
    expect(reloaded.mesh.isKeptApart(FAR)).toBe(true);
  });

  it('is not redialed as time passes and a neighbour keeps naming it', async () => {
    const { mesh, link, says, dials } = setup();
    link();
    mesh.disconnectPeer(FAR);
    for (let i = 0; i < 40; i++) {
      says(HUB, { type: 'heartbeat', links: [FAR] });
      await vi.advanceTimersByTimeAsync(LINKS_ANNOUNCE_MS);
    }
    expect(dials()).toEqual([]);
  });

  it('has its own dials refused, and is told why', async () => {
    const { mesh, h } = setup();
    let incoming: (conn: FakeConn) => void = () => {};
    h.setupPeerHandlers({ on: (event: string, fn: typeof incoming) => { if (event === 'connection') incoming = fn; } });
    const welcome = new FakeConn('peer-other1');
    incoming(welcome);
    expect(welcome.close).not.toHaveBeenCalled();
    mesh.disconnectPeer(FAR);
    const refused = new FakeConn(FAR);
    incoming(refused);
    refused.opens();
    expect(refused.sent()).toEqual([expect.objectContaining({ type: 'goodbye', apart: true })]);
    await vi.advanceTimersByTimeAsync(GOODBYE_FLUSH_MS);
    expect(refused.close).toHaveBeenCalled();
    expect(h.connections.has(FAR)).toBe(false);
  });

  it('comes back for good when the person connects', () => {
    const { mesh, dials } = setup();
    mesh.disconnectPeer(FAR);
    expect(mesh.connectToPeer(FAR)).toBe(true);
    expect(dials()).toEqual([FAR]);
    expect(mesh.isKeptApart(FAR)).toBe(false);
    const reloaded = setup();
    reloaded.mesh.dialViaBus(FAR);
    expect(reloaded.dials()).toEqual([FAR]);
  });

  it('comes back for a link only when it was opened after the disconnect', async () => {
    const { mesh, dials } = setup();
    noteLinkOpened();
    await vi.advanceTimersByTimeAsync(1_000);
    mesh.disconnectPeer(FAR);
    expect(mesh.connectToPeer(FAR, 'link')).toBe(false);
    expect(dials()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    noteLinkOpened();
    expect(mesh.connectToPeer(FAR, 'link')).toBe(true);
    expect(dials()).toEqual([FAR]);
    expect(mesh.isKeptApart(FAR)).toBe(false);
  });

  it('stays off when a dial was still opening', async () => {
    const { mesh, h, made } = setup();
    mesh.connectToPeer(FAR);
    mesh.disconnectPeer(FAR);
    expect(made[0].close).toHaveBeenCalled();
    expect(h.isDialPending(FAR)).toBe(false);
    made[0].close.mockClear();
    made[0].opens();
    expect(made[0].sent()).toEqual([expect.objectContaining({ type: 'goodbye', apart: true })]);
    await vi.advanceTimersByTimeAsync(GOODBYE_FLUSH_MS);
    expect(made[0].close).toHaveBeenCalled();
    expect(h.connections.has(FAR)).toBe(false);
    expect(mesh.isKeptApart(FAR)).toBe(true);
  });

  it('is dialed once when the person connects again before the old channel has closed', async () => {
    const { mesh, h, link, dials } = setup();
    link();
    mesh.disconnectPeer(FAR);
    mesh.connectToPeer(FAR);
    await vi.advanceTimersByTimeAsync(GOODBYE_FLUSH_MS);
    expect(h.isDialPending(FAR)).toBe(true);
    mesh.connectToPeer(FAR);
    expect(dials()).toEqual([FAR]);
  });

  it('stays off when a dial was waiting for the mesh to come online', () => {
    const { mesh, h, dials } = setup();
    h.phase = 'connecting';
    mesh.connectToPeer(FAR);
    mesh.connectToPeer('peer-other1');
    mesh.disconnectPeer(FAR);
    h.phase = 'online';
    h.flushQueuedManualDials();
    expect(dials()).toEqual(['peer-other1']);
  });
});

describe('a peer that disconnected us', () => {
  function apart() {
    const s = setup();
    const conn = s.link();
    s.says(FAR, { type: 'goodbye', apart: true });
    return { ...s, conn };
  }

  it('is dropped without being reported as gone', () => {
    const { mesh, conn, departed } = apart();
    expect(mesh.getConnectedPeerIds()).toEqual([HUB]);
    expect(conn.close).toHaveBeenCalled();
    expect(departed).not.toHaveBeenCalled();
    expect(mesh.isKeptApart(FAR)).toBe(true);
  });

  it.each(AUTOMATIC)('is not dialed by %s, also after a reload', (_name, dial) => {
    const s = apart();
    dial(s);
    expect(s.dials()).toEqual([]);
    const reloaded = setup();
    dial(reloaded);
    expect(reloaded.dials()).toEqual([]);
  });

  it('may be tried by the person, but stays apart until a channel opens', () => {
    const { mesh, h, made, dials } = apart();
    expect(mesh.connectToPeer(FAR)).toBe(true);
    expect(dials()).toEqual([FAR]);
    expect(mesh.isKeptApart(FAR)).toBe(true);
    made[0].opens();
    expect(h.connections.get(FAR)).toBe(made[0]);
    expect(mesh.isKeptApart(FAR)).toBe(false);
  });

  it('is welcome when it opens a channel itself', () => {
    const { mesh, link } = apart();
    link();
    expect(mesh.getConnectedPeerIds()).toContain(FAR);
    expect(setup().mesh.isKeptApart(FAR)).toBe(false);
  });

  it('is dialed back when it knocks over Gun later, not for a knock from before', async () => {
    const { mesh, h, dials } = apart();
    await vi.advanceTimersByTimeAsync(30_000);
    h.handleIncomingInviteKnock(FAR);
    expect(dials()).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    h.handleIncomingInviteKnock(FAR);
    expect(dials()).toEqual([FAR]);
    expect(mesh.isKeptApart(FAR)).toBe(false);
  });

  it('stays apart when it only visits the lobby', () => {
    const { mesh, dials } = apart();
    expect(mesh.knockBack(FAR)).toBe(false);
    expect(dials()).toEqual([]);
    expect(mesh.isKeptApart(FAR)).toBe(true);
  });

  it('does not soften a disconnect made here', () => {
    const { mesh, h, link, says, dials } = setup();
    link();
    mesh.disconnectPeer(FAR);
    says(FAR, { type: 'goodbye', apart: true });
    h.handleIncomingInviteKnock(FAR);
    expect(dials()).toEqual([]);
  });

  it('is reported as gone, and not kept apart, after a plain goodbye', async () => {
    const { mesh, link, says, departed, dials } = setup();
    link();
    says(FAR, { type: 'goodbye' });
    expect(departed).toHaveBeenCalledWith(FAR, 'goodbye');
    expect(mesh.isKeptApart(FAR)).toBe(false);
    expect(mesh.dialViaBus(FAR)).toBe(false);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    // The pause is over (the app may have redialed by itself already).
    mesh.dialViaBus(FAR);
    expect(dials()).toContain(FAR);
  });
});
