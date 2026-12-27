import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KNOCK_GAP_MS, LINKS_ANNOUNCE_MS, NEIGHBOUR_LINK_BACKOFF_MS, StandaloneSwarmMesh } from '../swarmMesh.standalone';

const cell = vi.hoisted(() => ({ sendInviteKnock: vi.fn(), pulsePresence: vi.fn() }));
vi.mock('../globalCell', () => ({ getGlobalCell: () => cell }));

const FAR = 'peer-far1';
const HUB = 'peer-hub1';
const HUB2 = 'peer-hub2';

type Harness = {
  peerId: string;
  phase: string;
  toggles: { autoConnect: boolean; libraryExchange: boolean };
  peer: { destroyed: boolean; disconnected: boolean; connect: ReturnType<typeof vi.fn> };
  connections: Map<string, { open: boolean; send: ReturnType<typeof vi.fn> }>;
  library: Map<string, { source?: string; autoConnect: boolean }>;
  handleMessage(from: string, raw: unknown): void;
  handleIncomingInviteKnock(id: string): void;
  addToLibrary(id: string, source: string): void;
  clearPendingDial(id: string): void;
  handleConnection(conn: unknown, source: string): void;
  linksToAnnounce(t: number): string[] | undefined;
};

function setup() {
  localStorage.setItem('swarm-mesh-node-id', 'self');
  const mesh = new StandaloneSwarmMesh();
  const h = mesh as unknown as Harness;
  h.peerId = 'peer-self';
  h.phase = 'online';
  h.toggles.autoConnect = true;
  h.peer = {
    destroyed: false, disconnected: false,
    connect: vi.fn(() => ({ open: false, on: () => {}, close: vi.fn(), send: vi.fn(), peerConnection: { remoteDescription: null } })),
  };
  const join = (id: string) => { const conn = { open: true, send: vi.fn() }; h.connections.set(id, conn); return conn; };
  const hub = join(HUB);
  const names = (from: string, ...links: string[]) => h.handleMessage(from, JSON.stringify({ type: 'heartbeat', from, links }));
  const dials = () => h.peer.connect.mock.calls.map(([id]) => id as string);
  return { mesh, h, hub, join, names, dials };
}
type Setup = ReturnType<typeof setup>;

const PATHS: Array<[string, (s: Setup, id: string) => void]> = [
  ['Gun', (s, id) => s.h.handleIncomingInviteKnock(id)],
  ['the lobby', (s, id) => { s.mesh.knockBack(id); }],
  ['a shared friend', (s, id) => s.h.handleMessage(HUB, JSON.stringify({ type: 'mesh-knock', from: HUB, peerId: id }))],
];

beforeEach(() => {
  localStorage.clear();
  cell.sendInviteKnock.mockClear();
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000_000);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('knocks', () => {
  it.each(PATHS.map(([name], first) => [name, first] as const))('dial once when they all come together, %s first', (_name, first) => {
    const s = setup();
    const knockAll = () => {
      for (let i = 0; i < PATHS.length; i++) {
        PATHS[(first + i) % PATHS.length][1](s, FAR);
        // Even when the dial has already failed.
        s.h.clearPendingDial(FAR);
      }
    };
    knockAll();
    expect(s.dials()).toEqual([FAR]);
    vi.setSystemTime(Date.now() + KNOCK_GAP_MS - 1);
    knockAll();
    expect(s.dials()).toEqual([FAR]);
    vi.setSystemTime(Date.now() + 1);
    knockAll();
    expect(s.dials()).toEqual([FAR, FAR]);
  });

  describe.each(PATHS)('over %s', (_name, knock) => {
    it.each<[string, (s: Setup) => void]>([
      ['is connected', s => { s.join(FAR); }],
      ['is being dialed', s => { s.mesh.dialViaBus(FAR); s.h.peer.connect.mockClear(); }],
      ['is blocked', s => s.mesh.blockPeer(FAR)],
      ['was disconnected here', s => s.mesh.disconnectPeer(FAR)],
      ['has Auto-connect off itself', s => { s.h.addToLibrary(FAR, 'exchange'); s.h.library.get(FAR)!.autoConnect = false; }],
      ['knocks while Auto-connect is off', s => { s.h.toggles.autoConnect = false; }],
      ['knocks while the mesh is off', s => { s.h.phase = 'off'; }],
    ])('do not dial a peer that %s', (_state, arrange) => {
      const s = setup();
      arrange(s);
      knock(s, FAR);
      expect(s.dials()).toEqual([]);
    });

    it('ignore ourselves and malformed ids', () => {
      const s = setup();
      for (const id of ['peer-self', 'far1', 'peer-no spaces', '']) knock(s, id);
      expect(s.dials()).toEqual([]);
    });

    it('reach a peer whose earlier dials failed', () => {
      const s = setup();
      (s.mesh as unknown as { handshakeFailureCooldowns: Map<string, number> }).handshakeFailureCooldowns.set(FAR, Date.now() + 60_000);
      knock(s, FAR);
      expect(s.dials()).toEqual([FAR]);
    });

    it('make nobody a saved friend, and take that from nobody', () => {
      const s = setup();
      s.h.addToLibrary('peer-friend1', 'manual');
      knock(s, FAR);
      knock(s, 'peer-friend1');
      expect(s.dials()).toEqual([FAR, 'peer-friend1']);
      expect(s.h.library.get(FAR)?.source).not.toBe('manual');
      expect(s.h.library.get('peer-friend1')?.source).toBe('manual');
    });

    it('send no Gun knock in answer', async () => {
      const s = setup();
      knock(s, FAR);
      await vi.dynamicImportSettled();
      expect(s.dials()).toEqual([FAR]);
      expect(cell.sendInviteKnock).not.toHaveBeenCalled();
    });
  });

  it.each(PATHS.slice(1))('over %s stay within the dial budget', (_name, knock) => {
    const s = setup();
    for (let i = 0; s.h.connections.size < 19; i++) s.join(`peer-full${i}`);
    knock(s, FAR);
    knock(s, 'peer-far2');
    expect(s.dials()).toEqual([FAR]);
  });

  it('count from a shared friend only while we are connected to them and the library switch is on', () => {
    const { h, dials } = setup();
    const from = (id: string, peerId: unknown = FAR) => h.handleMessage(id, JSON.stringify({ type: 'mesh-knock', from: HUB, peerId }));
    from('peer-stranger1');
    from(HUB, 42);
    h.toggles.libraryExchange = false;
    from(HUB);
    expect(dials()).toEqual([]);
    h.toggles.libraryExchange = true;
    from(HUB);
    expect(dials()).toEqual([FAR]);
  });

  it('go out over Gun together with our own dial, once per gap', async () => {
    const { mesh, h, dials } = setup();
    mesh.dialViaBus(FAR);
    await vi.dynamicImportSettled();
    expect(dials()).toEqual([FAR]);
    expect(cell.sendInviteKnock.mock.calls).toEqual([[FAR]]);
    // Nothing was dialed, so nobody is knocked on.
    mesh.dialViaBus(FAR);
    h.clearPendingDial(FAR);
    mesh.dialViaBus(FAR);
    await vi.dynamicImportSettled();
    expect(dials()).toEqual([FAR, FAR]);
    expect(cell.sendInviteKnock).toHaveBeenCalledTimes(1);
    h.clearPendingDial(FAR);
    vi.setSystemTime(Date.now() + KNOCK_GAP_MS);
    mesh.dialViaBus(FAR);
    await vi.dynamicImportSettled();
    expect(cell.sendInviteKnock).toHaveBeenCalledTimes(2);
  });

  it('are passed on only over an open link, and never for a peer kept apart or blocked', () => {
    const { mesh, h, hub } = setup();
    expect(mesh.relayKnock(HUB, FAR)).toBe(true);
    expect(JSON.parse(hub.send.mock.calls[0][0] as string)).toMatchObject({ type: 'mesh-knock', peerId: FAR });
    mesh.disconnectPeer('peer-apart1');
    mesh.blockPeer('peer-blocked1');
    hub.send.mockClear();
    for (const id of ['peer-apart1', 'peer-blocked1', HUB, 'nonsense']) expect(mesh.relayKnock(HUB, id)).toBe(false);
    expect(mesh.relayKnock('peer-stranger1', FAR)).toBe(false);
    h.connections.get(HUB)!.open = false;
    expect(mesh.relayKnock(HUB, FAR)).toBe(false);
    expect(hub.send).not.toHaveBeenCalled();
  });
});

describe('introducing two friends that have no link with each other', () => {
  function friends() {
    const s = setup();
    const hub2 = s.join(HUB2);
    const knocks = (conn: { send: ReturnType<typeof vi.fn> }) => conn.send.mock.calls
      .map(([raw]) => JSON.parse(raw as string) as { type: string; peerId?: string })
      .filter(msg => msg.type === 'mesh-knock').map(msg => msg.peerId);
    return { ...s, toHub: () => knocks(s.hub), toHub2: () => knocks(hub2), hub2 };
  }

  it('tells both in the same tick', () => {
    const { names, toHub, toHub2 } = friends();
    names(HUB, 'peer-self');
    expect(toHub()).toEqual([]);
    names(HUB2, 'peer-self');
    expect(toHub()).toEqual([HUB2]);
    expect(toHub2()).toEqual([HUB]);
  });

  it('waits longer each time, and stops once they are linked', async () => {
    const { names, toHub, toHub2 } = friends();
    const start = Date.now();
    const at: number[] = [];
    const round = async (...more: string[]) => {
      const before = toHub().length;
      names(HUB, 'peer-self', ...more);
      names(HUB2, 'peer-self');
      if (toHub().length > before) at.push(Date.now() - start);
      await vi.advanceTimersByTimeAsync(LINKS_ANNOUNCE_MS);
    };
    while (Date.now() - start < 40 * 60_000) await round();
    expect(at[0]).toBe(0);
    const waits = at.slice(1).map((t, i) => t - at[i]);
    expect(waits.slice(0, 7)).toEqual([...NEIGHBOUR_LINK_BACKOFF_MS, NEIGHBOUR_LINK_BACKOFF_MS.at(-1)]);
    expect(toHub2()).toHaveLength(at.length);
    // One of them naming the link is enough.
    for (let i = 0; i < 60; i++) await round(HUB2);
    expect(waits).toHaveLength(at.length - 1);
  });

  it('leaves out peers that never named their links, named too many, or left', () => {
    const { h, names, toHub, toHub2 } = friends();
    names(HUB, 'peer-self');
    h.handleMessage(HUB2, JSON.stringify({ type: 'heartbeat', from: HUB2 }));
    names(HUB, 'peer-self');
    names(HUB2, ...Array.from({ length: 32 }, () => 'peer-self'));
    names(HUB, 'peer-self');
    expect([toHub(), toHub2()]).toEqual([[], []]);
    h.connections.delete(HUB);
    names(HUB2, 'peer-self');
    expect([toHub(), toHub2()]).toEqual([[], []]);
  });

  it('does nothing with the library switch off', () => {
    const { h, names, toHub } = friends();
    h.toggles.libraryExchange = false;
    names(HUB, 'peer-self');
    names(HUB2, 'peer-self');
    expect(toHub()).toEqual([]);
  });

  it('starts afresh when one of them links to us again', () => {
    const { h, hub, names, toHub } = friends();
    names(HUB, 'peer-self');
    names(HUB2, 'peer-self');
    names(HUB2, 'peer-self');
    expect(toHub()).toEqual([HUB2]);
    expect(h.linksToAnnounce(Date.now())).toBeDefined();
    expect(h.linksToAnnounce(Date.now())).toBeUndefined();
    h.connections.delete(HUB2);
    let opened = () => {};
    const back = { peer: HUB2, open: true, send: vi.fn(), close: vi.fn(), on: (e: string, f: () => void) => { if (e === 'open') opened = f; } };
    h.handleConnection(back, 'exchange');
    opened();
    // Our links are named in the very next heartbeat, and the old wait is gone.
    expect(h.linksToAnnounce(Date.now())).toEqual([HUB, HUB2]);
    names(HUB, 'peer-self');
    expect(toHub()).toEqual([HUB2]);
    names(HUB2, 'peer-self');
    expect(toHub()).toEqual([HUB2, HUB2]);
    expect(hub.open).toBe(true);
  });
});
