import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A room of several bridges on an in-memory mesh. A dial opens a channel only
// when both sides dial within PUNCH_MS of each other, like two devices behind
// strict routers: one-sided dials (all that room-sync gives without Gun) fail.

type Payload = Record<string, unknown> & { msgType: string; from: string; to?: string; hops?: number };
type Handler = (from: string, payload: unknown) => void;
const PUNCH_MS = 1_000;
const nodes = new Map<string, { handler: Handler | null; edges: Set<string>; old: boolean }>();
const dials = new Map<string, number>();
const wire: Array<{ by: string; to: string; p: Payload }> = [];
/** Channels that look open but carry nothing. */
const dead = new Set<string>();
let canPunch = true;
const pair = (a: string, b: string) => [a, b].sort().join('|');

function link(a: string, b: string) { nodes.get(a)!.edges.add(b); nodes.get(b)!.edges.add(a); }
function cut(a: string, b: string) { nodes.get(a)!.edges.delete(b); nodes.get(b)!.edges.delete(a); }

function makeMesh(id: string, old: boolean) {
  const me = { handler: null as Handler | null, edges: new Set<string>(), old };
  nodes.set(id, me);
  const deliver = (to: string, payload: unknown) => {
    const p = JSON.parse(JSON.stringify(payload)) as Payload;
    wire.push({ by: id, to, p });
    if (dead.has(pair(id, to))) return;
    // An older version has no case for the new messages, except that it
    // relays anything addressed to somebody else.
    if (nodes.get(to)?.old && p.to === to && ['direct-knock', 'direct-probe', 'peer-witness'].includes(p.msgType)) return;
    setTimeout(() => nodes.get(to)?.handler?.(id, p), 20);
  };
  const dial = (to: string) => {
    if (me.edges.has(to)) return false;
    const theirs = dials.get(`${to}>${id}`);
    dials.set(`${id}>${to}`, Date.now());
    if (canPunch && theirs !== undefined && Date.now() - theirs <= PUNCH_MS) setTimeout(() => link(id, to), 100);
    return true;
  };
  return {
    broadcast: (_c: string, payload: unknown) => { for (const to of me.edges) deliver(to, payload); },
    send: async (_c: string, to: string, payload: unknown) => {
      if (!me.edges.has(to)) return false;
      deliver(to, payload);
      return true;
    },
    onMessage: (c: string, h: Handler) => { if (c !== 'webrtc-signal') return () => {}; me.handler = h; return () => { me.handler = null; }; },
    getConnectedPeerIds: () => [...me.edges],
    getPeerId: () => id,
    registerPeerConnection: dial,
    ...(old ? {} : { punchRoomPeer: dial }),
    pingPeer: () => {},
    getPeerRttMs: (p: string) => (me.edges.has(p) && !dead.has(pair(id, p)) ? 40 : null),
  };
}

async function makeNode(id: string, old = false) {
  vi.resetModules();
  const bridge = await import('../webrtcSignalingBridge.standalone');
  const graph = await import('../roomGraph');
  graph.setRoomGraphTransportFactory(null);
  bridge.startSignalingBridge(makeMesh(id, old) as never);
  const heard: string[] = [];
  const signals: string[] = [];
  bridge.onRoomChatMessage((m) => { if (m.senderPeerId !== id) heard.push(m.text); });
  bridge.onSignal((e) => { if (['offer', 'answer', 'candidate'].includes(e.msgType)) signals.push(`${e.from}:${e.msgType}`); });
  return {
    id, bridge, heard, signals,
    join: () => { bridge.announceJoinRoom('r', `u${id}`, id); bridge.helloRoom('r'); },
    state: (p: string) => bridge.getRoomLinks().find((l) => l.peerId === p)?.state ?? null,
    say: (text: string) => bridge.sendRoomChatMessage('r', text, `u${id}`, id),
  };
}
type Node = Awaited<ReturnType<typeof makeNode>>;
const run = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const states = (list: Node[]) => list.flatMap((a) => list.filter((b) => b !== a).map((b) => a.state(b.id)));
const relayedBy = (by: string, msgType: string, to?: string) =>
  wire.filter((w) => w.by === by && w.p.from !== by && w.p.msgType === msgType && (!to || w.to === to));

let started: Node[] = [];
async function room(ids: string[], edges: Array<[string, string]>, old: string[] = []) {
  const list: Node[] = [];
  for (const id of ids) list.push(await makeNode(id, old.includes(id)));
  for (const [a, b] of edges) link(a, b);
  for (const n of list) n.join();
  started = list;
  return list;
}

beforeEach(() => {
  nodes.clear(); dials.clear(); dead.clear(); wire.length = 0; canPunch = true;
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { for (const n of started) n.bridge.stopSignalingBridge(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('a room that starts as a star around B', () => {
  it('becomes a full direct web with no Gun at all', async () => {
    const all = await room(['A', 'B', 'C', 'D'], [['A', 'B'], ['B', 'C'], ['B', 'D']]);
    await run(12_000);
    expect(states(all)).toEqual(Array(12).fill('direct'));
  });

  it('a line A-B-C-D closes up too', async () => {
    const all = await room(['A', 'B', 'C', 'D'], [['A', 'B'], ['B', 'C'], ['C', 'D']]);
    await run(40_000);
    expect(states(all)).toEqual(Array(12).fill('direct'));
  });

  it('once direct, B relays nothing for A and C, and everyone still hears everyone once', async () => {
    const [A, B, C] = await room(['A', 'B', 'C'], [['A', 'B'], ['B', 'C']]);
    await run(20_000);
    expect(states([A!, B!, C!])).toEqual(Array(6).fill('direct'));
    wire.length = 0;
    A!.say('hello');
    A!.bridge.sendRoomPresence('r', { avatarId: 'x' });
    A!.bridge.sendMediaState('r', { camera: false, mic: true });
    await run(30_000);
    expect(wire.filter((w) => w.p.from !== w.by)).toEqual([]);
    expect(B!.heard).toEqual(['hello']);
    expect(C!.heard).toEqual(['hello']);
  });
});

describe('a pair that cannot connect directly', () => {
  it('first contact is not held up: setup goes through B at once', async () => {
    canPunch = false;
    const [A, , C] = await room(['A', 'B', 'C'], [['A', 'B'], ['B', 'C']]);
    await run(100);
    A!.bridge.sendSignalViaMesh('C', 'r', 'offer', {});
    await run(100);
    expect(C!.signals).toEqual(['A:offer']);
  });

  it('after a drop, holds call setup for a moment, then sends it through B in order', async () => {
    const [A, , C] = await room(['A', 'B', 'C'], [['A', 'B'], ['B', 'C'], ['A', 'C']]);
    await run(15_000);
    canPunch = false;
    cut('A', 'C');
    await run(500);
    A!.bridge.sendSignalViaMesh('C', 'r', 'offer', {});
    A!.bridge.sendSignalViaMesh('C', 'r', 'candidate', {});
    await run(400);
    expect(C!.signals).toEqual([]);
    await run(2_000);
    expect(C!.signals).toEqual(['A:offer', 'A:candidate']);
    expect(A!.state('C')).toBe('fallback');
    // Chat keeps flowing through B, and the knocks go on.
    A!.say('via B');
    wire.length = 0;
    await run(60_000);
    expect(C!.heard).toEqual(['via B']);
    expect(wire.some((w) => w.by === 'A' && w.p.msgType === 'direct-knock')).toBe(true);
    // The path clears: the fallback retires on its own.
    canPunch = true;
    await run(130_000);
    expect(A!.state('C')).toBe('direct');
    wire.length = 0;
    A!.say('straight');
    await run(1_000);
    expect(C!.heard).toEqual(['via B', 'straight']);
    expect(relayedBy('B', 'chat-message')).toEqual([]);
  });

  it('held setup goes straight across when the channel opens in time', async () => {
    const [A, , C] = await room(['A', 'B', 'C'], [['A', 'B'], ['B', 'C'], ['A', 'C']]);
    await run(15_000);
    canPunch = false;
    cut('A', 'C');
    await run(500);
    A!.bridge.sendSignalViaMesh('C', 'r', 'offer', {});
    await run(100);
    expect(C!.signals).toEqual([]);
    link('A', 'C');
    await run(700);
    expect(C!.signals).toEqual(['A:offer']);
    expect(relayedBy('B', 'offer')).toEqual([]);
  });
});

describe('losing a direct link', () => {
  it('asks who still sees them, keeps them, and reconnects', async () => {
    const [A, , C] = await room(['A', 'B', 'C'], [['A', 'B'], ['B', 'C'], ['A', 'C']]);
    await run(15_000);
    wire.length = 0;
    cut('A', 'C');
    await run(600);
    const asked = wire.filter((w) => w.by === 'A' && w.p.msgType === 'peer-witness');
    expect(asked.map((w) => w.to)).toEqual(['B']);
    expect(wire.some((w) => w.by === 'B' && w.to === 'A' && w.p.msgType === 'peer-witness'
      && (w.p.data as { seen: boolean }).seen)).toBe(true);
    await run(20_000);
    expect(A!.bridge.isRoomPeerPresent('r', 'C')).toBe(true);
    expect([A!.state('C'), C!.state('A')]).toEqual(['direct', 'direct']);
  });

  it('nobody sees a peer who vanished, so the usual silence rule removes them', async () => {
    const [A, B, C] = await room(['A', 'B', 'C'], [['A', 'B'], ['B', 'C'], ['A', 'C']]);
    await run(15_000);
    canPunch = false;
    C!.bridge.stopSignalingBridge();
    cut('A', 'C'); cut('B', 'C');
    await run(90_000);
    expect(A!.bridge.isRoomPeerPresent('r', 'C')).toBe(true);
    await run(70_000);
    expect(A!.bridge.isRoomPeerPresent('r', 'C')).toBe(false);
    expect(B!.bridge.isRoomPeerPresent('r', 'C')).toBe(false);
    expect(A!.state('C')).toBeNull();
  });

  it('a channel that dies while looking open loses no chat line and repeats none', async () => {
    const [A, , C] = await room(['A', 'B', 'C'], [['A', 'B'], ['B', 'C'], ['A', 'C']]);
    await run(15_000);
    A!.say('before');
    await run(200);
    dead.add('A|C');
    A!.say('into the void');
    await run(30_000);
    expect(A!.state('C')).toBe('fallback');
    A!.say('after');
    await run(1_000);
    expect(C!.heard).toEqual(['before', 'into the void', 'after']);
  });

  it('someone who leaves on purpose is neither asked about nor knocked for', async () => {
    const [A, , C] = await room(['A', 'B', 'C'], [['A', 'B'], ['B', 'C'], ['A', 'C']]);
    await run(15_000);
    wire.length = 0;
    C!.bridge.announceLeaveRoom('r');
    await run(100);
    cut('A', 'C'); cut('B', 'C');
    await run(10_000);
    expect(A!.state('C')).toBeNull();
    expect(wire.filter((w) => ['direct-knock', 'peer-witness'].includes(w.p.msgType))).toEqual([]);
  });
});

describe('trust and older versions', () => {
  it('a forged link list does not stop B relaying', async () => {
    canPunch = false;
    const [A, , C] = await room(['A', 'B', 'C'], [['A', 'B'], ['B', 'C']]);
    await run(5_000);
    const forge = (from: string, links: string[]) => nodes.get('B')!.handler!('X', { msgType: 'room-heartbeat', from, roomId: 'r', data: { links }, ts: Date.now() });
    forge('A', ['C']); forge('C', ['A']);
    A!.say('still here');
    await run(1_000);
    expect(C!.heard).toEqual(['still here']);
  });

  it('an older version in the middle still passes the knock on', async () => {
    const [A, , C] = await room(['A', 'B', 'C'], [['A', 'B'], ['B', 'C']], ['B']);
    await run(15_000);
    expect([A!.state('C'), C!.state('A'), A!.state('B')]).toEqual(['direct', 'direct', 'direct']);
  });
});

describe('knocks', () => {
  /** What B does when it knocks on C through A, or hears C's knock. */
  async function caller(punch: () => boolean, edges = ['A']) {
    const node = await import('../webrtcSignalingBridge.standalone');
    const mesh = makeMesh('B', false);
    for (const id of edges) { makeMesh(id, false); link('B', id); }
    const punchRoomPeer = vi.fn(punch);
    const registerPeerConnection = vi.fn(() => false);
    node.startSignalingBridge({ ...mesh, punchRoomPeer, registerPeerConnection } as never);
    node.announceJoinRoom('r', 'uB', 'B');
    const says = (from: string, p: Partial<Payload>) => nodes.get('B')!.handler!(from, { roomId: 'r', ts: Date.now(), ...p });
    return { node, punchRoomPeer, registerPeerConnection, says };
  }
  const knocksBy = (by: string) => wire.filter((w) => w.by === by && w.p.msgType === 'direct-knock');

  it('the one who knocks clears old failures too, each time it knocks', async () => {
    const { node, punchRoomPeer, says } = await caller(() => true);
    says('A', { msgType: 'room-sync', from: 'A', to: 'B', participants: ['A', 'B', 'C'] });
    await run(10_000);
    const knocks = knocksBy('B').filter((w) => w.p.to === 'C');
    expect(knocks.length).toBeGreaterThan(1);
    expect(punchRoomPeer.mock.calls.filter(([id]: unknown[]) => id === 'C')).toHaveLength(knocks.length);
    node.stopSignalingBridge();
  });

  it('with nobody to carry the knock, the dial keeps its cooldowns', async () => {
    const { node, punchRoomPeer, registerPeerConnection, says } = await caller(() => true, []);
    says('C', { msgType: 'join-room', from: 'C' });
    await run(10_000);
    expect(registerPeerConnection).toHaveBeenCalledWith('C');
    expect(punchRoomPeer).not.toHaveBeenCalled();
    node.stopSignalingBridge();
  });

  it('one that started no dial does not use up the next', async () => {
    let free = false;
    const { node, punchRoomPeer, says } = await caller(() => free);
    const knock = () => says('A', { msgType: 'direct-knock', from: 'C', to: 'B', data: { id: `${Math.random()}` } });
    knock();
    free = true;
    knock();
    knock();
    expect(punchRoomPeer).toHaveBeenCalledTimes(2);
    node.stopSignalingBridge();
  });

  it('cross a member who does not reach the target, and stop at the hop budget', async () => {
    const { node, says } = await caller(() => true, ['A', 'D']);
    says('A', { msgType: 'direct-knock', from: 'A', to: 'Z', data: { id: 'k1' } });
    says('A', { msgType: 'direct-knock', from: 'A', to: 'Z', data: { id: 'k1' } });
    says('A', { msgType: 'direct-knock', from: 'A', to: 'Z', data: { id: 'k2' }, hops: 4 });
    await run(10);
    expect(knocksBy('B').filter((w) => w.p.from === 'A').map((w) => [w.to, w.p.hops, (w.p.data as { id: string }).id])).toEqual([['D', 1, 'k1']]);
    node.stopSignalingBridge();
  });
});
