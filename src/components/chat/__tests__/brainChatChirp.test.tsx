import { act, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import type { RoomChatMessage } from '@/lib/streaming/webrtcSignalingBridge.standalone';

const room = vi.hoisted(() => ({ handlers: new Set<(m: unknown) => void>(), signedIn: true }));

vi.mock('@/hooks/useAuth', () => {
  const user = { id: 'me', username: 'me' };
  return { useAuth: () => ({ user: room.signedIn ? user : null }) };
});
vi.mock('@/lib/streaming/webrtcSignalingBridge.standalone', async (original) => ({
  ...(await original<object>()),
  onRoomChatMessage: (handler: (m: unknown) => void) => {
    room.handlers.add(handler);
    return () => room.handlers.delete(handler);
  },
}));
vi.mock('@/lib/p2p/swarmMesh.standalone', () => ({ getSwarmMeshStandalone: () => { throw new Error('no mesh'); } }));

vi.mock('../RoomChatView', () => ({ RoomChatView: () => null }));

const play = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/lib/audio/recordedSound', () => ({
  publicSoundUrl: (file: string) => file,
  createRecordedSound: () => ({ url: '', load: async () => null, isReady: () => true, play, reset: () => {} }),
}));
vi.mock('@/lib/webrtc/sharedAudioContext', async (original) => ({
  ...(await original<object>()),
  getCallAudioContext: () => ({ state: 'running' }),
}));

import { chirpForRemoteLine, resetChatChirpThrottle } from '@/lib/brain/chatChirp';
import { BRAIN_ROOM_ID } from '@/lib/chat/networkChatRoom';
import { isNetworkChatOpen } from '@/lib/chat/networkChatStore';
import { NetworkChatHost } from '../NetworkChatHost';

const arrive = (over: Partial<RoomChatMessage> = {}) => act(() => {
  const line = { id: 'wire-1', roomId: BRAIN_ROOM_ID, senderPeerId: 'peer-pat', senderUserId: 'pat', text: 'line-1\u0001hello', ts: 1, ...over };
  for (const handler of room.handlers) handler(line);
});
const open = (path: string) => render(<MemoryRouter initialEntries={[path]}><NetworkChatHost /></MemoryRouter>);

beforeEach(() => {
  localStorage.clear();
  resetChatChirpThrottle();
  play.mockClear();
  room.signedIn = true;
});

it.each(['/', '/explore', '/brain'])('chirps for a Brain Chat line on %s with the chat closed', (path) => {
  open(path);
  expect(isNetworkChatOpen()).toBe(false);
  arrive();
  expect(play).toHaveBeenCalledTimes(1);
});

it('sounds once when an open chat view hears the same line', () => {
  open('/');
  arrive();
  expect(chirpForRemoteLine({ id: 'line-1' }, Date.now() + 60_000)).toBe(false);
  expect(play).toHaveBeenCalledTimes(1);
});

it('stays silent for own lines, Infinity replies and other rooms', () => {
  open('/');
  arrive({ senderUserId: 'me' });
  arrive({ infinityReplyTo: 'line-0' });
  arrive({ roomId: 'brain-project-1' });
  expect(play).not.toHaveBeenCalled();
});

it('stays silent when nobody is signed in', () => {
  room.signedIn = false;
  open('/');
  arrive();
  expect(play).not.toHaveBeenCalled();
});
