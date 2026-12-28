/** A game's stream lasts until the streamer stops it, the game ends, or they leave the table. */
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { UserMeta } from '@/lib/auth';
import type { Phase } from '@/lib/roleplay/roleplayTable';

const streaming = vi.hoisted(() => ({
  activeRoom: null as unknown, roomsById: {} as Record<string, unknown>,
  connect: vi.fn(async () => {}), startRoom: vi.fn(), promoteRoomToPost: vi.fn(),
  setRoomBroadcastState: vi.fn(async () => ({})), leaveRoom: vi.fn(async () => {}),
}));
vi.mock('@/hooks/useStreaming', () => ({ useStreaming: () => ({ ...streaming }) }));
import { useGameStream } from '../useGameStream';

const user = { id: 'me', username: 'me' } as UserMeta;
const room = { id: 'room-g', title: 'Game', game: 'roleplay', state: 'live', hostPeerId: 'peer-me', createdAt: '2026-12-28T00:00:00Z', participants: [] };
const table = new Set(['me']);
const sit = () => renderHook(({ phase }: { phase: Phase }) => useGameStream(user, 'roleplay-shared', phase, table), { initialProps: { phase: 'live' as Phase } });

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(streaming, { activeRoom: null, roomsById: {} });
  streaming.startRoom.mockResolvedValue(room);
  streaming.promoteRoomToPost.mockResolvedValue({ room, postId: 'p' });
});

it('starts as a public post that takes nobody on stage', async () => {
  const { result } = sit();
  await act(async () => { expect(await result.current.start('Game', '')).toBe(true); });
  expect(streaming.startRoom).toHaveBeenCalledWith(expect.objectContaining({ game: 'roleplay', gameRoom: 'roleplay-shared', visibility: 'public', allowGuests: false }));
  expect(streaming.promoteRoomToPost).toHaveBeenCalledWith('room-g');
  expect(streaming.leaveRoom).not.toHaveBeenCalled();
});

it('leaves nothing running when the post cannot be made', async () => {
  streaming.promoteRoomToPost.mockRejectedValue(new Error('no'));
  const { result } = sit();
  await act(async () => { expect(await result.current.start('Game', '')).toBe(false); });
  expect(streaming.leaveRoom).toHaveBeenCalledWith('room-g');
});

it('ends with the game', async () => {
  streaming.activeRoom = room;
  const { result, rerender } = sit();
  expect(result.current.mine).toBe(room);
  expect(streaming.leaveRoom).not.toHaveBeenCalled();
  rerender({ phase: 'ended' });
  await waitFor(() => expect(streaming.leaveRoom).toHaveBeenCalledWith('room-g'));
  expect(streaming.setRoomBroadcastState).toHaveBeenCalledWith('room-g', 'ended');
});

it('ends when the streamer leaves the table, even while it is still starting', async () => {
  streaming.activeRoom = room;
  sit().unmount();
  await waitFor(() => expect(streaming.leaveRoom).toHaveBeenCalledTimes(1));

  streaming.activeRoom = null;
  let posted = (_: unknown) => {};
  streaming.promoteRoomToPost.mockReturnValue(new Promise((done) => { posted = done; }));
  const { result, unmount } = sit();
  const starting = result.current.start('Game', '');
  await waitFor(() => expect(streaming.promoteRoomToPost).toHaveBeenCalled());
  unmount();
  posted({ room, postId: 'p' });
  expect(await starting).toBe(false);
  expect(streaming.leaveRoom).toHaveBeenCalledTimes(2);
});
