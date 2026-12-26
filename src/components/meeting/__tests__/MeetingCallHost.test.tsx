import { act, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { endMeetingCall, getMeetingCall, hasOwnCall, startGameCall, startMeetingCall } from '@/lib/meeting/meetingCall';
import { meetingPath } from '@/lib/meeting/meetingRoom';
import type { Character } from '@/lib/roleplay/character';
import { registerLiveRoomBinding } from '@/lib/streaming/spectatedLiveRoomStore';
import { MeetingCallHost } from '../MeetingCallHost';

const calls = vi.hoisted(() => ({ joined: 0, left: 0 }));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me', username: 'me' } }) }));
vi.mock('@/contexts/P2PContext', () => ({ useP2PContext: () => ({ getPeerId: () => 'peer-me' }) }));
vi.mock('../MeetingRoom', () => ({
  MeetingRoom: ({ away, onLeave }: { away: boolean; onLeave: () => void }) => {
    useEffect(() => { calls.joined += 1; return () => { calls.left += 1; }; }, []);
    return <button onClick={onLeave}>{away ? 'bar' : 'room'}</button>;
  },
}));

vi.mock('@/components/roleplay/RoleplayGame', () => ({
  RoleplayGame: ({ away, onLeave }: { away: boolean; onLeave: () => void }) => {
    useEffect(() => { calls.joined += 1; return () => { calls.left += 1; }; }, []);
    return <button onClick={onLeave}>{away ? 'game bar' : 'board'}</button>;
  },
}));

const address = { name: 'tea', hostPeerId: 'peer-0123456789abcdef' };
let go: (path: string) => void;
function Pages() { go = useNavigate(); return null; }

beforeEach(() => { calls.joined = 0; calls.left = 0; });
afterEach(() => act(() => endMeetingCall()));

async function inMeeting() {
  render(<MemoryRouter initialEntries={[meetingPath(address)]}><Pages /><MeetingCallHost /></MemoryRouter>);
  act(() => startMeetingCall(address, false));
  await screen.findByText('room');
}

it('keeps one call going from page to page, and back', async () => {
  await inMeeting();
  act(() => go('/new-tab'));
  expect(screen.getByText('bar')).toBeInTheDocument();
  act(() => go(meetingPath({ ...address, name: 'other' })));
  expect(screen.getByText('bar')).toBeInTheDocument();
  act(() => go(meetingPath(address)));
  expect(screen.getByText('room')).toBeInTheDocument();
  expect(calls).toEqual({ joined: 1, left: 0 });
  act(() => screen.getByText('room').click());
  expect(calls.left).toBe(1);
  expect(getMeetingCall()).toBeNull();
});

it('ends for a page with a call of its own, and stays ended', async () => {
  await inMeeting();
  act(() => go('/brain'));
  expect(calls.left).toBe(1);
  await waitFor(() => expect(getMeetingCall()).toBeNull());
  act(() => go('/'));
  expect(screen.queryByText('bar')).toBeNull();
  for (const page of ['/brain/join', '/brain-dev', '/projects/1/hub']) expect(hasOwnCall(page), page).toBe(true);
  for (const page of ['/brainstorm', '/projects/1', '/roleplay', '/meetings/tea/x']) expect(hasOwnCall(page), page).toBe(false);
});

it('keeps a game going from page to page, and is in one call at a time', async () => {
  await inMeeting();
  act(() => go('/roleplay'));
  expect(screen.getByText('bar')).toBeInTheDocument();
  const character = { name: 'Fern', style: 'mage', stats: {} } as unknown as Character;
  act(() => startGameCall({ selfPeerId: 'peer-me', character, startWithMic: false }));
  await screen.findByText('board');
  expect(calls).toEqual({ joined: 2, left: 1 });
  act(() => go('/new-tab'));
  expect(screen.getByText('game bar')).toBeInTheDocument();
  act(() => go('/roleplay'));
  expect(calls).toEqual({ joined: 2, left: 1 });
  act(() => screen.getByText('board').click());
  expect(getMeetingCall()).toBeNull();
});

it('goes on past a live post in the feed, and ends when the member takes part in one', async () => {
  await inMeeting();
  let seen = () => {};
  act(() => { seen = registerLiveRoomBinding('live-1', { audio: false }); });
  expect(calls.left).toBe(0);
  act(() => seen());
  let part = () => {};
  act(() => { part = registerLiveRoomBinding('live-1', { audio: true }); });
  expect(calls.left).toBe(1);
  act(() => part());
  expect(getMeetingCall()).toBeNull();
});
