import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { meetingPath, meetingRoomId, parseMeetingPath } from '@/lib/meeting/meetingRoom';
import { hasOwnCall } from '@/lib/meeting/meetingCall';
import { MeetingRoom } from '../MeetingRoom';

const fake = vi.hoisted(() => ({ leave: vi.fn(), lines: [] as object[] }));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me', username: 'me' } }) }));
vi.mock('@/hooks/useMeetingCall', () => ({
  useMeetingCall: () => ({
    manager: {}, list: { muted: [], removed: [], allowUnmute: false }, busy: null, micOn: false, hostMuted: false,
    cameraOn: false, sharing: false, toggleMic: vi.fn(), toggleCamera: vi.fn(), toggleScreen: vi.fn(),
    leave: fake.leave, userIdOf: (id: string) => id, sendChatLine: vi.fn(),
    people: [
      { id: 'peer-0123456789abcdef', name: 'Ada', isSelf: true, muted: true, camera: null, screen: null },
      { id: 'peer-b', name: 'Fern', isSelf: false, muted: false, camera: null, screen: null },
    ],
  }),
}));
vi.mock('../MeetingChat', async () => {
  const { useState } = await import('react');
  return {
    MeetingChat: () => <p>the chat</p>,
    useMeetingMessages: () => fake.lines,
    useUnreadChat: (_: unknown, _id: string, visible: boolean) => { useState(0); return visible ? 0 : 2; },
  };
});

vi.mock('@/lib/p2p/swarmMesh.standalone', () => ({
  getSwarmMeshStandalone: () => ({
    getLibrary: () => [
      { peerId: 'peer-b', userId: 'fern', displayName: 'Fern' },
      { peerId: 'peer-c', userId: 'cleo', displayName: 'Cleo' },
    ],
    getConnectedPeerIds: () => ['peer-b', 'peer-c'],
    onPeersChange: () => () => {}, onLibraryChange: () => () => {},
  }),
}));
vi.mock('@/lib/chat/directMessages', async (real) => {
  const actual = await real<typeof import('@/lib/chat/directMessages')>();
  const messenger = {
    subscribe: () => () => {}, getSession: () => undefined,
    unreadCounts: async () => new Map([[actual.conversationIdFor('me', 'cleo'), 3]]),
  };
  return { ...actual, getDirectMessenger: () => messenger, onDirectMessengerChange: () => () => {} };
});
vi.mock('@/components/chat/DirectMessageThread', () => ({
  DirectMessageThread: ({ peer }: { peer: { displayName: string } }) => <p>thread with {peer.displayName}</p>,
}));

const address = { name: 'tea', hostPeerId: 'peer-0123456789abcdef' };
const onLeave = vi.fn();

function App() {
  const { pathname } = useLocation();
  return (
    <>
      <output>{pathname}</output>
      <MeetingRoom
        address={address} roomId={meetingRoomId(address)} title="Tea" isHost startWithMic={false}
        away={!parseMeetingPath(pathname)} onLeave={onLeave}
      />
    </>
  );
}
const open = () => render(<MemoryRouter initialEntries={[meetingPath(address)]}><App /></MemoryRouter>);
const where = () => screen.getAllByRole('status').map((e) => e.textContent).find((t) => t?.startsWith('/'));
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => { localStorage.clear(); fake.leave.mockClear(); onLeave.mockClear(); window.innerWidth = 1280; });

it('goes to Explore by the arrow, with the call and its panel, and back', () => {
  open();
  fireEvent.click(screen.getByRole('link', { name: 'Back to the app' }));
  expect(where()).toBe('/explore');
  expect(hasOwnCall(where()!)).toBe(false);
  expect(fake.leave).not.toHaveBeenCalled();
  expect(onLeave).not.toHaveBeenCalled();
  expect(screen.getByRole('region', { name: 'Meeting: Tea' })).toHaveTextContent('2 in the meeting');
  press('Return to Tea');
  expect(where()).toBe(meetingPath(address));
});

it('ends the call and goes to Explore by Leave', () => {
  open();
  press('Leave meeting');
  expect(fake.leave).toHaveBeenCalledTimes(1);
  expect(onLeave).toHaveBeenCalledTimes(1);
  expect(where()).toBe('/explore');
});

it("has the room's chat and people in the panel, and shrinks to a bar it remembers", async () => {
  const view = open();
  fireEvent.click(screen.getByRole('link', { name: 'Back to the app' }));
  expect(screen.queryByText('the chat')).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'Chat, 5 new' }));
  expect(screen.getByText('the chat')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Chat, 3 new' })).toBeInTheDocument();
  press('People');
  expect(screen.getByRole('button', { name: 'Mute Fern' })).toBeInTheDocument();
  press('Shrink the meeting panel');
  expect(screen.getByRole('region', { name: 'Meeting in progress' })).toBeInTheDocument();

  view.unmount();
  open();
  fireEvent.click(screen.getByRole('link', { name: 'Back to the app' }));
  expect(screen.queryByRole('region', { name: 'Meeting: Tea' })).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'Chat, 5 new' }));
  expect(screen.getByText('the chat')).toBeInTheDocument();
});

it('counts and opens direct messages in the chat, in the room and in the panel', async () => {
  open();
  // The room's chat is on show, so only the three direct ones count.
  expect(await screen.findByRole('button', { name: 'Chat, 3 new' })).toBeInTheDocument();
  expect(screen.getByText('the chat')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: /^Direct/ }));
  expect(screen.queryByText('the chat')).toBeNull();
  const rows = within(screen.getByRole('list', { name: 'Direct messages' })).getAllByRole('button');
  expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('Cleo'), expect.stringContaining('In this meeting')]);
  fireEvent.click(rows[0]);
  expect(screen.getByText('thread with Cleo')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('link', { name: 'Back to the app' }));
  press('Chat, 5 new');
  expect(screen.getByText('thread with Cleo')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: /^Everyone/ }));
  expect(screen.getByText('the chat')).toBeInTheDocument();
});

it('starts as the small bar on a phone', () => {
  window.innerWidth = 390;
  open();
  fireEvent.click(screen.getByRole('link', { name: 'Back to the app' }));
  expect(screen.getByRole('region', { name: 'Meeting in progress' })).toBeInTheDocument();
});
