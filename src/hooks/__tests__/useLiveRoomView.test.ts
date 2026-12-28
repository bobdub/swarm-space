import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { StreamRoom } from '@/types/streaming';

vi.mock('../useAuth', () => ({ useAuth: () => ({ user: { id: 'ann' } }) }));

import { getFloatingLiveDock, setFloatingLiveDock } from '@/lib/streaming/floatingLiveDockStore';
import { projectVariant } from '@/lib/brain/variants';
import { useLiveRoomView } from '../useLiveRoomView';

const room = { id: 'room-1', title: 'Game night', hostPeerId: 'peer-streamer', participants: [] } as unknown as StreamRoom;
afterEach(() => act(() => setFloatingLiveDock(null)));

it("gives a project's universe the live room's rule on screens and its one chat", () => {
  const { result } = renderHook(() => useLiveRoomView(room));
  const variant = projectVariant({ project: { id: 'p', name: 'P' }, onLeave: () => {}, activeRoomId: room.id, live: result.current });
  expect(variant.live).toMatchObject({ mayShareScreen: false, chatOpen: false });
  act(() => variant.live!.toggleChat!());
  expect(getFloatingLiveDock()?.roomId).toBe('room-1');
  expect(result.current?.chatOpen).toBe(true);
  act(() => result.current!.toggleChat!());
  expect(getFloatingLiveDock()).toBeNull();
});

it('is nothing without a live room', () => {
  expect(renderHook(() => useLiveRoomView(null)).result.current).toBeUndefined();
});
