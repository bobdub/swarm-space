import { beforeEach, describe, expect, it, vi } from 'vitest';

const fakeCtx = {
  state: 'running' as AudioContextState,
  currentTime: 0,
  destination: {},
  createGain: vi.fn(() => ({ gain: { value: 0 }, connect: vi.fn((n: unknown) => n), disconnect: vi.fn() })),
  createBufferSource: vi.fn(() => ({
    buffer: null as unknown,
    onended: null as unknown,
    connect: vi.fn((n: unknown) => n),
    start: vi.fn(),
  })),
  decodeAudioData: vi.fn(async () => ({ duration: 1.7 }) as unknown as AudioBuffer),
  resume: vi.fn(() => Promise.resolve()),
};

let currentUser: { id: string } | null = { id: 'me' };

vi.mock('@/lib/webrtc/sharedAudioContext', () => ({ getCallAudioContext: () => fakeCtx }));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => currentUser }));

const fetchMock = vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8) }));
vi.stubGlobal('fetch', fetchMock);

import {
  isNotificationRoarEnabled,
  notificationHoardSound,
  notificationRoarSound,
  resetNotificationRoar,
  ROAR_MIN_GAP_MS,
  roarForNotification,
  setNotificationRoarEnabled,
  shouldRoarFor,
} from '../notificationRoar';

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('notification roar', () => {
  beforeEach(() => {
    localStorage.clear();
    resetNotificationRoar();
    currentUser = { id: 'me' };
    fakeCtx.state = 'running';
    fakeCtx.createBufferSource.mockClear();
    fetchMock.mockClear();
  });

  it('roars only for notices from someone else to the signed-in person', () => {
    expect(shouldRoarFor({ type: 'comment', userId: 'me', triggeredBy: 'pat' }, 'me')).toBe(true);
    expect(shouldRoarFor({ type: 'wallet_deposit', userId: 'me', triggeredBy: 'pat' }, 'me')).toBe(true);
    // Written on this device for another person (a reaction I gave).
    expect(shouldRoarFor({ type: 'reaction', userId: 'pat', triggeredBy: 'me' }, 'me')).toBe(false);
    expect(shouldRoarFor({ type: 'reaction', userId: 'me', triggeredBy: 'me' }, 'me')).toBe(false);
    expect(shouldRoarFor({ type: 'comment', userId: 'me', triggeredBy: 'pat' }, null)).toBe(false);
  });

  it('stays quiet for the app\'s own notices', () => {
    for (const type of ['moderation', 'system', 'app_update', 'recovery_ready'] as const) {
      expect(shouldRoarFor({ type, userId: 'me', triggeredBy: 'system' }, 'me')).toBe(false);
    }
  });

  it('decodes the roar once and plays it through the shared context', async () => {
    expect(roarForNotification({ type: 'mention', userId: 'me', triggeredBy: 'pat' }, 0)).toBe(true);
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/sounds\/notification-roar\.mp3$/));
    expect(notificationRoarSound.isReady()).toBe(true);
    expect(fakeCtx.createBufferSource).toHaveBeenCalledTimes(1);
    expect(roarForNotification({ type: 'follow', userId: 'me', triggeredBy: 'sam' }, ROAR_MIN_GAP_MS)).toBe(true);
    expect(fakeCtx.createBufferSource).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('drops a roar switched off or signed out while it was loading', async () => {
    expect(roarForNotification({ type: 'comment', userId: 'me', triggeredBy: 'pat' }, 0)).toBe(true);
    setNotificationRoarEnabled(false);
    await flush();
    expect(fakeCtx.createBufferSource).not.toHaveBeenCalled();

    resetNotificationRoar();
    setNotificationRoarEnabled(true);
    expect(roarForNotification({ type: 'comment', userId: 'me', triggeredBy: 'pat' }, 0)).toBe(true);
    currentUser = null;
    await flush();
    expect(fakeCtx.createBufferSource).not.toHaveBeenCalled();
  });

  it('rechecks after waking suspended audio', async () => {
    fakeCtx.state = 'suspended' as AudioContextState;
    fakeCtx.resume.mockImplementationOnce(() => { fakeCtx.state = 'running'; return Promise.resolve(); });
    expect(roarForNotification({ type: 'comment', userId: 'me', triggeredBy: 'pat' }, 0)).toBe(true);
    setNotificationRoarEnabled(false);
    await flush();
    expect(fakeCtx.createBufferSource).not.toHaveBeenCalled();
  });

  it('plays the hoard rumble when tips or credits arrive', async () => {
    expect(roarForNotification({ type: 'wallet_deposit', userId: 'me', triggeredBy: 'pat' }, 0)).toBe(true);
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/sounds\/notification-hoard\.mp3$/));
    expect(notificationHoardSound.isReady()).toBe(true);
    expect(notificationRoarSound.isReady()).toBe(false);
    expect(fakeCtx.createBufferSource).toHaveBeenCalledTimes(1);
    expect(roarForNotification({ type: 'credits_received', userId: 'me', triggeredBy: 'sam' }, ROAR_MIN_GAP_MS)).toBe(true);
    expect(fakeCtx.createBufferSource).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('roars once for a burst of notices', () => {
    expect(roarForNotification({ type: 'reaction', userId: 'me', triggeredBy: 'a' }, 1000)).toBe(true);
    expect(roarForNotification({ type: 'reaction', userId: 'me', triggeredBy: 'b' }, 1000 + ROAR_MIN_GAP_MS - 1)).toBe(false);
  });

  it('is on by default and can be turned off', () => {
    expect(isNotificationRoarEnabled()).toBe(true);
    setNotificationRoarEnabled(false);
    expect(isNotificationRoarEnabled()).toBe(false);
    expect(roarForNotification({ type: 'comment', userId: 'me', triggeredBy: 'pat' }, 0)).toBe(false);
  });

  it('does not force audio before the browser allows it', () => {
    fakeCtx.state = 'closed' as AudioContextState;
    expect(roarForNotification({ type: 'comment', userId: 'me', triggeredBy: 'pat' }, 0)).toBe(false);
    expect(fakeCtx.createBufferSource).not.toHaveBeenCalled();
  });
});
