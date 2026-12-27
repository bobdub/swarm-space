import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// B and C share a room and only know each other through A. Each node gets its
// own copy of the signaling bridge and call manager on an in-memory mesh that
// can lose chosen messages.

type Handler = (from: string, payload: unknown) => void;
const nodes = new Map<string, { handler: Handler | null; edges: Set<string> }>();
type Wire = { msgType: string; from: string; to?: string; data?: { offerId?: string; answerTo?: string } };
const sent: Wire[] = [];
/** True loses this message on its way. */
let lose: (p: Wire) => boolean = () => false;

function makeMesh(id: string) {
  nodes.set(id, { handler: null, edges: new Set() });
  const me = () => nodes.get(id)!;
  const deliver = (to: string, payload: unknown) => {
    const copy = JSON.parse(JSON.stringify(payload)) as Wire;
    if (copy.from === id) sent.push(copy);
    if (lose(copy)) return;
    setTimeout(() => nodes.get(to)?.handler?.(id, copy), 5);
  };
  return {
    broadcast: (_c: string, payload: unknown) => { for (const to of me().edges) deliver(to, payload); },
    send: async (_c: string, to: string, payload: unknown) => {
      if (!me().edges.has(to)) return false;
      deliver(to, payload);
      return true;
    },
    onMessage: (c: string, h: Handler) => { if (c !== 'webrtc-signal') return () => {}; me().handler = h; return () => { me().handler = null; }; },
    getConnectedPeerIds: () => Array.from(me().edges),
    getPeerId: () => id,
    dialViaBus: () => false,
  };
}
function link(a: string, b: string) { nodes.get(a)!.edges.add(b); nodes.get(b)!.edges.add(a); }

let pcSeq = 0;
class FakePC {
  id = ++pcSeq;
  owner = '';
  signalingState: RTCSignalingState = 'stable';
  connectionState: RTCPeerConnectionState = 'new';
  iceConnectionState = 'new';
  remoteDescription: RTCSessionDescriptionInit | null = null;
  localDescription: RTCSessionDescriptionInit | null = null;
  currentLocalDescription: RTCSessionDescriptionInit | null = null;
  onicecandidate: unknown = null;
  ontrack: unknown = null;
  onconnectionstatechange: (() => void) | null = null;
  oniceconnectionstatechange: unknown = null;
  onnegotiationneeded: unknown = null;
  onsignalingstatechange: (() => void) | null = null;
  offers = 0;
  closed = false;
  addTransceiver = vi.fn(() => ({ sender: { track: null, replaceTrack: async () => {} }, receiver: { track: null }, mid: null }));
  getSenders = vi.fn(() => [] as RTCRtpSender[]);
  getReceivers = vi.fn(() => [{ track: { readyState: 'live', kind: 'audio' } }] as unknown as RTCRtpReceiver[]);
  getTransceivers = vi.fn(() => [] as RTCRtpTransceiver[]);
  addTrack = vi.fn();
  removeTrack = vi.fn();
  addIceCandidate = vi.fn(async () => {});
  close = () => { this.closed = true; this.connectionState = 'closed'; };
  sdp(type: string) { return `${type}\na=fingerprint:sha-256 FP${this.id}\n`; }
  async createOffer() { this.offers++; return { type: 'offer' as RTCSdpType, sdp: this.sdp('offer') }; }
  async createAnswer() { return { type: 'answer' as RTCSdpType, sdp: this.sdp('answer') }; }
  private settle() {
    this.onsignalingstatechange?.();
    if (this.signalingState === 'stable' && this.localDescription && this.remoteDescription && this.connectionState !== 'connected' && !this.closed) {
      this.connectionState = 'connected';
      this.onconnectionstatechange?.();
    }
  }
  async setLocalDescription(d: RTCSessionDescriptionInit) {
    if (d.type === 'rollback') { this.signalingState = 'stable'; this.settle(); return; }
    this.localDescription = d;
    if (d.type === 'answer') this.currentLocalDescription = d;
    this.signalingState = d.type === 'offer' ? 'have-local-offer' : 'stable';
    this.settle();
  }
  async setRemoteDescription(d: RTCSessionDescriptionInit) {
    this.remoteDescription = d;
    if (d.type === 'answer') this.currentLocalDescription = this.localDescription;
    this.signalingState = d.type === 'offer' ? 'have-remote-offer' : 'stable';
    this.settle();
  }
}

const allPcs: FakePC[] = [];

beforeEach(() => {
  nodes.clear(); sent.length = 0; allPcs.length = 0; lose = () => false;
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  // @ts-expect-error fake
  globalThis.RTCPeerConnection = class extends FakePC { constructor() { super(); allPcs.push(this); } };
  // @ts-expect-error shim
  globalThis.RTCSessionDescription = function (init: RTCSessionDescriptionInit) { return init; };
  // @ts-expect-error shim
  globalThis.RTCIceCandidate = function (init: RTCIceCandidateInit) { return init; };
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

async function makeNode(id: string) {
  vi.resetModules();
  const bridge = await import('@/lib/streaming/webrtcSignalingBridge.standalone');
  const { WebRTCManager } = await import('../manager');
  const mesh = makeMesh(id);
  bridge.startSignalingBridge(mesh as never);
  const m = new WebRTCManager(`user-${id}`, id);
  return { id, bridge, m };
}

function pcsOf(m: unknown): Map<string, FakePC> {
  return (m as { connections: Map<string, FakePC> }).connections;
}


const state = (n: Node, peer: string) => pcsOf(n.m).get(peer)?.connectionState;
type Node = Awaited<ReturnType<typeof makeNode>>;

async function triangle() {
  const [A, B, C] = [await makeNode('A'), await makeNode('B'), await makeNode('C')];
  link('A', 'B'); link('A', 'C');
  await A.m.joinRoom('r');
  await B.m.joinRoom('r');
  return { A, B, C };
}
/** Seconds until B and C are both in their call, or null. */
async function secondsToCall(B: Node, C: Node, max = 120) {
  for (let s = 0; s <= max; s++) {
    if (state(B, 'C') === 'connected' && state(C, 'B') === 'connected') return s;
    await vi.advanceTimersByTimeAsync(1_000);
  }
  return null;
}
const between = (p: Wire) => [p.from, p.to].sort().join() === 'B,C';

describe('call setup between two members who only share A', () => {
  it.each(['offer', 'answer'])('recovers in seconds when the first %s is lost', async (kind) => {
    const { B, C } = await triangle();
    await vi.advanceTimersByTimeAsync(20_000);
    let lost = '';
    // Every copy of the first one: it may take several ways.
    lose = (p) => {
      if (p.msgType !== kind || !between(p)) return false;
      const mid = (p as { mid?: string }).mid!;
      lost ||= mid;
      return mid === lost;
    };
    const before = allPcs.length;
    await C.m.joinRoom('r');
    const took = await secondsToCall(B, C);
    expect(lost).not.toBe('');
    expect(took).not.toBeNull();
    expect(took!).toBeLessThanOrEqual(7);
    // One connection each side did it: nothing was torn down.
    expect(allPcs.slice(before).filter((pc) => pc.closed)).toHaveLength(0);
  });

  it('takes one repeated offer once, however often it comes', async () => {
    const { B, C } = await triangle();
    await vi.advanceTimersByTimeAsync(20_000);
    // C's answers never arrive, so B repeats its offer.
    lose = (p) => p.msgType === 'answer' && p.from === 'C' && p.to === 'B';
    const before = allPcs.length;
    await C.m.joinRoom('r');
    await vi.advanceTimersByTimeAsync(17_000);
    const offers = sent.filter((p) => p.msgType === 'offer' && p.from === 'B' && p.to === 'C');
    expect(offers.length).toBeGreaterThan(2);
    expect(new Set(offers.map((p) => p.data!.offerId)).size).toBe(1);
    const answers = sent.filter((p) => p.msgType === 'answer' && p.from === 'C' && p.to === 'B');
    expect(new Set(answers.map((p) => p.data!.answerTo))).toEqual(new Set([offers[0]!.data!.offerId]));
    expect(pcsOf(C.m).get('B')!.signalingState).toBe('stable');
    expect(allPcs.slice(before).filter((pc) => pc.closed)).toHaveLength(0);
  });

  it('ignores a repeated answer to an earlier offer while a newer one is open', async () => {
    const { B, C } = await triangle();
    await C.m.joinRoom('r');
    expect(await secondsToCall(B, C)).not.toBeNull();
    const pc = pcsOf(B.m).get('C')!;
    lose = (p) => p.msgType === 'offer' && p.from === 'B';
    await B.m.createOffer('C');
    expect(pc.signalingState).toBe('have-local-offer');
    const stale = { type: 'answer', sdp: pc.remoteDescription!.sdp, answerTo: 'an-earlier-one' };
    await B.m.handleSignal({ type: 'answer', from: 'C', data: stale } as never);
    expect(pc.signalingState).toBe('have-local-offer');
  });

  it.each([['the same connection', 'ONE'], ['a rebuilt one', 'TWO']])('drops a repeat that comes after a newer offer on %s', async (_name, newer) => {
    const { B } = await triangle();
    const offer = (offerId: string, fp: string) => B.m.handleSignal({
      type: 'offer', from: 'C', data: { type: 'offer', sdp: `${offerId}\na=fingerprint:sha-256 ${fp}\n`, offerId },
    } as never);
    await offer('first', 'ONE');
    await offer('second', newer);
    const pc = pcsOf(B.m).get('C')!;
    const settled = pc.remoteDescription;
    sent.length = 0;
    await offer('first', 'ONE');
    expect(pcsOf(B.m).get('C')).toBe(pc);
    expect(pc.remoteDescription).toBe(settled);
    expect(sent.filter((p) => p.msgType === 'answer')).toEqual([]);
  });

  it('answers a repeat without rolling back a newer offer of its own', async () => {
    const { B } = await triangle();
    // B < C, so B is the polite side, which would give way in a glare.
    const offer = () => B.m.handleSignal({
      type: 'offer', from: 'C', data: { type: 'offer', sdp: 'first\na=fingerprint:sha-256 ONE\n', offerId: 'first' },
    } as never);
    await offer();
    const pc = pcsOf(B.m).get('C')!;
    const given = pc.localDescription!;
    await B.m.createOffer('C');
    const ours = pc.localDescription;
    sent.length = 0;
    await offer();
    expect(pc.signalingState).toBe('have-local-offer');
    expect(pc.localDescription).toBe(ours);
    expect(sent.filter((p) => p.from === 'B' && p.to === 'C').map((p) => p.data)).toEqual([{ ...given, answerTo: 'first' }]);
  });

  it('still answers a version that does not name its offers', async () => {
    const { B } = await triangle();
    sent.length = 0;
    await B.m.handleSignal({ type: 'offer', from: 'C', data: { type: 'offer', sdp: 'offer\na=fingerprint:sha-256 OLD\n' } } as never);
    const answer = sent.find((p) => p.msgType === 'answer' && p.from === 'B');
    expect(answer?.data).toEqual({ type: 'answer', sdp: expect.any(String) });
  });
});
