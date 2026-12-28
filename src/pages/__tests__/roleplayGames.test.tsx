/** Choosing a game: join one that is going on, or start your own. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';

type Hear = (roomId: string, from: string, data: unknown) => void;
const mesh = vi.hoisted(() => ({ hear: null as unknown, sent: [] as unknown[], started: [] as Array<{ roomId: string }> }));
vi.mock('@/lib/streaming/webrtcSignalingBridge.standalone', () => ({
  onRoomGame: (hear: unknown) => { mesh.hear = hear; return () => {}; },
  onRoomPresenceRemoved: () => () => {},
  sendRoomGame: (...sent: unknown[]) => { mesh.sent.push(sent); },
}));
vi.mock('@/lib/meeting/meetingCall', () => ({ startGameCall: (game: { roomId: string }) => { mesh.started.push(game); }, useMeetingCallState: () => null }));
vi.mock('@/hooks/useAuthReady', () => ({ useAuthReady: () => ({ user: { id: 'me', username: 'me' }, isReady: true }) }));
vi.mock('@/contexts/P2PContext', () => ({ useP2PContext: () => ({ getPeerId: () => 'peer-me' }) }));
vi.mock('@/hooks/useAdventureVault', () => ({ useAdventureVault: () => null }));
vi.mock('@/components/TopNavigationBar', () => ({ TopNavigationBar: () => null }));
vi.mock('@/lib/brain/webglSupport', () => ({ hasWebGLSupport: () => false }));

import { noSkills } from '@/lib/roleplay/character';
import { isRoleplayRoom, newRoleplayRoom, ROLEPLAY_ROOM_ID, roleplayPathOf } from '@/lib/roleplay/roleplayPath';
import { save } from '@/lib/roleplay/sessionSave';
import Roleplay from '../Roleplay';

const open = (path = '/roleplay') => render(<MemoryRouter initialEntries={[path]}><Roleplay /></MemoryRouter>);
const tell = (roomId: string, from: string, card: Record<string, unknown>) =>
  act(() => (mesh.hear as Hear)(roomId, from, { t: 'table', dm: null, phase: 'live', players: 2, ...card }));
const enter = () => { fireEvent.click(screen.getByRole('button', { name: 'Enter the game' })); return mesh.started.at(-1)!.roomId; };

beforeEach(() => {
  Object.assign(mesh, { hear: null, sent: [], started: [] });
  sessionStorage.clear();
  save('character', 'me', { name: 'Bo', style: 'knight', skills: { ...noSkills(), strength: 10 } });
});

it('goes to the first table while no game is heard of, with nothing to choose', () => {
  open();
  expect(mesh.sent).toEqual([[ROLEPLAY_ROOM_ID, { t: 'peek' }]]);
  expect(screen.queryByRole('group', { name: 'Game' })).toBeNull();
  expect(enter()).toBe(ROLEPLAY_ROOM_ID);
});

it('lists the games going on, to join any of them or start another', () => {
  open();
  const other = newRoleplayRoom();
  tell(ROLEPLAY_ROOM_ID, 'peer-a', { host: 'Vex', dm: 'Vex' });
  tell(other, 'peer-b', { host: 'Cy', players: 1, phase: null });
  expect(screen.getByRole('radio', { name: /Vex’s game.*2 players · playing now/ })).toBeChecked();
  expect(enter()).toBe(ROLEPLAY_ROOM_ID);
  // The seat is taken in that game, and free in the others.
  expect(screen.getByRole('radio', { name: /Dragon.Master.*Seat occupied by Vex/ })).toBeDisabled();
  fireEvent.click(screen.getByRole('radio', { name: /Cy’s game/ }));
  expect(screen.getByRole('radio', { name: /Dragon.Master.*Runs the game/ })).toBeEnabled();
  expect(enter()).toBe(other);
  fireEvent.click(screen.getByRole('radio', { name: /Start a new game/ }));
  const own = enter();
  expect(isRoleplayRoom(own)).toBe(true);
  expect([ROLEPLAY_ROOM_ID, other]).not.toContain(own);
});

it('keeps to the first table when a link names it, whichever game answers first', () => {
  for (const path of [roleplayPathOf(ROLEPLAY_ROOM_ID), '/roleplay#peer-a']) {
    const { unmount } = open(path);
    tell(newRoleplayRoom(), 'peer-b', { host: 'Cy' });
    expect(enter()).toBe(ROLEPLAY_ROOM_ID);
    unmount();
  }
});

it('opens the game a link names, before it has been heard from', () => {
  const invited = newRoleplayRoom();
  open(`${roleplayPathOf(invited)}#peer-a`);
  tell(ROLEPLAY_ROOM_ID, 'peer-b', { host: 'Vex' });
  expect(screen.getByRole('radio', { name: /The game you were invited to/ })).toBeChecked();
  expect(enter()).toBe(invited);
  tell(invited, 'peer-a', { host: 'Mira', dm: 'Mira' });
  expect(screen.getByRole('radio', { name: /Mira’s game/ })).toBeChecked();
});
