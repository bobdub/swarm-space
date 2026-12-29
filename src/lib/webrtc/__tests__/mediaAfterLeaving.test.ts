import { expect, it, vi } from 'vitest';

vi.mock('@/lib/streaming/webrtcSignalingBridge.standalone', () => ({
  onRoomWebPeer: () => () => {},
  sendSignalViaMesh: vi.fn(),
  sendReconnectRequest: vi.fn(),
  sendScreenShareState: vi.fn(),
  sendScreenView: vi.fn(),
  sendMediaState: vi.fn(),
  announceJoinRoom: vi.fn(),
  announceLeaveRoom: vi.fn(),
  onSignal: () => () => {},
  getLocalMeshPeerId: () => 'local-peer',
  isBridgeActive: () => true,
  registerMediaPeerConnection: vi.fn(),
  registerCallLivenessProbe: vi.fn(),
}));

import { MediaReleasedError, WebRTCManager } from '../manager';

function fakeStream() {
  const track = { kind: 'video', enabled: true, readyState: 'live', stop: vi.fn(), getSettings: () => ({}) };
  const of = (kind: string) => (kind === 'video' ? [track] : []);
  return { track, stream: { getTracks: () => [track], getVideoTracks: () => of('video'), getAudioTracks: () => of('audio') } };
}

it('turns a camera off again that came on after the call had ended, and keeps the next one', async () => {
  const answers: ((stream: unknown) => void)[] = [];
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: () => new Promise((resolve) => { answers.push(resolve); }) },
  });
  const manager = new WebRTCManager('local-peer', 'Local');
  const late = fakeStream();
  const next = fakeStream();

  const first = manager.startLocalStream(false, true);
  manager.stopLocalStream();
  const second = manager.startLocalStream(false, true);
  answers[1](next.stream);
  expect(await second).toBe(next.stream);
  answers[0](late.stream);
  await expect(first).rejects.toBeInstanceOf(MediaReleasedError);

  expect(late.track.stop).toHaveBeenCalled();
  expect(next.track.stop).not.toHaveBeenCalled();
  expect(manager.getLocalStream()).toBe(next.stream);
});

it('does not call the camera on once a call has stopped it', async () => {
  const { WebRTCManager } = await import('../manager');
  const m = new WebRTCManager('local-peer', 'Local');
  const track = { kind: 'video', readyState: 'live', enabled: true, stop() { this.readyState = 'ended'; } };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track], getAudioTracks: () => [] };
  Object.assign(m as unknown as Record<string, unknown>, { localStream: stream, cameraEnabled: true });
  expect(m.isCameraOn()).toBe(true);
  m.stopLocalStream();
  expect(m.isCameraOn()).toBe(false);
});
