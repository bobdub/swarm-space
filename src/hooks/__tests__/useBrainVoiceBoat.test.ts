import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const sent: Array<Record<string, unknown>> = [];
let onMsg: ((m: { type: string }) => void) | null = null;

vi.mock('@/lib/webrtc/manager', () => ({
  getWebRTCManager: () => ({
    isSelfMuted: () => true,
    onMessage: (fn: (m: { type: string }) => void) => { onMsg = fn; return () => { onMsg = null; }; },
    getParticipants: () => [],
    joinRoom: async () => true,
    leaveRoom: async () => {},
    hasLiveAudioTrack: () => false,
    startLocalStream: async () => null,
    toggleAudio: () => {},
  }),
}));
vi.mock('../useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', username: 'sailor' } }) }));
vi.mock('@/lib/virtualHub/avatars', () => ({ loadHubPrefs: () => ({ avatarId: 'rabbit' }) }));
vi.mock('@/lib/streaming/webrtcSignalingBridge.standalone', () => ({
  onRoomWebPeer: () => () => {},
  sendRoomChatMessage: () => {},
  onRoomChatMessage: () => () => {},
  sendRoomPresence: (_room: string, p: Record<string, unknown>) => { sent.push(p); },
  onRoomPresence: () => () => {},
  getRoomPresences: () => [],
  helloRoom: () => {},
  onRoomPresenceRemoved: () => () => {},
  getLocalMeshPeerId: () => 'peer-self',
}));

import { useBrainVoice } from '../useBrainVoice';
import { _resetLifeForTest, bindLifeUser, damageLife, eatFromBag } from '@/lib/brain/life/lifeStore';
import { setRiding } from '@/lib/brain/riding';
import { recordHarvestForResource } from '@/lib/remix/harvestedInventory';

beforeEach(() => { sent.length = 0; });

describe('presence announcements keep the boat', () => {
  it('re-announces the latest boat state when someone joins', async () => {
    const { result } = renderHook(() => useBrainVoice(true, 'room-boat', { audio: false }));
    await waitFor(() => expect(result.current.joined).toBe(true));
    const boat = { v: { id: 'dock-1' }, d: { o: 'peer-self', id: 'dock-1', x: 0, z: 1.2 } };
    act(() => { result.current.broadcastSelfPosition([1, 2, 3], [4, 5, 6], boat); });
    sent.length = 0;
    act(() => { onMsg?.({ type: 'peer-joined' }); });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ position: [1, 2, 3], local: [4, 5, 6], boat });
    // Without a boat, the announcement says so too.
    act(() => { result.current.broadcastSelfPosition([1, 2, 3], [4, 5, 6], undefined); });
    sent.length = 0;
    act(() => { onMsg?.({ type: 'peer-joined' }); });
    expect(sent[0].boat).toBeUndefined();
  });
});

describe('ghosts are announced', () => {
  it('tells the room at once on death and on rebirth, and nothing in between', async () => {
    _resetLifeForTest();
    bindLifeUser('u1');
    const { result } = renderHook(() => useBrainVoice(true, 'room-ghost', { audio: false }));
    await waitFor(() => expect(result.current.joined).toBe(true));
    sent.length = 0;
    act(() => { damageLife(100, 'shark'); });
    expect(sent).toHaveLength(0);
    act(() => { damageLife(5000, 'volcano'); });
    expect(sent.map((p) => p.ghost)).toEqual([true]);
    act(() => { result.current.broadcastSelfPosition([1, 2, 3]); });
    expect(sent[1].ghost).toBe(true);
    recordHarvestForResource('food', 1);
    act(() => { eatFromBag('food'); });
    expect(sent[2].ghost).toBeUndefined();
    expect(sent).toHaveLength(3);
  });
});

describe('a unicycle is announced', () => {
  it('tells the room at once when its rider gets on and off', async () => {
    const { result } = renderHook(() => useBrainVoice(true, 'room-ride', { audio: false }));
    await waitFor(() => expect(result.current.joined).toBe(true));
    sent.length = 0;
    act(() => { setRiding(true); });
    act(() => { result.current.broadcastSelfPosition([1, 2, 3]); });
    act(() => { setRiding(false); });
    expect(sent.map((p) => p.riding)).toEqual([true, true, undefined]);
  });
});
