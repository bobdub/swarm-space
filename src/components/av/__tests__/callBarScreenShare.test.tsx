import { fireEvent, render, screen } from '@testing-library/react';
import { Users } from 'lucide-react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BrainSyncDock } from '@/components/brain/BrainSyncDock';
import { BRAIN_CHANNEL } from '@/lib/channels/channelStore';
import type { useMeetingCall } from '@/hooks/useMeetingCall';
import { shareScreen } from '@/lib/webrtc/shareScreen';
import { CallBar } from '../CallBar';
import { setCallBarSlot } from '../callBarSlot';
import { CallDock } from '../CallDock';

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('../AvWindow', () => ({ AvWindow: () => null }));

const getDisplayMedia = vi.fn();
const setMedia = (value: unknown) => Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value });
beforeEach(() => { getDisplayMedia.mockReset(); setMedia({ getDisplayMedia }); });
afterEach(() => setMedia(undefined));

const toggle = vi.fn();
const bars = {
  meeting: (sharing: boolean) => <CallDock kind="meeting" icon={Users} title="tea" roomId="r" path="/meetings" onLeave={() => {}} call={fakeCall(sharing)} />,
  game: (sharing: boolean) => <CallDock kind="game" icon={Users} title="Roleplay" roomId="r" path="/roleplay" onLeave={() => {}} call={fakeCall(sharing)} />,
  Brain: (sharing: boolean) => (
    <BrainSyncDock people={[]} channel={BRAIN_CHANNEL} peerCount={1} isMuted toggleMute={() => {}} isSharingScreen={sharing} choosingScreen={false} toggleScreenShare={toggle} />
  ),
};
const fakeCall = (sharing: boolean) => ({ people: [], busy: null, sharing, toggleScreen: toggle }) as unknown as ReturnType<typeof useMeetingCall>;

it.each(Object.keys(bars) as (keyof typeof bars)[])('starts and stops a screen share from the %s bar', (name) => {
  toggle.mockClear();
  const view = render(<MemoryRouter>{bars[name](false)}</MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Share your screen' }));
  view.rerender(<MemoryRouter>{bars[name](true)}</MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Stop sharing your screen' }));
  expect(toggle).toHaveBeenCalledTimes(2);
  // A phone's browser cannot share, so its bar does not offer to.
  setMedia({});
  view.rerender(<MemoryRouter>{bars[name](false)}</MemoryRouter>);
  expect(screen.queryByRole('button', { name: 'Share your screen' })).toBeNull();
});

it('sits in the header where there is one, and floats where there is none', () => {
  const view = render(
    <MemoryRouter>
      <header ref={setCallBarSlot} data-testid="header" />
      <CallBar label="Channels">here</CallBar>
    </MemoryRouter>,
  );
  const bar = () => screen.getByRole('region', { name: 'Channels' });
  expect(screen.getByTestId('header')).toContainElement(bar());
  expect(bar()).not.toHaveClass('fixed');
  view.rerender(<MemoryRouter><CallBar label="Channels">here</CallBar></MemoryRouter>);
  expect(bar()).toHaveClass('fixed');
});

function fakeManager() {
  const state = { room: 'a' as string | null };
  const publishScreenStream = vi.fn(async () => {});
  const manager = { getCurrentRoom: () => (state.room ? { id: state.room } : null), publishScreenStream };
  return { state, publishScreenStream, manager: manager as unknown as Parameters<typeof shareScreen>[0] };
}

it('lets go of the screen when the call ended while the picker was open', async () => {
  const stop = vi.fn();
  const stream = { getTracks: () => [{ stop }] };
  let pick = (_: unknown) => {};
  getDisplayMedia.mockImplementation(() => new Promise((resolve) => { pick = resolve; }));

  const { state, publishScreenStream, manager } = fakeManager();
  let shared = shareScreen(manager);
  pick(stream);
  expect(await shared).toBe(stream);
  expect(publishScreenStream).toHaveBeenCalledWith(stream);

  shared = shareScreen(manager);
  state.room = null;
  pick(stream);
  expect(await shared).toBeNull();
  expect(stop).toHaveBeenCalled();
  expect(publishScreenStream).toHaveBeenCalledTimes(1);
});
