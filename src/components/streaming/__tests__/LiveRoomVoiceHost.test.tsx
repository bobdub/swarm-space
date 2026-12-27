/** Watching sends nothing: a camera left on in an earlier call is released before the room is joined. */
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const world = vi.hoisted(() => ({ steps: [] as string[], tracks: [] as unknown[] }));
const camera = { kind: 'video', stop: () => { world.steps.push('camera stopped'); } };
const local = {
  getVideoTracks: () => [...world.tracks],
  removeTrack: (track: unknown) => { world.tracks = world.tracks.filter((t) => t !== track); },
};
const user = { id: 'me', username: 'me' };

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user }) }));
vi.mock('@/lib/webrtc/manager', () => ({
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
    useBrainVoice: (_on: boolean, roomId: string) => {
      useEffect(() => { world.steps.push(`joined ${roomId}`); }, [roomId]);
    },
  };
});

import { registerLiveRoomBinding } from '@/lib/streaming/spectatedLiveRoomStore';
import { LiveRoomVoiceHost } from '../LiveRoomVoiceHost';

let release = () => {};
beforeEach(() => { world.steps = []; world.tracks = [camera]; });
afterEach(() => act(() => release()));

it('releases a camera left on before a watcher joins', () => {
  render(<LiveRoomVoiceHost />);
  act(() => { release = registerLiveRoomBinding('room-1', { audio: false }); });
  expect(world.steps).toEqual(['camera stopped', 'joined room-1']);
  expect(world.tracks).toEqual([]);
});

it('leaves the camera of someone on stage alone', () => {
  render(<LiveRoomVoiceHost />);
  act(() => { release = registerLiveRoomBinding('room-1', { audio: true }); });
  expect(world.steps).toEqual(['joined room-1']);
  expect(world.tracks).toEqual([camera]);
});
