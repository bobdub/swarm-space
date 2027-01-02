import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TorrentSwarm, type MeshTransportAdapter } from '../torrentSwarm.standalone';

type Sharing = typeof import('../backgroundSharing');
/** The app's side (desktop/src/keepSharing.cjs). */
let said: Record<string, unknown> | null;
let sharing: Sharing;
const tell = (next: Record<string, unknown>) => {
  said = { ...said, ...next };
  window.dispatchEvent(new CustomEvent('swarm:sharing', { detail: said }));
};

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: new Date('2027-01-15T12:00:00Z') });
  said = { on: false, speed: 1, data: 1, out: true, node: true };
  vi.stubGlobal('location', { ...window.location, origin: 'https://swarm.localhost' });
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit = {}) => {
    if (init.method === 'POST') said = { ...said, ...JSON.parse(String(init.body)) };
    return said ? Response.json(said) : new Response('<!doctype html>');
  }));
  sharing = await import('../backgroundSharing');
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('leaves every other browser, and an older app, as they were', async () => {
  vi.stubGlobal('location', { ...window.location, origin: 'https://swarm-space.lovable.app' });
  await sharing.startBackgroundSharing();
  expect(fetch).not.toHaveBeenCalled();
  expect([sharing.sharesFiles(), sharing.minesNow(), sharing.mayShare(5e9), sharing.sharingChoice()]).toEqual([true, true, true, null]);

  vi.stubGlobal('location', { ...window.location, origin: 'https://swarm.localhost' });
  said = null;
  await sharing.startBackgroundSharing();
  expect([sharing.sharesFiles(), sharing.minesNow(), sharing.mayShare(5e9), sharing.sharingChoice()]).toEqual([true, true, true, null]);
});

it('shares nothing with no window open until the person chose it, nor before the app answered', async () => {
  const started = sharing.startBackgroundSharing();
  expect(sharing.sharesFiles()).toBe(false);
  await started;
  expect([sharing.sharesFiles(), sharing.mayShare(1), sharing.minesNow()]).toEqual([false, false, false]);
  tell({ out: false });
  expect([sharing.sharesFiles(), sharing.mayShare(5e9), sharing.minesNow()]).toEqual([true, true, true]);
  expect(sharing.sentThisMonth()).toBe(0);
  tell({ out: true });
  await sharing.chooseSharing({ on: true });
  expect([sharing.sharesFiles(), sharing.mayShare(1), sharing.minesNow()]).toEqual([true, true, false]);
  // Only SwarmOS's node was promised to leave mining alone.
  tell({ node: false });
  expect(sharing.minesNow()).toBe(true);
});

it('keeps to the speed and to the data of a month', async () => {
  said = { ...said, on: true };
  await sharing.startBackgroundSharing();
  expect(sharing.mayShare(2_000_000)).toBe(true);
  vi.advanceTimersByTime(1_900);
  expect(sharing.mayShare(1)).toBe(false);
  vi.advanceTimersByTime(200);
  expect(sharing.mayShare(8_000_000)).toBe(true);
  // Longer than an asker waits: no, in time to ask somebody else.
  const late = sharing.waitToShare(1, 1_000);
  await vi.advanceTimersByTimeAsync(1_200);
  expect(await late).toBe(false);
  const next = sharing.waitToShare(1);
  await vi.advanceTimersByTimeAsync(7_000);
  expect(await next).toBe(true);
  expect(sharing.sentThisMonth()).toBe(10_000_001);

  tell({ speed: 0 });
  expect(sharing.mayShare(995_000_000)).toBe(false);
  expect(sharing.mayShare(989_999_999)).toBe(true);
  expect(sharing.sharesFiles()).toBe(false);
  vi.setSystemTime(new Date('2027-02-01T00:00:00Z'));
  expect([sharing.sentThisMonth(), sharing.mayShare(995_000_000)]).toEqual([0, true]);
});

it('a torrent is not offered or served until sharing is chosen, and is announced then', async () => {
  await sharing.startBackgroundSharing();
  vi.useRealTimers();
  const sent: string[] = [];
  const announced: string[] = [];
  let deliver: (peerId: string, payload: unknown) => void = () => undefined;
  const transport: MeshTransportAdapter = {
    localPeerId: 'me',
    send: async (_channel, _peer, payload) => { sent.push((payload as { msg: string }).msg); return true; },
    broadcast: (_channel, payload) => { announced.push((payload as { msg: string }).msg); },
    onMessage: (_channel, handler) => { deliver = handler; return () => undefined; },
    getConnectedPeerIds: () => ['p1'],
    sharesFiles: sharing.sharesFiles,
    mayShare: sharing.mayShare,
    onSharingChange: sharing.onSharingChange,
  };
  const swarm = new TorrentSwarm(transport);
  swarm.start();
  const { id } = await swarm.seed('a.txt', new TextEncoder().encode('hello'), 'me');
  const ask = () => {
    deliver('p1', { msg: 'interested', manifestId: id, payload: null });
    deliver('p1', { msg: 'request', manifestId: id, payload: { index: 0 } });
  };
  ask();
  expect([sent, announced]).toEqual([[], []]);
  await sharing.chooseSharing({ on: true });
  expect(announced).toEqual(['announce']);
  ask();
  expect(sent).toEqual(['have', 'piece']);
  await sharing.chooseSharing({ on: false });
  ask();
  expect(sent).toHaveLength(2);
  swarm.stop();
});

it('the files of a draft wait as well, and a coin with a chain of its own is not mined', async () => {
  await sharing.startBackgroundSharing();
  const { AccountFiles } = await import('@/lib/account/accountFiles');
  const sent: unknown[] = [];
  const mesh = {
    send: async (_channel: string, _peer: string, part: unknown) => { sent.push(JSON.parse((part as { text: string }).text)); return true; },
    provenUserId: () => 'me', getConnectedPeerIds: () => ['p1'], onMessage: () => () => undefined,
  } as unknown as ConstructorParameters<typeof AccountFiles>[0];
  const files = new AccountFiles(mesh, () => 'me', { lacking: async () => [], read: async () => new Uint8Array(3), accept: async () => true } as never);
  const want = { id: 'a', i: 0, of: 1, text: JSON.stringify({ kind: 'want', hash: 'h' }) };
  await files.receive('p1', want);
  expect(sent).toEqual([{ kind: 'file', hash: 'h' }]);
  await sharing.chooseSharing({ on: true });
  await files.receive('p1', want);
  expect(sent[1]).toEqual({ kind: 'file', hash: 'h', data: 'AAAA' });
  expect(sharing.sentThisMonth()).toBe(4);

  const { CellSession } = await import('@/lib/blockchain/cellChain/cellSync');
  const miningEnabled = vi.fn(() => false);
  const transport = { selfPeerId: () => 'me', peers: () => [], send: () => undefined, onMessage: () => () => undefined, onPeersChange: () => () => undefined };
  const cell = new CellSession('c', {} as never, transport, { signers: async () => null, miningEnabled, claimStore: null });
  await cell.tick();
  expect(miningEnabled).not.toHaveBeenCalled();
  tell({ out: false });
  await cell.tick();
  expect(miningEnabled).toHaveBeenCalled();
});

it('goes slower while the computer is busy, also with a window open, and at once at full speed afterwards', async () => {
  said = { ...said, on: true, out: false };
  await sharing.startBackgroundSharing();
  sharing.setPace(0.5);
  expect([sharing.mayShare(1_000_000), sharing.mayShare(1)]).toEqual([true, false]);
  vi.advanceTimersByTime(2_000);
  // More than a month may hold with no window open, which counts for nothing here.
  expect(sharing.mayShare(5e9)).toBe(true);
  const waiting = sharing.waitToShare(5e9, 1_000);
  sharing.setPace(0);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(await waiting).toBe(true);
  expect([sharing.mayShare(5e9), sharing.sentThisMonth()]).toEqual([true, 0]);
  // The slower of the two counts.
  tell({ out: true, speed: 0.1 });
  sharing.setPace(0.5);
  expect(sharing.mayShare(1_000_000)).toBe(true);
  vi.advanceTimersByTime(9_000);
  expect(sharing.mayShare(1)).toBe(false);
  vi.advanceTimersByTime(1_000);
  expect(sharing.mayShare(1)).toBe(true);
});

it('counts a text as the bytes it is sent as', async () => {
  said = { ...said, on: true };
  await sharing.startBackgroundSharing();
  expect(await sharing.waitToShare('蜂'.repeat(50))).toBe(true);
  expect(sharing.sentThisMonth()).toBe(150);
});
