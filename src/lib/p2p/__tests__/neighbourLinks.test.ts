import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LINKS_ANNOUNCE_MS, NEIGHBOUR_LINK_BACKOFF_MS, ROOM_LINK_RESERVE, StandaloneSwarmMesh, UNANSWERED_DIAL_TIMEOUT_MS } from '../swarmMesh.standalone';

vi.mock('../globalCell', () => ({ getGlobalCell: () => ({ sendInviteKnock: vi.fn(), pulsePresence: vi.fn() }) }));

type FakeConn = { open: boolean; on: () => void; close: ReturnType<typeof vi.fn>; send: ReturnType<typeof vi.fn>; peerConnection?: { remoteDescription: unknown } };
type Harness = {
  peerId: string;
  phase: string;
  toggles: { autoConnect: boolean; libraryExchange: boolean };
  peer: { destroyed: boolean; disconnected: boolean; connect: ReturnType<typeof vi.fn> };
  connections: Map<string, unknown>;
  handshakeFailureCooldowns: Map<string, number>;
  handleMessage(from: string, raw: unknown): void;
  linksToAnnounce(t: number): string[] | undefined;
  isDialPending(id: string): boolean;
};
const channel = (remoteDescription: unknown = null): FakeConn => ({ open: false, on: () => {}, close: vi.fn(), send: vi.fn(), peerConnection: { remoteDescription } });

function setup(answered = false) {
  localStorage.setItem('swarm-mesh-node-id', 'self');
  const mesh = new StandaloneSwarmMesh();
  const h = mesh as unknown as Harness;
  h.peerId = 'peer-self';
  h.phase = 'online';
  h.toggles.autoConnect = true;
  const made: FakeConn[] = [];
  h.peer = { destroyed: false, disconnected: false, connect: vi.fn(() => { const c = channel(answered ? {} : null); made.push(c); return c; }) };
  h.connections.set('peer-hub1', { open: true, send: vi.fn() });
  const hubSays = (...links: string[]) => h.handleMessage('peer-hub1', JSON.stringify({ type: 'heartbeat', from: 'peer-hub1', links }));
  return { mesh, h, made, hubSays, dials: () => h.peer.connect.mock.calls.map(([id]) => id as string) };
}

describe('peers a neighbour is linked to and we are not', () => {
  beforeEach(() => { localStorage.clear(); vi.useFakeTimers(); vi.setSystemTime(1_000_000_000); });
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  it('keeps dialing with growing waits for as long as the neighbour vouches for them', async () => {
    const { hubSays, dials } = setup();
    const at: number[] = [];
    const start = Date.now();
    while (Date.now() - start < 30 * 60_000) {
      const before = dials().length;
      hubSays('peer-far1');
      if (dials().length > before) at.push(Date.now() - start);
      await vi.advanceTimersByTimeAsync(LINKS_ANNOUNCE_MS);
    }
    const waits = at.slice(1).map((t, i) => t - at[i]);
    expect(at[0]).toBe(0);
    expect(waits.slice(0, 5)).toEqual([...NEIGHBOUR_LINK_BACKOFF_MS].slice(0, 5));
    // Nobody names them any more: no more dials.
    const total = dials().length;
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(dials()).toHaveLength(total);
  });

  it('leaves alone itself, connected, blocked, cooling and malformed ids', () => {
    const { mesh, h, hubSays, dials } = setup();
    mesh.blockPeer('peer-blocked1');
    h.handshakeFailureCooldowns.set('peer-cooling1', Date.now() + 60_000);
    hubSays('peer-self', 'peer-hub1', 'peer-blocked1', 'peer-cooling1', 'not a peer');
    expect(dials()).toEqual([]);
  });

  it('follows the Auto-connect and library switches, and listens only to connected peers', () => {
    const { h, hubSays, dials } = setup();
    h.toggles.autoConnect = false;
    hubSays('peer-far1');
    h.toggles.autoConnect = true;
    h.toggles.libraryExchange = false;
    hubSays('peer-far1');
    expect(h.linksToAnnounce(Date.now())).toBeUndefined();
    h.toggles.libraryExchange = true;
    h.handleMessage('peer-stranger1', JSON.stringify({ type: 'heartbeat', links: ['peer-far1'] }));
    expect(dials()).toEqual([]);
    hubSays('peer-far1');
    expect(dials()).toEqual(['peer-far1']);
  });

  it('names its open links once per interval', () => {
    const { h } = setup();
    h.connections.set('peer-closing1', { open: false });
    const t = Date.now();
    expect(h.linksToAnnounce(t)).toEqual(['peer-hub1']);
    expect(h.linksToAnnounce(t + 8_000)).toBeUndefined();
    expect(h.linksToAnnounce(t + LINKS_ANNOUNCE_MS)).toEqual(['peer-hub1']);
  });

  it('gives up a dial nobody answered, so a knock can dial again', async () => {
    const { mesh, h, made, dials } = setup();
    mesh.dialViaBus('peer-far1');
    await vi.advanceTimersByTimeAsync(UNANSWERED_DIAL_TIMEOUT_MS - 1_000);
    expect(mesh.punchRoomPeer('peer-far1')).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(mesh.punchRoomPeer('peer-far1')).toBe(true);
    expect(made[0].close).toHaveBeenCalled();
    expect(dials()).toEqual(['peer-far1', 'peer-far1']);
    expect(h.isDialPending('peer-far1')).toBe(true);
  });

  it('gives an answered dial its full time', async () => {
    const { mesh, h, made } = setup(true);
    mesh.dialViaBus('peer-slow1');
    await vi.advanceTimersByTimeAsync(40_000);
    expect(h.isDialPending('peer-slow1')).toBe(true);
    expect(made[0].close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(6_000);
    expect(h.isDialPending('peer-slow1')).toBe(false);
  });

  it('a full mesh still has a few links for people in the same room, and no more', () => {
    const { mesh, h, dials } = setup();
    while (h.connections.size < 20) h.connections.set(`peer-full${h.connections.size}`, { open: true, send: vi.fn() });
    expect(mesh.registerPeerConnection('peer-far1')).toBe(false);
    for (let i = 0; i < ROOM_LINK_RESERVE + 2; i++) mesh.punchRoomPeer(`peer-room${i}`);
    expect(dials()).toHaveLength(ROOM_LINK_RESERVE);
    h.toggles.autoConnect = false;
    h.connections.clear();
    expect(mesh.punchRoomPeer('peer-far1')).toBe(false);
  });
});
