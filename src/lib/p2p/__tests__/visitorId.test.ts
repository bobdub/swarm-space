import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StandaloneSwarmMesh } from '../swarmMesh.standalone';

/** Peer IDs the signaling server already has a tab for. */
const held = vi.hoisted(() => new Set<string>());
const asked = vi.hoisted(() => [] as string[]);

vi.mock('peerjs', () => ({
  default: class {
    destroyed = false;
    constructor(readonly id: string) { asked.push(id); }
    on(event: string, handler: (arg: unknown) => void) {
      if (event === 'error' && held.has(this.id)) queueMicrotask(() => handler({ type: 'unavailable-id', message: `ID "${this.id}" is taken` }));
      if (event === 'open' && !held.has(this.id)) queueMicrotask(() => handler(this.id));
    }
    removeAllListeners() {}
    destroy() { this.destroyed = true; }
  },
}));
vi.mock('../globalCell', () => ({ getGlobalCell: () => ({ getKnownPeers: () => [], onPeersChange: () => () => {}, pulsePresence: vi.fn(), sendInviteKnock: vi.fn() }) }));

const OWN = 'peer-4bab2cb3acdf990d';
const HOST = 'peer-16efa80e4aa47f38';

type Harness = { connectSignaling: () => Promise<void>; scheduleReconnect: () => void; setupPeerHandlers: () => void; startIntervals: () => void; flags: { enabled: boolean } };

async function connectAt(path: string) {
  window.history.replaceState({}, '', path);
  const mesh = new StandaloneSwarmMesh();
  const h = mesh as unknown as Harness;
  h.flags.enabled = true;
  h.scheduleReconnect = vi.fn();
  // Only the way to an ID matters here, not what a node does once online.
  h.setupPeerHandlers = () => { throw new Error('online'); };
  await h.connectSignaling();
  return mesh.getPeerId();
}

describe('the ID of a tab opened with a HotBox Share', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('swarm-mesh-node-id', OWN.slice(5));
    held.clear();
    asked.length = 0;
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => { window.history.replaceState({}, '', '/'); vi.restoreAllMocks(); });

  it("is this browser's own while nobody else holds it", async () => {
    expect(await connectAt(`/hotbox/${HOST}`)).toBe(OWN);
    expect(asked).toEqual([OWN]);
  });

  it('is a new one at once when another tab holds it, and the stored one stays', async () => {
    held.add(OWN);
    const id = await connectAt(`/hotbox/${HOST}`);
    expect(id).toMatch(/^peer-[0-9a-f]{16}$/);
    expect(id).not.toBe(OWN);
    expect(asked).toEqual([OWN, id]);
    expect(localStorage.getItem('swarm-mesh-node-id')).toBe(OWN.slice(5));
  });

  it('never changes on any other page, nor on your own invite', async () => {
    held.add(OWN);
    expect(await connectAt('/brain')).toBe(OWN);
    expect(await connectAt(`/hotbox/${OWN}`)).toBe(OWN);
    expect(asked).toEqual([OWN, OWN]);
  });
});
