/**
 * Hiding a peer's camera asks them to stop sending it to this device, and
 * showing it again brings it back, even if the message was lost.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { SignalEnvelope } from '@/lib/streaming/webrtcSignalingBridge.standalone';

let signalHandler: ((e: SignalEnvelope) => void) | null = null;
const cameraSignals: Array<{ to: string; hidden: boolean }> = [];

vi.mock('@/lib/streaming/webrtcSignalingBridge.standalone', () => ({
  onRoomWebPeer: () => () => {},
  sendSignalViaMesh: vi.fn(),
  sendReconnectRequest: vi.fn(),
  sendScreenShareState: vi.fn(),
  sendScreenView: vi.fn(),
  sendCameraView: (to: string, _room: string, hidden: boolean) => { cameraSignals.push({ to, hidden }); },
  sendMediaState: vi.fn(),
  announceJoinRoom: vi.fn(),
  announceLeaveRoom: vi.fn(),
  onSignal: (h: (e: SignalEnvelope) => void) => { signalHandler = h; return () => { signalHandler = null; }; },
  getLocalMeshPeerId: () => 'local-peer',
  isBridgeActive: () => true,
  isRoomPeerPresent: () => true,
  registerMediaPeerConnection: vi.fn(),
  registerCallLivenessProbe: vi.fn(),
}));

import { WebRTCManager } from '../manager';
import { isQuietOnRequest, setPeerHidden } from '../hiddenCameras';
import { liveCamera } from '@/components/av/avPeople';

class FakePC {
  config: RTCConfiguration;
  signalingState: RTCSignalingState = 'stable';
  connectionState: RTCPeerConnectionState = 'new';
  remoteDescription: RTCSessionDescription | null = null;
  localDescription: RTCSessionDescription | null = null;
  onicecandidate: unknown = null;
  ontrack: ((event: RTCTrackEvent) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  oniceconnectionstatechange: unknown = null;
  onnegotiationneeded: unknown = null;
  offerOptions: Array<RTCOfferOptions | undefined> = [];
  addTransceiver = vi.fn(() => ({ sender: { replaceTrack: async () => {} } }));
  getSenders = vi.fn(() => [] as RTCRtpSender[]);
  getReceivers = vi.fn(() => [] as RTCRtpReceiver[]);
  getTransceivers = vi.fn(() => [] as RTCRtpTransceiver[]);
  addTrack = vi.fn(() => ({ replaceTrack: async () => {} }));
  removeTrack = vi.fn();
  close = vi.fn(() => { this.connectionState = 'closed'; });
  addIceCandidate = vi.fn(async () => {});
  constructor(config: RTCConfiguration) { this.config = config; }
  async createOffer(opts?: RTCOfferOptions) { this.offerOptions.push(opts); return { type: 'offer' as RTCSdpType, sdp: 'o' }; }
  async createAnswer() { return { type: 'answer' as RTCSdpType, sdp: 'a' }; }
  async setLocalDescription(d: RTCSessionDescriptionInit) { this.localDescription = d as RTCSessionDescription; }
  async setRemoteDescription(d: RTCSessionDescriptionInit) { this.remoteDescription = d as RTCSessionDescription; }
  setState(state: RTCPeerConnectionState) { this.connectionState = state; this.onconnectionstatechange?.(); }
}

const created: FakePC[] = [];

class FakeStream {
  constructor(private tracks: MediaStreamTrack[] = []) {}
  getTracks() { return [...this.tracks]; }
  getAudioTracks() { return this.tracks.filter(t => t.kind === 'audio'); }
  getVideoTracks() { return this.tracks.filter(t => t.kind === 'video'); }
}

beforeEach(() => {
  cameraSignals.length = 0;
  created.length = 0;
  vi.stubGlobal('MediaStream', FakeStream);
  // @ts-expect-error – install fake constructor
  globalThis.RTCPeerConnection = class extends FakePC {
    constructor(c: RTCConfiguration) { super(c); created.push(this); }
  };
  // @ts-expect-error – test shim
  globalThis.RTCSessionDescription = function (init: RTCSessionDescriptionInit) { return init; };
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function connectedManager(peer = 'peer-B') {
  const m = new WebRTCManager('local-peer', 'Local');
  await m.joinRoom('brain');
  signalHandler?.({ msgType: 'join-room', from: peer, roomId: 'brain', ts: 1 });
  await vi.advanceTimersByTimeAsync(0);
  const pc = created[created.length - 1];
  pc.setState('connected');
  return { m, pc };
}

/** Their camera arrives, silent until the first picture. */
function receiveCamera(pc: FakePC) {
  const track = { id: 'cam', kind: 'video', readyState: 'live', enabled: true, muted: true } as unknown as MediaStreamTrack & { muted: boolean };
  pc.ontrack?.({ track, streams: [] } as unknown as RTCTrackEvent);
  const set = (muted: boolean) => {
    Object.assign(track, { muted });
    (muted ? track.onmute : track.onunmute)?.call(track, new Event('x'));
  };
  return { flows: () => set(false), stops: () => set(true) };
}

describe('a hidden camera is not sent', () => {
  it('sender pauses its camera for that viewer and resumes it, leaving the track alone', async () => {
    const { m, pc } = await connectedManager('peer-V');
    const encodings = [{ active: true }];
    const sender = {
      track: { kind: 'video' },
      replaceTrack: vi.fn(),
      getParameters: () => ({ encodings: encodings.map((e) => ({ ...e })) }),
      setParameters: vi.fn(async (p: { encodings: typeof encodings }) => { Object.assign(encodings[0], p.encodings[0]); }),
    };
    pc.getTransceivers.mockReturnValue([{ mid: '1', direction: 'sendrecv', sender, receiver: { track: { kind: 'video' } } }] as unknown as RTCRtpTransceiver[]);
    const say = async (data: unknown, from = 'peer-V') => {
      signalHandler?.({ msgType: 'camera-view', from, roomId: 'brain', data, ts: 2 });
      await vi.advanceTimersByTimeAsync(0);
      return encodings[0].active;
    };
    expect(await say({ hidden: true }, 'peer-X')).toBe(true);
    expect(await say({ hidden: 'yes' })).toBe(true);
    expect(await say({ hidden: true })).toBe(false);
    expect(await say({ hidden: true })).toBe(false);
    expect(sender.setParameters).toHaveBeenCalledTimes(1);
    expect(await say({ hidden: false })).toBe(true);
    expect(sender.replaceTrack).not.toHaveBeenCalled();
    await m.leaveRoom();
  });

  it('viewer keeps the way back while the picture is silent, asks again on a new connection, and repeats a lost Show', async () => {
    const { m, pc } = await connectedManager('peer-S');
    const seen = () => {
      const p = m.getParticipants().find((x) => x.peerId === 'peer-S')!;
      return p.isVideoEnabled && !!liveCamera(p.stream, isQuietOnRequest('peer-S'));
    };
    const hide = (hidden: boolean) => { setPeerHidden('peer-S', hidden); m.tellCameraHidden('peer-S'); };
    const camera = receiveCamera(pc);
    camera.flows();
    expect(cameraSignals).toEqual([]);

    hide(true);
    expect(cameraSignals).toEqual([{ to: 'peer-S', hidden: true }]);
    camera.stops();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(seen()).toBe(true);
    // A picture arriving anyway means they no longer know: say it again.
    camera.flows();
    expect(cameraSignals).toHaveLength(2);
    camera.stops();

    hide(false);
    expect(cameraSignals.at(-1)).toEqual({ to: 'peer-S', hidden: false });
    await vi.advanceTimersByTimeAsync(2500);
    expect(cameraSignals).toHaveLength(4);
    camera.flows();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(cameraSignals).toHaveLength(4);
    expect(seen()).toBe(true);
    // Not our doing any more: a silent track is a camera that is off.
    camera.stops();
    expect(seen()).toBe(false);
    await m.leaveRoom();
  });
});
