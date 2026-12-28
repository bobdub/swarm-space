/** The live window: one chat, a head count for the host, the host's rule on screens, and the way back out of its Brain. */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BrainVariant } from '@/lib/brain/variants';
import type { StreamRoom } from '@/types/streaming';

const world = vi.hoisted(() => ({
  me: { id: 'streamer', username: 'streamer' },
  linked: 0,
  participants: [] as unknown[],
  presences: [] as unknown[],
  room: null as unknown,
}));
const manager = {
  onMessage: () => () => {}, getParticipants: () => world.participants, getCurrentRoom: () => ({ id: 'room-1' }),
  connectedPeerCount: () => world.linked, getLocalStream: () => null, hasLiveAudioTrack: () => false,
  isSelfMuted: () => true, getScreenStream: () => null, watchRemoteScreen: () => () => {}, stopLocalStream: () => {},
};
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: world.me }) }));
vi.mock('@/hooks/useStreaming', () => ({ useStreaming: () => ({ roomsById: { 'room-1': world.room }, activeRoom: world.room }) }));
vi.mock('@/lib/webrtc/manager', () => ({
  getWebRTCManager: () => manager, getExistingWebRTCManager: () => manager, LOCAL_INPUT_SWITCHED_EVENT: 'switched', SCREEN_CAPTURE_CONSTRAINTS: {},
}));
vi.mock('@/lib/streaming/webrtcSignalingBridge.standalone', () => ({
  getRoomPresences: () => world.presences, getRoomChatMessages: () => [], onRoomChatMessage: () => () => {}, sendRoomChatMessage: () => {},
}));
vi.mock('@/components/brain/BrainChatPanel', () => ({ BrainChatPanel: () => <p>the chat</p> }));
vi.mock('../LiveBrainScene', () => ({
  LiveBrainScene: ({ variant }: { variant: BrainVariant }) => (
    <div>
      the world
      <button onClick={variant.onLeave}>{variant.leaveLabel}</button>
      {variant.live?.toggleChat && <button onClick={variant.live.toggleChat}>Live chat</button>}
    </div>
  ),
}));

import { setFloatingLiveDock } from '@/lib/streaming/floatingLiveDockStore';
import { FloatingLiveDock } from '../FloatingLiveDock';

const now = new Date().toISOString();
const person = (userId: string, role: 'host' | 'speaker') => ({
  peerId: `peer-${userId}`, userId, handle: userId, role, audioMuted: false, videoMuted: false, joinedAt: now, lastHeartbeatAt: now, connection: 'direct' as const,
});

function open(over: Partial<StreamRoom> = {}) {
  const room: StreamRoom = {
    id: 'room-1', title: 'Game night', context: 'profile', visibility: 'public', state: 'live', hostPeerId: 'peer-streamer',
    createdAt: now, invites: [], participants: [person('streamer', 'host'), person('ann', 'speaker')], ...over,
  };
  world.room = room;
  act(() => setFloatingLiveDock({ roomId: room.id, room, title: room.title }));
  render(<FloatingLiveDock />);
}
const liveWindow = () => screen.getByLabelText('Live chat window');
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

function pictures(id: string): MediaStream {
  const track = { kind: 'video', enabled: true, muted: false, readyState: 'live' };
  return { id, getVideoTracks: () => [track], getAudioTracks: () => [], getTracks: () => [track], addEventListener: () => {}, removeEventListener: () => {} } as unknown as MediaStream;
}

beforeEach(() => {
  Object.assign(world, { me: { id: 'streamer', username: 'streamer' }, linked: 0, participants: [], presences: [] });
  Object.assign(navigator, { mediaDevices: { getDisplayMedia: () => {} } });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue();
});
afterEach(() => act(() => setFloatingLiveDock(null)));

it('tells the host who is present and who only watches', () => {
  world.linked = 3;
  world.presences = [
    { peerId: 'a', userId: 'ann' },
    { peerId: 'b', userId: 'bob', watching: true },
    // Linked, but has not said who they are yet: `c`.
  ];
  open();
  expect(screen.getByLabelText('1 guest present, 2 watching')).toBeInTheDocument();
});

it('can be resized from all four corners', () => {
  open();
  for (const corner of ['top left', 'top right', 'bottom left', 'bottom right']) {
    expect(screen.getByLabelText(`Resize window from the ${corner}`)).toBeInTheDocument();
  }
});

it('Leave Room goes back to the normal view from the small Brain', () => {
  open();
  click('Brain');
  expect(screen.queryByRole('button', { name: 'Live chat' })).toBeNull();
  click('Leave Room');
  expect(screen.getByRole('button', { name: 'Normal' })).toHaveAttribute('aria-pressed', 'true');
});

it('has one chat in the full-page Brain: this window, called on by its button', () => {
  open();
  click('Brain');
  click('Enter Brain as a player');
  expect(screen.getAllByText('the world')).toHaveLength(1);
  expect(liveWindow()).not.toBeVisible();
  click('Live chat');
  expect(liveWindow()).toBeVisible();
  expect(screen.getAllByText('the chat')).toHaveLength(1);
  click('Put the live window away');
  expect(liveWindow()).not.toBeVisible();
  click('Leave Room');
  expect(liveWindow()).toBeVisible();
  expect(screen.queryByText('the world')).toBeNull();
  expect(within(liveWindow()).getByRole('button', { name: 'Normal' })).toHaveAttribute('aria-pressed', 'true');
});

it('stops drawing a shared screen while the window is put away', () => {
  world.linked = 1;
  world.me = { id: 'ann', username: 'ann' };
  world.presences = [{ peerId: 's', userId: 'streamer' }];
  world.participants = [{ peerId: 's', username: 'streamer', stream: null, screenStream: pictures('screen'), isMuted: true, isVideoEnabled: false, joinedAt: now }];
  open();
  click('Brain');
  click('Enter Brain as a player');
  expect(screen.queryByTestId('av-main')).toBeNull();
  click('Live chat');
  expect(screen.getByTestId('av-main')).toBeInTheDocument();
});

it('offers a guest the screen share only when the host chose so', () => {
  world.me = { id: 'ann', username: 'ann' };
  open();
  expect(screen.queryByRole('button', { name: 'Share screen' })).toBeNull();
  act(() => setFloatingLiveDock(null));
  open({ guestScreens: true });
  expect(screen.getAllByRole('button', { name: 'Share screen' }).length).toBeGreaterThan(0);
});

it('does not show a screen the host has not allowed', () => {
  world.linked = 1;
  world.presences = [{ peerId: 'a', userId: 'ann' }];
  world.participants = [{ peerId: 'a', username: 'ann', stream: null, screenStream: pictures('screen'), isMuted: true, isVideoEnabled: false, joinedAt: now }];
  open();
  expect(screen.queryByTestId('av-main')).toBeNull();
  act(() => setFloatingLiveDock(null));
  open({ guestScreens: true });
  expect(screen.getAllByTestId('av-main').length).toBeGreaterThan(0);
});
