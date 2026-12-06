import { beforeEach, describe, expect, it, vi } from 'vitest';

const fakeCtx = {
  state: 'running' as AudioContextState,
  currentTime: 0,
  destination: {},
  createGain: vi.fn(() => ({
    gain: { value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
    connect: vi.fn((n: unknown) => n),
    disconnect: vi.fn(),
  })),
  createOscillator: vi.fn(() => ({
    type: 'sine',
    frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
    connect: vi.fn((n: unknown) => n),
    start: vi.fn(),
    stop: vi.fn(),
  })),
  createBufferSource: vi.fn(() => ({
    buffer: null as unknown,
    onended: null as unknown,
    connect: vi.fn((n: unknown) => n),
    start: vi.fn(),
  })),
  decodeAudioData: vi.fn(async () => ({ duration: 1.1 }) as unknown as AudioBuffer),
  resume: vi.fn(() => Promise.resolve()),
};

const fetchMock = vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8) }));
vi.stubGlobal('fetch', fetchMock);

vi.mock('@/lib/webrtc/sharedAudioContext', () => ({
  getCallAudioContext: () => fakeCtx,
}));

import {
  armChatChirpAudio,
  CHIRP_MIN_GAP_MS,
  chirpAllowed,
  chatChirpSound,
  chirpForRemoteLine,
  isChatChirpEnabled,
  resetChatChirpThrottle,
  setChatChirpEnabled,
} from '../chatChirp';
import { mutePeer, unmutePeer } from '../mutedPeersStore';
import { persistBlocklist } from '@/lib/p2p/blocklistStore';

describe('Brain chat chirp', () => {
  beforeEach(() => {
    localStorage.clear();
    resetChatChirpThrottle();
    fakeCtx.state = 'running';
    fakeCtx.createOscillator.mockClear();
    fakeCtx.createBufferSource.mockClear();
    fetchMock.mockClear();
  });

  it('is on by default and remembers being turned off', () => {
    expect(isChatChirpEnabled()).toBe(true);
    setChatChirpEnabled(false);
    expect(isChatChirpEnabled()).toBe(false);
  });

  it('throttles bursts', () => {
    expect(chirpAllowed(null, 0)).toBe(true);
    expect(chirpAllowed(1000, 1000 + CHIRP_MIN_GAP_MS - 1)).toBe(false);
    expect(chirpAllowed(1000, 1000 + CHIRP_MIN_GAP_MS)).toBe(true);
    expect(chirpForRemoteLine({ id: 'a' }, 10_000)).toBe(true);
    expect(chirpForRemoteLine({ id: 'b' }, 10_500)).toBe(false);
    expect(chirpForRemoteLine({ id: 'c' }, 10_000 + CHIRP_MIN_GAP_MS)).toBe(true);
  });

  it('whistles while the recording loads, then plays the recorded chirp', async () => {
    chirpForRemoteLine({ id: 'a' }, 0);
    expect(fakeCtx.createOscillator).toHaveBeenCalledTimes(3);
    expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/sounds\/chat-chirp\.mp3$/));
    await chatChirpSound.load(fakeCtx as unknown as AudioContext);
    expect(chatChirpSound.isReady()).toBe(true);
    chirpForRemoteLine({ id: 'b' }, CHIRP_MIN_GAP_MS);
    expect(fakeCtx.createBufferSource).toHaveBeenCalledTimes(1);
    expect(fakeCtx.createOscillator).toHaveBeenCalledTimes(3);
  });

  it('keeps whistling when the recording cannot be fetched', async () => {
    fetchMock.mockImplementationOnce(async () => ({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }));
    expect(await chatChirpSound.load(fakeCtx as unknown as AudioContext)).toBeNull();
    chirpForRemoteLine({ id: 'a' }, 0);
    expect(fakeCtx.createBufferSource).not.toHaveBeenCalled();
    expect(fakeCtx.createOscillator).toHaveBeenCalledTimes(3);
  });

  it('stays silent for duplicates, muted people and when turned off', () => {
    expect(chirpForRemoteLine({ id: 'a' }, 0)).toBe(true);
    expect(chirpForRemoteLine({ id: 'a' }, 100_000)).toBe(false);
    mutePeer({ peerId: 'p1', username: 'pat' });
    expect(chirpForRemoteLine({ id: 'b', peerId: 'p1' }, 200_000)).toBe(false);
    unmutePeer('p1');
    setChatChirpEnabled(false);
    expect(chirpForRemoteLine({ id: 'c' }, 300_000)).toBe(false);
  });

  it('stays silent for people on the P2P blocklist', () => {
    persistBlocklist([{ peerId: 'p9', direction: 'all', addedAt: 1 }]);
    expect(chirpForRemoteLine({ id: 'x', peerId: 'p9' }, 0)).toBe(false);
    expect(chirpForRemoteLine({ id: 'y', peerId: 'p8' }, 0)).toBe(true);
  });

  it('does not force audio before the context may run', () => {
    fakeCtx.state = 'closed' as AudioContextState;
    expect(chirpForRemoteLine({ id: 'a' }, 0)).toBe(false);
    expect(fakeCtx.createOscillator).not.toHaveBeenCalled();
  });

  it('wakes suspended audio on the next tap so later chirps can play', async () => {
    fakeCtx.state = 'suspended' as AudioContextState;
    fakeCtx.resume.mockClear();
    fakeCtx.resume.mockImplementation(() => { fakeCtx.state = 'running'; return Promise.resolve(); });
    armChatChirpAudio();
    window.dispatchEvent(new Event('pointerdown'));
    expect(fakeCtx.resume).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(chirpForRemoteLine({ id: 'z' }, 0)).toBe(true);
    expect(fakeCtx.createOscillator).toHaveBeenCalledTimes(3);
  });
});
