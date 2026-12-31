import { afterEach, describe, expect, it, vi } from 'vitest';
import { localSignalingEndpoint, nearbyEndpoint, PEERJS_CLOUD_ENDPOINT, SignalingEndpointRotation, resolveSignalingEndpoints } from '../signalingEndpoints';
import { loadRendezvousConfig } from '../rendezvousConfig';

describe('signaling endpoints', () => {
  it('defaults to PeerJS Cloud alone', () => {
    expect(resolveSignalingEndpoints({})).toEqual([PEERJS_CLOUD_ENDPOINT]);
  });
  it('puts configured servers first and keeps PeerJS Cloud as the last resort', () => {
    const list = resolveSignalingEndpoints({
      VITE_PEERJS_ENDPOINTS: JSON.stringify([{ host: 'a.example.org' }, { host: 'bad host' }, { host: '0.peerjs.com', port: 443, path: '/' }]),
      VITE_PEERJS_HOST: 'b.example.org',
      VITE_PEERJS_PORT: '9000',
      VITE_PEERJS_SECURE: 'false',
      VITE_PEERJS_PATH: 'myapp',
    });
    expect(list.map(e => e.host)).toEqual(['a.example.org', '0.peerjs.com', 'b.example.org']);
    expect(list[2]).toMatchObject({ port: 9000, secure: false, path: '/myapp' });
  });
  it('ignores an unparseable endpoint list', () => {
    expect(resolveSignalingEndpoints({ VITE_PEERJS_ENDPOINTS: '{nope' })).toEqual([PEERJS_CLOUD_ENDPOINT]);
  });
  it('fails over after consecutive failures and wraps around', () => {
    const rotation = new SignalingEndpointRotation(resolveSignalingEndpoints({ VITE_PEERJS_HOST: 'self.example.org' }), 2);
    expect(rotation.current().host).toBe('self.example.org');
    expect(rotation.reportFailure()).toBe(false);
    expect(rotation.reportFailure()).toBe(true);
    expect(rotation.current().host).toBe('0.peerjs.com');
    rotation.reportFailure();
    rotation.reportSuccess();
    expect(rotation.reportFailure()).toBe(false);
    expect(rotation.reportFailure()).toBe(true);
    expect(rotation.current().host).toBe('self.example.org');
  });
  it('never rotates with a single endpoint', () => {
    const rotation = new SignalingEndpointRotation([PEERJS_CLOUD_ENDPOINT], 1);
    expect(rotation.reportFailure()).toBe(false);
    expect(rotation.current()).toBe(PEERJS_CLOUD_ENDPOINT);
  });
});

describe('the nearby server inside Swarm Browser', () => {
  const app = globalThis as { swarmNearbyPort?: unknown };
  afterEach(() => { delete app.swarmNearbyPort; });

  it('exists only where the app gave its port', () => {
    expect(nearbyEndpoint()).toBeNull();
    for (const port of ['80', 0, 70000, 1.5]) { app.swarmNearbyPort = port; expect(nearbyEndpoint()).toBeNull(); }
    app.swarmNearbyPort = 41234;
    expect(nearbyEndpoint()).toMatchObject({ host: '127.0.0.1', port: 41234, secure: false });
  });

  it('comes after every shared server, and is left for the first of them', () => {
    const rotation = new SignalingEndpointRotation([PEERJS_CLOUD_ENDPOINT], 2);
    // The app may name its port after the mesh has started.
    app.swarmNearbyPort = 41234;
    expect(rotation.isNearby()).toBe(false);
    rotation.reportFailure();
    expect(rotation.reportFailure()).toBe(true);
    expect(rotation.isNearby()).toBe(true);
    rotation.goHome();
    expect(rotation.current()).toBe(PEERJS_CLOUD_ENDPOINT);
  });
});

describe('swarm://local/signaling', () => {
  const word = 'a1'.repeat(32);
  const says = (body: unknown, ok = true) => vi.stubGlobal('fetch', vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: ok ? 200 : 404 })));
  afterEach(() => { vi.unstubAllGlobals(); });

  it('is asked for only inside Swarm Browser, and only a place on this computer is taken', async () => {
    says({ url: `ws://127.0.0.1:41234/${word}/` });
    expect(await localSignalingEndpoint('swarm-space.lovable.app')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(await localSignalingEndpoint('swarm.localhost')).toEqual({ id: 'swarm-local', label: 'swarm://local/signaling', host: '127.0.0.1', port: 41234, secure: false, path: `/${word}/` });
    for (const url of [null, `ws://127.0.0.1:99999/${word}/`, `ws://192.168.1.4:7776/${word}/`, 'ws://127.0.0.1:41234/', `ws://127.0.0.1:41234/${word}/?pool=x`, `ws://127.0.0.1:1@evil.test/${word}/`]) {
      says({ url });
      expect(await localSignalingEndpoint('swarm.localhost')).toBeNull();
    }
    says({ url: null }, false);
    expect(await localSignalingEndpoint('swarm.localhost')).toBeNull();
    says('<title>SWARM</title>');
    expect(await localSignalingEndpoint('swarm.localhost')).toBeNull();
  });

  it('comes first, and after one failure the servers are tried without it', () => {
    const local = { id: 'swarm-local', label: 'local', host: '127.0.0.1', port: 1, secure: false, path: '/' };
    const rotation = new SignalingEndpointRotation([PEERJS_CLOUD_ENDPOINT], 2);
    rotation.useLocal(local);
    expect(rotation.current()).toBe(local);
    expect(rotation.home()).toBe(PEERJS_CLOUD_ENDPOINT);
    expect(rotation.reportFailure()).toBe(true);
    expect(rotation.current()).toBe(PEERJS_CLOUD_ENDPOINT);
    // Asked again for every connection: that alone never moves the mesh.
    rotation.useLocal(local);
    expect(rotation.current()).toBe(PEERJS_CLOUD_ENDPOINT);
    rotation.useLocal(null);
    expect(rotation.current()).toBe(PEERJS_CLOUD_ENDPOINT);
    rotation.useLocal(local);
    rotation.goHome();
    expect(rotation.current()).toBe(local);
  });

  it('is left alone by a build with servers of its own, so that its website and its app meet at the same one', () => {
    const local = { id: 'swarm-local', label: 'local', host: '127.0.0.1', port: 1, secure: false, path: '/' };
    for (const env of [{ VITE_PEERJS_HOST: 'self.example.org' }, { VITE_PEERJS_ENDPOINTS: '[{"host":"self.example.org"}]' }]) {
      const rotation = new SignalingEndpointRotation(resolveSignalingEndpoints(env), 2);
      expect(rotation.takesLocal()).toBe(false);
      rotation.useLocal(local);
      expect(rotation.isLocal()).toBe(false);
      expect(rotation.current().host).toBe('self.example.org');
    }
    expect(new SignalingEndpointRotation(resolveSignalingEndpoints({}), 2).takesLocal()).toBe(true);
  });
});

it('names no beacon of its own, so peers never announce themselves to a stranger’s address', () => {
  expect(loadRendezvousConfig().beacons).toEqual([]);
});
