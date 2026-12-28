/** Watching sends nothing: a camera left on in an earlier call is released before the room is joined. */
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const world = vi.hoisted(() => ({ steps: [] as string[], tracks: [] as unknown[], watching: undefined as unknown, activeRoom: null as unknown }));
const camera = { kind: 'video', stop: () => { world.steps.push('camera stopped'); } };
const local = {
  getVideoTracks: () => [...world.tracks],
  removeTrack: (track: unknown) => { world.tracks = world.tracks.filter((t) => t !== track); },
};
const user = { id: 'me', username: 'me' };

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user }) }));
vi.mock('@/hooks/useStreaming', () => ({ useStreaming: () => ({ activeRoom: world.activeRoom }) }));
vi.mock('@/lib/webrtc/manager', () => ({
  getExistingWebRTCManager: () => ({
    getCurrentRoom: () => ({ id: 'room-1' }),
    leaveRoom: async () => { world.steps.push('left'); },
    stopLocalStream: () => { world.steps.push('devices off'); },
  }),
  getWebRTCManager: () => ({
    getLocalStream: () => local,
    toggleVideo: () => {},
    toggleAudio: () => {},
    isSelfMuted: () => false,
    hasLiveAudioTrack: () => false,
  }),
}));
vi.mock('@/hooks/useBrainVoice', async () => {
  const { useEffect } = await import('react');
  return {
    BRAIN_ROOM_ID: 'brain',
    useBrainVoice: (_on: boolean, roomId: string, options: { watching?: boolean }) => {
      world.watching = options.watching;
      useEffect(() => { world.steps.push(`joined ${roomId}`); }, [roomId]);
    },
  };
});

import { MemoryRouter } from 'react-router-dom';
import { clearBrainSync, getBrainSyncRoom, syncBrainRoom } from '@/lib/brain/brainSyncStore';
import { registerLiveRoomBinding } from '@/lib/streaming/spectatedLiveRoomStore';
import { LiveRoomVoiceHost } from '../LiveRoomVoiceHost';

let release = () => {};
beforeEach(() => { world.steps = []; world.tracks = [camera]; world.activeRoom = null; world.watching = undefined; });
afterEach(() => act(() => { release(); clearBrainSync(); }));

const host = () => <MemoryRouter initialEntries={['/explore']}><LiveRoomVoiceHost /></MemoryRouter>;

it('releases a camera left on before a watcher joins', () => {
  render(host());
  act(() => { release = registerLiveRoomBinding('room-1', { audio: false }); });
  expect(world.steps).toEqual(['camera stopped', 'joined room-1']);
  expect(world.tracks).toEqual([]);
  expect(world.watching).toBe(true);
});

it('leaves the camera of someone on stage alone', () => {
  render(host());
  act(() => { release = registerLiveRoomBinding('room-1', { audio: true }); });
  expect(world.steps).toEqual(['joined room-1']);
  expect(world.tracks).toEqual([camera]);
  expect(world.watching).toBeUndefined();
});

it('keeps someone on stage in the call with the window closed, until the room ends', () => {
  const room = { id: 'room-1', state: 'live' };
  world.activeRoom = room;
  const view = render(host());
  act(() => syncBrainRoom('room-1'));
  expect(world.steps).toEqual(['joined room-1']);
  expect(getBrainSyncRoom()).toBe('room-1');
  world.activeRoom = { ...room, state: 'ended' };
  view.rerender(host());
  expect(world.steps).toEqual(['joined room-1', 'left', 'devices off']);
  expect(getBrainSyncRoom()).toBeNull();
});
