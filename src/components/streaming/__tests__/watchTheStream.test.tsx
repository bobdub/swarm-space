/** A live post connects nothing until somebody presses Watch, and offers the stage only to linked viewers the streamer welcomes. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Post } from '@/types';
import type { StreamRoom } from '@/types/streaming';

const world = vi.hoisted(() => ({
  linked: 0,
  roomId: null as string | null,
  participants: [] as unknown[],
  presences: [] as unknown[],
  streaming: { roomsById: {} as Record<string, unknown>, activeRoom: null as unknown },
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user }) }));
vi.mock('@/hooks/useStreaming', () => ({
  useStreaming: () => ({ ...world.streaming, connect: vi.fn(), joinRoom: vi.fn(), refreshRoom: async () => {} }),
}));
const manager = {
  onMessage: () => () => {},
  getParticipants: () => world.participants,
  getCurrentRoom: () => (world.roomId ? { id: world.roomId } : null),
  connectedPeerCount: () => world.linked,
  getLocalStream: () => null,
  hasLiveAudioTrack: () => false,
  isSelfMuted: () => false,
  getScreenStream: () => null,
  watchRemoteScreen: () => () => {},
};
vi.mock('@/lib/webrtc/manager', () => ({
  getWebRTCManager: () => manager,
  getExistingWebRTCManager: () => manager,
  LOCAL_INPUT_SWITCHED_EVENT: 'switched',
  SCREEN_CAPTURE_CONSTRAINTS: {},
}));
vi.mock('@/lib/streaming/webrtcSignalingBridge.standalone', () => ({
  getRoomPresences: () => world.presences,
  getRoomChatMessages: () => [],
  onRoomChatMessage: () => () => {},
}));
vi.mock('../PreJoinModal', () => ({ PreJoinModal: ({ open }: { open: boolean }) => (open ? <div>pre-join</div> : null) }));
vi.mock('../LiveBrainScene', () => ({ LiveBrainScene: () => <div>brain</div> }));

import { getBrainSyncRoom, clearBrainSync, syncBrainRoom } from '@/lib/brain/brainSyncStore';
import { endMeetingCall, startMeetingCall } from '@/lib/meeting/meetingCall';
import { setFloatingLiveDock } from '@/lib/streaming/floatingLiveDockStore';
import { getLiveRoomBinding, stopWatchingLiveRoom } from '@/lib/streaming/spectatedLiveRoomStore';
import { StreamPostCardContent } from '../StreamPostCardContent';

const user = { id: 'viewer', username: 'viewer' };
const now = new Date().toISOString();

function streamRoom(over: Partial<StreamRoom> = {}): StreamRoom {
  return {
    id: 'room-1', title: 'Boss fight', description: 'Third try at the dragon.', context: 'profile',
    visibility: 'public', state: 'live', hostPeerId: 'peer-streamer', createdAt: now, invites: [],
    participants: [{
      peerId: 'peer-streamer', userId: 'streamer', handle: 'Sam', role: 'host', audioMuted: false,
      videoMuted: false, joinedAt: now, lastHeartbeatAt: now, connection: 'direct',
    }],
    ...over,
  };
}

function show(room: StreamRoom) {
  world.streaming.roomsById = { [room.id]: room };
  const post = {
    id: `post-${room.id}`, author: 'streamer', type: 'stream', content: room.title, createdAt: now,
    stream: {
      roomId: room.id, title: room.title, context: 'profile', visibility: 'public',
      broadcastState: 'broadcast', promotedAt: now,
    },
  } as unknown as Post;
  return render(<StreamPostCardContent post={post} />);
}

/** A stream whose first track is live, as the browser would hand it over. */
function pictures(id: string): MediaStream {
  const track = { kind: 'video', enabled: true, muted: false, readyState: 'live' };
  return {
    id, getVideoTracks: () => [track], getAudioTracks: () => [], getTracks: () => [track],
    addEventListener: () => {}, removeEventListener: () => {},
  } as unknown as MediaStream;
}

function streamerLinked(over: Record<string, unknown> = {}) {
  world.linked = 1;
  world.roomId = 'room-1';
  world.presences = [{ roomId: 'room-1', peerId: 'peer-abc123', userId: 'streamer', username: 'Sam' }];
  world.participants = [{
    peerId: 'peer-abc123', username: 'Sam', stream: pictures('camera'), screenStream: null,
    isMuted: false, isVideoEnabled: true, joinedAt: now, ...over,
  }];
}

const watch = () => fireEvent.click(screen.getByRole('button', { name: 'Watch the stream' }));

beforeEach(() => {
  Object.assign(world, { linked: 0, roomId: null, participants: [], presences: [] });
  world.streaming.activeRoom = null;
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue();
});
afterEach(() => act(() => { setFloatingLiveDock(null); stopWatchingLiveRoom(); clearBrainSync(); endMeetingCall(); }));

describe('a live post in the feed', () => {
  it('shows its name and description and connects nothing by itself', () => {
    syncBrainRoom('brain-lobby');
    show(streamRoom({ viewerCount: 4 }));
    expect(screen.getByText('Boss fight')).toBeInTheDocument();
    expect(screen.getByText('Third try at the dragon.')).toBeInTheDocument();
    expect(screen.getByLabelText('4 viewers connected')).toBeInTheDocument();
    expect(getLiveRoomBinding().roomId).toBeNull();
    expect(getBrainSyncRoom()).toBe('brain-lobby');
  });

  it('connects on Watch without a microphone, and lets go on Stop watching', () => {
    show(streamRoom());
    watch();
    expect(getLiveRoomBinding()).toEqual({ roomId: 'room-1', audio: false });
    fireEvent.click(screen.getByRole('button', { name: 'Stop watching' }));
    expect(getLiveRoomBinding().roomId).toBeNull();
    expect(screen.getByRole('button', { name: 'Watch the stream' })).toBeInTheDocument();
  });

  it('lets go when the post leaves the page, and asks again when it is back', () => {
    const first = show(streamRoom());
    watch();
    first.unmount();
    expect(getLiveRoomBinding().roomId).toBeNull();
    show(streamRoom());
    expect(getLiveRoomBinding().roomId).toBeNull();
  });

  it('keeps playing in the post when the floating window is docked back', () => {
    const room = streamRoom();
    act(() => setFloatingLiveDock({ roomId: room.id, room, title: room.title }));
    show(room);
    act(() => setFloatingLiveDock(null));
    expect(getLiveRoomBinding()).toEqual({ roomId: 'room-1', audio: false });
  });

  it('watches one stream at a time', () => {
    const first = streamRoom();
    const second = streamRoom({ id: 'room-2', title: 'Second' });
    show(first);
    show(second);
    world.streaming.roomsById = { 'room-1': first, 'room-2': second };
    fireEvent.click(screen.getAllByRole('button', { name: 'Watch the stream' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Watch the stream' }));
    expect(getLiveRoomBinding().roomId).toBe('room-2');
  });

  it('does not take anybody out of a meeting', () => {
    show(streamRoom());
    act(() => startMeetingCall({ name: 'tea', hostPeerId: 'peer-0123456789abcdef' }, false));
    watch();
    expect(getLiveRoomBinding().roomId).toBeNull();
  });
});

describe('Join the Fun', () => {
  it('waits for the connection', () => {
    show(streamRoom());
    watch();
    expect(screen.queryByRole('button', { name: 'Join the Fun' })).toBeNull();
  });

  it('is there for a linked viewer when guests are welcome', () => {
    streamerLinked();
    show(streamRoom({ allowGuests: true }));
    watch();
    fireEvent.click(screen.getByRole('button', { name: 'Join the Fun' }));
    expect(screen.getByText('pre-join')).toBeInTheDocument();
  });

  it('is not there when the streamer takes no guests', () => {
    streamerLinked();
    show(streamRoom({ allowGuests: false }));
    watch();
    expect(screen.getByLabelText('1 viewer connected')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Join the Fun' })).toBeNull();
  });
});

describe('the stage', () => {
  it('gives a shared screen the main place and puts the camera in its corner', () => {
    streamerLinked({ screenStream: pictures('screen') });
    show(streamRoom());
    watch();
    const videoIn = (id: string) => (screen.getByTestId(id).querySelector('video')?.srcObject as MediaStream | undefined)?.id;
    expect(videoIn('av-main')).toBe('screen');
    expect(videoIn('av-sharer-camera')).toBe('camera');
  });

  it('plays in one place: the floating window while that is open', () => {
    streamerLinked({ screenStream: pictures('screen') });
    show(streamRoom());
    watch();
    fireEvent.click(screen.getByRole('button', { name: 'Open live chat in floating window' }));
    expect(screen.queryByTestId('av-main')).toBeNull();
    expect(screen.getByText('Playing in the floating window')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dock floating live window back into post' }));
    expect(screen.getByTestId('av-main')).toBeInTheDocument();
  });

  it('counts watchers without drawing them', () => {
    streamerLinked();
    world.linked = 3;
    world.participants = [...world.participants, ...['x', 'y'].map((id) => ({
      peerId: `peer-watch-${id}`, username: `watcher ${id}`, stream: null, isMuted: true, isVideoEnabled: false, joinedAt: now,
    }))];
    show(streamRoom());
    watch();
    expect(screen.getByLabelText('3 viewers connected')).toBeInTheDocument();
    expect(screen.getByText('Sam · host')).toBeInTheDocument();
    expect(screen.queryByText('watcher x')).toBeNull();
  });
});
