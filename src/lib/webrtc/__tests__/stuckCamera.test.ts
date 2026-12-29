import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const sentSignals: Array<{ to: string; type: string }> = [];
const reconnectSignals: Array<{ to: string; kind: string }> = [];
vi.mock('@/lib/streaming/webrtcSignalingBridge.standalone', () => ({
  onRoomWebPeer: () => () => {},
  sendSignalViaMesh: (to: string, _room: string, type: string) => { sentSignals.push({ to, type }); },
  sendReconnectRequest: (to: string, _room: string, kind: string) => { reconnectSignals.push({ to, kind }); },
  announceJoinRoom: vi.fn(),
  announceLeaveRoom: vi.fn(),
  onSignal: () => () => {},
  getLocalMeshPeerId: () => 'local-peer',
  isBridgeActive: () => true,
  isRoomPeerPresent: () => false,
  registerMediaPeerConnection: vi.fn(),
  registerCallLivenessProbe: vi.fn(),
}));

import { WebRTCManager, inboundVideoFrames } from '../manager';

/** What the camera slot of a connection looks like to the manager. */
interface Camera { width?: number; muted: boolean; framesDecoded: number }

class FakePC {
  signalingState: RTCSignalingState = 'stable';
  connectionState: RTCPeerConnectionState = 'new';
  iceConnectionState: RTCIceConnectionState = 'new';
  remoteDescription: RTCSessionDescriptionInit | null = null;
  localDescription: RTCSessionDescriptionInit | null = null;
  currentLocalDescription: RTCSessionDescriptionInit | null = null;
  currentRemoteDescription: RTCSessionDescriptionInit | null = null;
  onicecandidate: unknown = null;
  ontrack: unknown = null;
  onconnectionstatechange: unknown = null;
  oniceconnectionstatechange: unknown = null;
  onnegotiationneeded: (() => void) | null = null;
  onsignalingstatechange: unknown = null;
  /** Raise negotiationneeded while the offer is being made, as a new connection's slots do. */
  needsWhileOffering = false;
  camera: Camera | null = null;
  rollbacks = 0;
  addTrack = vi.fn();
  addTransceiver = vi.fn();
  getSenders = vi.fn(() => [] as RTCRtpSender[]);
  getReceivers = vi.fn(() => [] as RTCRtpReceiver[]);
  close = vi.fn();
  addIceCandidate = vi.fn(async () => {});
  getTransceivers() {
    const cam = this.camera;
    if (!cam) return [] as RTCRtpTransceiver[];
    return [{
      mid: '1', direction: 'sendrecv', currentDirection: 'sendrecv',
      sender: { track: null, replaceTrack: async () => {} },
      receiver: { track: { kind: 'video', readyState: 'live', muted: cam.muted, getSettings: () => ({ width: cam.width }) } },
    }] as unknown as RTCRtpTransceiver[];
  }
  async getStats() {
    const cam = this.camera;
    const entries = cam ? [{ type: 'inbound-rtp', kind: 'video', mid: '1', framesDecoded: cam.framesDecoded }] : [];
    return { forEach: (cb: (e: Record<string, unknown>) => void) => entries.forEach(cb) };
  }
  async createOffer() {
    if (this.needsWhileOffering) this.onnegotiationneeded?.();
    return { type: 'offer' as RTCSdpType, sdp: 'fake-offer' };
  }
  async createAnswer() { return { type: 'answer' as RTCSdpType, sdp: 'fake-answer' }; }
  async setLocalDescription(d: RTCSessionDescriptionInit) {
    if (d.type === 'rollback') { this.rollbacks += 1; this.signalingState = 'stable'; return; }
    this.localDescription = d;
    if (d.type === 'answer') { this.currentLocalDescription = d; this.currentRemoteDescription = this.remoteDescription; }
    this.signalingState = d.type === 'offer' ? 'have-local-offer' : 'stable';
  }
  async setRemoteDescription(d: RTCSessionDescriptionInit) {
    this.remoteDescription = d;
    if (d.type === 'answer') { this.currentRemoteDescription = d; this.currentLocalDescription = this.localDescription; }
    this.signalingState = d.type === 'offer' ? 'have-remote-offer' : 'stable';
  }
}

const created: FakePC[] = [];
let needsWhileOffering = false;

beforeEach(() => {
  sentSignals.length = 0;
  reconnectSignals.length = 0;
  created.length = 0;
  needsWhileOffering = false;
  // @ts-expect-error – install fake constructor
  globalThis.RTCPeerConnection = class extends FakePC {
    constructor() { super(); this.needsWhileOffering = needsWhileOffering; created.push(this); }
  } as unknown as typeof RTCPeerConnection;
  // @ts-expect-error – plain init objects are enough here
  globalThis.RTCSessionDescription = function (init: RTCSessionDescriptionInit) { return init; };
  // @ts-expect-error – plain init objects are enough here
  globalThis.RTCIceCandidate = function (init: RTCIceCandidateInit) { return init; };
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function makeManager(): WebRTCManager {
  const m = new WebRTCManager('local-peer', 'Local');
  // @ts-expect-error – private
  m.currentRoomId = 'room-test';
  return m;
}

const offer = (m: WebRTCManager, sdp: string) =>
  m.handleSignal({ type: 'offer', from: 'peer-A', to: 'local-peer', data: { type: 'offer', sdp } });

/** An established call with peer-A; `local-peer` sorts lower, so we are the polite side. */
async function callWithPeerA(m: WebRTCManager): Promise<FakePC> {
  await offer(m, 'first');
  const pc = created[0];
  pc.connectionState = 'connected';
  return pc;
}

/** Our own renegotiation crosses theirs: we withdraw ours and take theirs. */
async function withdrawAnOffer(m: WebRTCManager, pc: FakePC): Promise<void> {
  // @ts-expect-error – private
  await m.createOfferForPeer('peer-A');
  expect(pc.signalingState).toBe('have-local-offer');
  await offer(m, 'second');
  expect(pc.rollbacks).toBe(1);
  expect(pc.signalingState).toBe('stable');
}

const check = (m: WebRTCManager, pc: FakePC) =>
  // @ts-expect-error – private
  m.watchStuckCamera('peer-A', pc) as Promise<void>;

describe('a camera that is decoded but never shown', () => {
  it('sends one offer for a new connection, not a second for its own upfront slots', async () => {
    needsWhileOffering = true;
    const m = makeManager();
    // @ts-expect-error – private
    await m.createOfferForPeer('peer-A');
    await m.handleSignal({ type: 'answer', from: 'peer-A', to: 'local-peer', data: { type: 'answer', sdp: 'answer' } });
    expect(sentSignals.filter(s => s.type === 'offer')).toHaveLength(1);
    expect(created[0].signalingState).toBe('stable');
  });

  it('still offers for a change raised while no offer is being made', async () => {
    const m = makeManager();
    // @ts-expect-error – private
    await m.createOfferForPeer('peer-A');
    await m.handleSignal({ type: 'answer', from: 'peer-A', to: 'local-peer', data: { type: 'answer', sdp: 'answer' } });
    created[0].onnegotiationneeded?.();
    await vi.waitFor(() => expect(sentSignals.filter(s => s.type === 'offer')).toHaveLength(2));
  });

  it('rebuilds the pair when a connection that withdrew an offer decodes a camera nobody sees', async () => {
    const m = makeManager();
    const pc = await callWithPeerA(m);
    await withdrawAnOffer(m, pc);
    pc.camera = { muted: false, framesDecoded: 40 };
    await check(m, pc);
    expect(pc.close).toHaveBeenCalled();
    expect(reconnectSignals).toEqual([{ to: 'peer-A', kind: 'reconnect-request' }]);
  });

  it('leaves a connection that never withdrew an offer alone', async () => {
    const m = makeManager();
    const pc = await callWithPeerA(m);
    pc.camera = { muted: false, framesDecoded: 40 };
    await check(m, pc);
    expect(pc.close).not.toHaveBeenCalled();
    expect(reconnectSignals).toHaveLength(0);
  });

  it('leaves a camera that is off, only just starting, or showing', async () => {
    const m = makeManager();
    const pc = await callWithPeerA(m);
    await withdrawAnOffer(m, pc);
    pc.camera = { muted: true, framesDecoded: 0 };
    await check(m, pc);
    pc.camera = { muted: false, framesDecoded: 3 };
    await check(m, pc);
    pc.camera = { muted: false, framesDecoded: 40, width: 640 };
    await check(m, pc);
    // Once a picture got through, a stall in the numbers is not this fault.
    pc.camera = { muted: false, framesDecoded: 40 };
    await check(m, pc);
    expect(pc.close).not.toHaveBeenCalled();
    expect(reconnectSignals).toHaveLength(0);
  });

  it('counts decoded frames on the camera slot only', () => {
    const report = { forEach: (cb: (e: Record<string, unknown>) => void) => [
      { type: 'inbound-rtp', kind: 'audio', mid: '0', framesDecoded: 9 },
      { type: 'inbound-rtp', kind: 'video', mid: '1', framesDecoded: 20 },
      { type: 'inbound-rtp', kind: 'video', mid: '2', framesDecoded: 500 },
      { type: 'outbound-rtp', kind: 'video', mid: '1', framesDecoded: 7 },
    ].forEach(cb) };
    expect(inboundVideoFrames(report, '1')).toBe(20);
    expect(inboundVideoFrames(report, null)).toBe(520);
  });
});
