/** A streamed game: its viewers listen in on the game's call, are no players there, and see its board. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Post } from '@/types';
import type { StreamRoom } from '@/types/streaming';

type Hear = (roomId: string, from: string, data: unknown) => void;
const world = vi.hoisted(() => ({
  callRoom: null as string | null,
  presences: [] as unknown[],
  sent: [] as unknown[],
  hear: null as unknown,
  activeRoom: null as unknown,
  room: null as unknown,
}));
const user = { id: 'viewer', username: 'viewer' };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user }) }));
vi.mock('@/hooks/useStreaming', () => ({
  useStreaming: () => ({ roomsById: { 'room-g': world.room }, activeRoom: world.activeRoom, connect: vi.fn(), joinRoom: vi.fn(), refreshRoom: async () => {} }),
}));
const manager = {
  onMessage: () => () => {}, getParticipants: () => [], getLocalStream: () => null, hasLiveAudioTrack: () => false,
  getCurrentRoom: () => (world.callRoom ? { id: world.callRoom } : null), connectedPeerCount: () => 3,
  isSelfMuted: () => true, getScreenStream: () => null, watchRemoteScreen: () => () => {},
};
vi.mock('@/lib/webrtc/manager', () => ({
  getWebRTCManager: () => manager, getExistingWebRTCManager: () => manager,
  LOCAL_INPUT_SWITCHED_EVENT: 'switched', SCREEN_CAPTURE_CONSTRAINTS: {},
}));
vi.mock('@/lib/streaming/webrtcSignalingBridge.standalone', () => ({
  getRoomPresences: () => world.presences,
  getRoomChatMessages: () => [],
  onRoomChatMessage: () => () => {},
  onRoomGame: (hear: Hear) => { world.hear = hear; return () => {}; },
  onRoomPresenceRemoved: () => () => {},
  sendRoomGame: (...sent: unknown[]) => { world.sent.push(sent); },
}));
vi.mock('@/components/roleplay/HologramBoard', () => ({
  HologramBoard: ({ pieces, canMove }: { pieces: { name: string }[]; canMove: boolean }) => (
    <div data-testid="board">{pieces.map((p) => p.name).join()}{canMove && ' movable'}</div>
  ),
}));

import { newRoleplayRoom, ROLEPLAY_ROOM_ID } from '@/lib/roleplay/roleplayPath';
import { noSkills } from '@/lib/roleplay/character';
import { bindToStream, callRoomOf, streamOfTable } from '@/lib/streaming/gameStream';
import { getLiveRoomBinding, stopWatchingLiveRoom } from '@/lib/streaming/spectatedLiveRoomStore';
import { StreamPostCardContent } from '../StreamPostCardContent';

const now = new Date().toISOString();
const gameRoom = (over: Partial<StreamRoom> = {}): StreamRoom => ({
  id: 'room-g', title: 'Night of the dragon', context: 'profile', visibility: 'public', state: 'live', allowGuests: false,
  hostPeerId: 'peer-master', createdAt: now, invites: [], participants: [], game: 'roleplay', ...over,
});

function show() {
  const post = {
    id: 'post-g', author: 'master', type: 'stream', content: 'x', createdAt: now,
    stream: { roomId: 'room-g', title: 'Night of the dragon', context: 'profile', visibility: 'public', broadcastState: 'broadcast', promotedAt: now },
  } as unknown as Post;
  return render(<MemoryRouter><StreamPostCardContent post={post} /></MemoryRouter>);
}

beforeEach(() => { Object.assign(world, { callRoom: null, presences: [], sent: [], hear: null, activeRoom: null, room: gameRoom() }); });
afterEach(() => act(() => stopWatchingLiveRoom()));

it('Watch joins the call of the game, and shows its board, players and story', async () => {
  show();
  expect(getLiveRoomBinding().roomId).toBeNull();
  world.callRoom = ROLEPLAY_ROOM_ID;
  world.presences = [{ peerId: 'peer-me', watching: true }, { peerId: 'peer-dm', userId: 'master' }, { peerId: 'peer-p', userId: 'p' }];
  fireEvent.click(screen.getByRole('button', { name: 'Watch the stream' }));
  expect(getLiveRoomBinding()).toEqual({ roomId: ROLEPLAY_ROOM_ID, audio: false });
  await screen.findByText('Finding the game…');
  // The ask goes out once the stage has settled, which can be a beat after it is first drawn.
  await waitFor(() => expect(world.sent).toContainEqual([ROLEPLAY_ROOM_ID, { t: 'watch' }]));
  // Three links, but one onlooker.
  expect(screen.getByLabelText('1 viewer connected')).toBeInTheDocument();

  const hear = world.hear as Hear;
  const log = [{ id: 'peer-dm:1', from: 'peer-dm', name: 'Mira', at: Date.now(), kind: 'story', text: 'A door creaks.' }];
  act(() => {
    hear('another-room', 'peer-x', { t: 'me', player: { character: { name: 'Stranger', style: 'dragon-master' }, spawn: [0, 0, 1] } });
    hear(ROLEPLAY_ROOM_ID, 'peer-dm', { t: 'me', player: { character: { name: 'Mira', style: 'knight', skills: { ...noSkills(), magic: 10 } }, spawn: [0, 0, 1] }, game: null, log });
  });
  expect(screen.getByTestId('board').textContent).toBe('Mira');
  expect(screen.getByText('A door creaks.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Play too' })).toHaveAttribute('href', '/roleplay?table=first');
  expect(screen.queryByRole('button', { name: 'Brain' })).toBeNull();
  // A viewer's copy of the game stays silent, whatever it hears.
  expect(world.sent.every((sent) => (sent as [string, { t: string }])[1].t === 'watch')).toBe(true);
});

it('leaves the streamer in the game they are playing', () => {
  world.activeRoom = world.room = gameRoom({ hostPeerId: 'peer-viewer' });
  world.callRoom = ROLEPLAY_ROOM_ID;
  show();
  expect(getLiveRoomBinding().roomId).toBeNull();
  expect(bindToStream(gameRoom(), true)).toBeUndefined();
  expect(screen.getByRole('link', { name: 'Back to the game' })).toBeInTheDocument();
});

it('is announced at the table only while it runs and its streamer sits there', () => {
  const at = new Set(['master']);
  const first = ROLEPLAY_ROOM_ID;
  expect(streamOfTable([gameRoom()], at, first)?.id).toBe('room-g');
  expect(streamOfTable([gameRoom()], new Set(['p']), first)).toBeNull();
  expect(streamOfTable([gameRoom({ state: 'ended' })], at, first)).toBeNull();
  expect(streamOfTable([gameRoom({ game: undefined })], at, first)).toBeNull();
  // Each table has its own stream, and its viewers join that table's call.
  const other = newRoleplayRoom();
  expect(streamOfTable([gameRoom({ gameRoom: other })], at, first)).toBeNull();
  expect(streamOfTable([gameRoom({ gameRoom: other })], at, other)?.id).toBe('room-g');
  expect(callRoomOf(gameRoom({ gameRoom: other }))).toBe(other);
  expect(callRoomOf(gameRoom({ gameRoom: 'brain-universe-shared' }))).toBe(first);
});
