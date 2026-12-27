import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/** Which hosts answer (silent: neither yes nor no), and every Peer made. */
const world = vi.hoisted(() => ({ silent: false, up: new Set<string>(), peers: [] as Array<{ host: string; destroyed: boolean; disconnected: boolean; open: boolean }> }));

vi.mock('peerjs', async () => {
  const { EventEmitter } = await import('events');
  class Peer extends EventEmitter {
    host: string;
    destroyed = false;
    disconnected = false;
    open = false;
    constructor(public id: string, options: { host: string }) {
      super();
      this.host = options.host;
      world.peers.push(this);
      queueMicrotask(() => {
        if (world.silent) return;
        if (world.up.has(this.host)) { this.open = true; this.emit('open', id); }
        else this.emit('error', Object.assign(new Error('no answer'), { type: 'network' }));
      });
    }
    connect(peer: string) { return Object.assign(new EventEmitter(), { peer, provider: this, open: false, send() {}, close() {} }); }
    reconnect() {}
    disconnect() { this.disconnected = true; this.open = false; this.emit('disconnected'); }
    destroy() { this.destroyed = true; this.open = false; }
  }
  return { default: Peer };
});

import { StandaloneSwarmMesh } from '../swarmMesh.standalone';

const CLOUD = '0.peerjs.com';
const NEARBY = '127.0.0.1';
let mesh: StandaloneSwarmMesh;

beforeEach(() => {
  vi.useFakeTimers();
  world.up = new Set([CLOUD, NEARBY]);
  world.peers.length = 0;
  world.silent = false;
  (globalThis as { swarmNearbyPort?: number }).swarmNearbyPort = 41234;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (!world.up.has(new URL(url).hostname)) throw new TypeError('Failed to fetch');
    return new Response('id');
  }));
  mesh = new StandaloneSwarmMesh();
});

afterEach(() => {
  mesh.stop();
  delete (globalThis as { swarmNearbyPort?: number }).swarmNearbyPort;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const last = () => world.peers[world.peers.length - 1];

it('stays off when it is stopped while still connecting, and starts again after', async () => {
  world.silent = true;
  const start = mesh.start();
  await vi.waitFor(() => expect(world.peers).toHaveLength(1), { timeout: 15_000 });
  expect(mesh.getPhase()).toBe('connecting');
  mesh.stop();
  world.silent = false;
  (world.peers[0] as unknown as { emit(event: string): void }).emit('open'); // the answer comes too late
  await vi.advanceTimersByTimeAsync(60_000);
  await start;
  expect(mesh.getPhase()).toBe('off');
  expect(world.peers.every((peer) => peer.destroyed)).toBe(true);
  await mesh.start();
  expect(mesh.getPhase()).toBe('online');
});

it('moves to the nearby server when the shared one is down, and back once it answers', async () => {
  world.up.delete(CLOUD);
  await mesh.start();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(mesh.getSignalingEndpoint().id).toBe('nearby');
  expect(mesh.getPhase()).toBe('online');

  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(last().host).toBe(NEARBY);

  world.up.add(CLOUD);
  await vi.advanceTimersByTimeAsync(40_000);
  expect(last().host).toBe(CLOUD);
  expect(mesh.getPhase()).toBe('online');
});

it('keeps open links while it changes servers, and lets the old Peer go after them', async () => {
  await mesh.start();
  await vi.advanceTimersByTimeAsync(100);
  const first = last();
  const link = { peer: 'peer-friend', provider: first, open: true, send() {}, close() {} };
  const { connections } = mesh as unknown as { connections: Map<string, unknown> };
  connections.set('peer-friend', link);

  world.up.delete(CLOUD);
  (first as unknown as { disconnect(): void }).disconnect();
  await vi.advanceTimersByTimeAsync(2 * 60_000);
  expect(last().host).toBe(NEARBY);
  expect(first.destroyed).toBe(false);
  expect(connections.get('peer-friend')).toBe(link);

  link.open = false;
  world.up.add(CLOUD);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(last().host).toBe(CLOUD);
  expect(first.destroyed).toBe(true);
});
