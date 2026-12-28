import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const HOST = 'peer-00112233aabbccdd';
const HASH = `#bot=feedfacefeedface&node=0123456789abcdef&key=${'ab'.repeat(32)}`;

beforeEach(() => { vi.resetModules(); localStorage.clear(); });
afterEach(() => window.history.replaceState(null, '', '/'));

async function meshAt(path: string) {
  window.history.replaceState(null, '', path);
  const { getSwarmMeshStandalone } = await import('@/lib/p2p/swarmMesh.standalone');
  return getSwarmMeshStandalone();
}

it('runs a bot\'s tab under its reserved ID with auto-connect and mining locked off', async () => {
  localStorage.setItem('swarm-mesh-node-id', 'ffffffffffffffff');
  const mesh = await meshAt(`/agent/${HOST}${HASH}`);
  expect(mesh.getPeerId()).toBe('peer-0123456789abcdef');
  expect(localStorage.getItem('swarm-mesh-node-id')).toBe('ffffffffffffffff');
  mesh.setToggle('autoConnect', true);
  mesh.setToggle('mining', true);
  expect(mesh.getToggles()).toEqual({ autoConnect: false, mining: false, libraryExchange: false });
  // Moving about in the app doesn't lift it.
  window.history.replaceState(null, '', '/explore');
  mesh.setToggle('autoConnect', true);
  expect(mesh.isAutoConnectEnabled()).toBe(false);
});

it('links to the caretaker and nobody else', async () => {
  const mesh = await meshAt(`/agent/${HOST}${HASH}`) as unknown as {
    peer: object; dialPeer: (id: string, source: string) => boolean; setupPeerHandlers: (peer: object) => void; handleConnection: () => void;
  };
  const connect = vi.fn(() => ({ on: vi.fn(), close: vi.fn() }));
  const handlers = new Map<string, (conn: object) => void>();
  mesh.peer = { connect, destroyed: false, disconnected: false };
  mesh.handleConnection = vi.fn();
  expect(mesh.dialPeer('peer-somebodyelse', 'manual')).toBe(false);
  expect(mesh.dialPeer(HOST, 'manual')).toBe(true);
  expect(connect).toHaveBeenCalledTimes(1);

  mesh.setupPeerHandlers({ on: (name: string, fn: (conn: object) => void) => handlers.set(name, fn) });
  const stranger = { peer: 'peer-somebodyelse', close: vi.fn(), on: vi.fn() };
  handlers.get('connection')!(stranger);
  expect(stranger.close).toHaveBeenCalled();
});

it('leaves the caretaker\'s own browser an ordinary one on their own link', async () => {
  localStorage.setItem('swarm-mesh-node-id', '00112233aabbccdd');
  const mesh = await meshAt(`/agent/${HOST}${HASH}`);
  expect(mesh.getPeerId()).toBe(HOST);
  expect(mesh.isAutoConnectEnabled()).toBe(true);
});
