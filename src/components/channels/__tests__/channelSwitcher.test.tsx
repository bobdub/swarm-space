import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  BRAIN_CHANNEL, closeChannel, comesFromAnother, enterChannel, forgetAllChannels, getChannels, projectChannel, setSwitchWarning,
} from '@/lib/channels/channelStore';
import { endMeetingCall, getMeetingCall, setMeetingCallAside, startGameCall, startMeetingCall } from '@/lib/meeting/meetingCall';
import { meetingPath } from '@/lib/meeting/meetingRoom';
import type { Character } from '@/lib/roleplay/character';
import { ChannelHost } from '../ChannelHost';
import { ChannelMenu } from '../ChannelMenu';

const device = vi.hoisted(() => {
  const camera = { stop: vi.fn() };
  let tracks: unknown[] = [];
  const stream = { getVideoTracks: () => tracks, removeTrack: (t: unknown) => { tracks = tracks.filter((x) => x !== t); } };
  return {
    camera,
    start: () => { tracks = [camera]; },
    cameras: () => tracks.length,
    manager: { toggleAudio: vi.fn(), toggleVideo: vi.fn(), stopScreenShare: vi.fn(), getLocalStream: () => stream },
  };
});
vi.mock('@/lib/webrtc/manager', () => ({ getExistingWebRTCManager: () => device.manager }));
const who = vi.hoisted(() => ({ id: 'me' }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: who.id, username: who.id } }) }));
vi.mock('@/contexts/P2PContext', () => ({ useP2PContext: () => ({ getPeerId: () => 'peer-me' }) }));

const tea = { name: 'tea', hostPeerId: 'peer-0123456789abcdef' };
const fern = { name: 'Fern', style: 'mage' } as unknown as Character;
let where = '';
let go: (path: string) => void;
function Pages() { where = useLocation().pathname; go = useNavigate(); return null; }
const app = (inPanel: string | null = null) => (
  <MemoryRouter initialEntries={['/explore']}><Pages /><ChannelHost />{inPanel && <ChannelMenu current={inPanel} />}</MemoryRouter>
);
const open = async () => {
  fireEvent.keyDown(screen.getByRole('button', { name: /^Switch channel/ }), { key: 'Enter' });
  return screen.findByRole('menu');
};

beforeEach(() => { vi.clearAllMocks(); device.start(); who.id = 'me'; });
afterEach(() => act(() => { endMeetingCall(); forgetAllChannels(); }));

it('mutes and stops camera and screen on the way into another channel, and only then', () => {
  enterChannel(BRAIN_CHANNEL);
  enterChannel(BRAIN_CHANNEL);
  expect(device.manager.toggleAudio).not.toHaveBeenCalled();
  expect(device.cameras()).toBe(1);

  expect(comesFromAnother('project:1')).toBe(true);
  enterChannel(projectChannel('1', 'Garden'));
  expect(device.manager.toggleAudio.mock.calls).toEqual([[false]]);
  expect(device.manager.toggleVideo).toHaveBeenCalledWith(false);
  expect(device.manager.stopScreenShare).toHaveBeenCalledOnce();
  expect(device.camera.stop).toHaveBeenCalledOnce();
  expect(device.cameras()).toBe(0);
  expect(getChannels().channels.map((c) => c.title)).toEqual(['Garden', 'Brain']);
});

it('hops back into a game and a meeting without the microphone, each on its own page', async () => {
  render(app());
  act(() => startMeetingCall(tea, true));
  act(() => startGameCall({ roomId: 'roleplay-shared', selfPeerId: 'peer-old', character: fern, startWithMic: true }));
  // Another call takes over, and ends in its turn.
  act(() => setMeetingCallAside('roleplay-shared'));

  fireEvent.click(within(await open()).getByRole('menuitem', { name: /Roleplay/ }));
  await waitFor(() => expect(getMeetingCall()).toMatchObject({ kind: 'game', selfPeerId: 'peer-me', character: fern, startWithMic: false }));
  expect(where).toBe('/roleplay');
  expect(getChannels().goingTo).toBeNull();

  act(() => setMeetingCallAside('roleplay-shared'));
  fireEvent.click(within(await open()).getByRole('menuitem', { name: /Tea/ }));
  await waitFor(() => expect(getMeetingCall()).toMatchObject({ kind: 'meeting', startWithMic: false }));
  expect(where).toBe(meetingPath(tea));
});

it('offers the others beside the channel they are in, and forgets one they left for good', async () => {
  enterChannel(projectChannel('1', 'Garden'));
  startMeetingCall(tea, false);
  render(app('meeting:peer-0123456789abcdef:tea'));
  const menu = await open();
  expect(within(menu).queryByRole('menuitem', { name: /Tea/ })).toBeNull();
  fireEvent.click(within(menu).getByRole('menuitem', { name: /Garden/ }));
  expect(where).toBe('/projects/1/hub');
  expect(getChannels().goingTo).toBeNull();

  act(() => endMeetingCall());
  expect(getChannels().channels.map((c) => c.title)).toEqual(['Garden']);
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  fireEvent.click(within(await open()).getByRole('menuitem', { name: 'Clear this list' }));
  expect(screen.queryByRole('button', { name: /^Switch channel/ })).toBeNull();
});

it('asks a Dragon Master first, whose game ends for everyone', async () => {
  enterChannel(BRAIN_CHANNEL);
  startGameCall({ roomId: 'roleplay-shared', selfPeerId: 'peer-me', character: fern, startWithMic: false });
  setSwitchWarning('They all leave with you.');
  vi.clearAllMocks();
  render(app('roleplay-shared'));
  fireEvent.click(within(await open()).getByRole('menuitem', { name: 'Brain' }));
  const dialog = await screen.findByRole('alertdialog');
  expect(dialog).toHaveTextContent('They all leave with you.');
  expect(where).toBe('/explore');
  expect(device.manager.toggleAudio).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Switch' }));
  expect(where).toBe('/brain');
});

it('starts nothing when they went elsewhere instead, and keeps no list for another account', () => {
  startMeetingCall(tea, false);
  startGameCall({ roomId: 'roleplay-shared', selfPeerId: 'peer-me', character: fern, startWithMic: false });
  const view = render(app());
  act(() => { go('/wallet'); });
  expect(getMeetingCall()?.kind).toBe('game');
  who.id = 'someone-else';
  view.rerender(app());
  expect(getChannels().channels).toEqual([]);
});

it('drops a game that closed behind its Dragon Master, and still mutes them on the way out', () => {
  act(() => startGameCall({ roomId: 'roleplay:table-1', selfPeerId: 'peer-me', character: fern, startWithMic: true }));
  vi.clearAllMocks();
  act(() => { closeChannel('roleplay:table-1'); setMeetingCallAside('roleplay:table-1'); });
  expect(getChannels().channels).toEqual([]);
  act(() => enterChannel(BRAIN_CHANNEL));
  expect(device.manager.toggleAudio).toHaveBeenCalledWith(false);
  expect(getChannels().channels.map((c) => c.id)).toEqual(['brain']);
});
