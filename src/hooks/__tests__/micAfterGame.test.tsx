import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { UserMeta } from '@/lib/auth';
import { BRAIN_ROOM_ID } from '@/lib/chat/networkChatRoom';
import { ROLEPLAY_ROOM_ID } from '@/lib/roleplay/roleplayPath';
import { destroyWebRTCManager, getWebRTCManager } from '@/lib/webrtc/manager';

const user = vi.hoisted(() => ({ id: 'me', username: 'me' }));
vi.mock('../useAuth', () => ({ useAuth: () => ({ user }) }));

import { useBrainVoice } from '../useBrainVoice';
import { useMeetingCall } from '../useMeetingCall';

/** A microphone that hands out a new track each time it is opened. */
function fakeMic(): MediaStream {
  const tracks = [Object.assign(new EventTarget(), {
    kind: 'audio', id: crypto.randomUUID(), enabled: true, muted: false, readyState: 'live',
    stop() { this.readyState = 'ended'; },
    getSettings: () => ({}),
  })];
  return {
    getTracks: () => tracks, getAudioTracks: () => tracks, getVideoTracks: () => [],
  } as unknown as MediaStream;
}

function Brain({ mic = true }: { mic?: boolean }) {
  const { joined, isMuted, toggleMute } = useBrainVoice(true, BRAIN_ROOM_ID, { audio: mic });
  return <button onClick={toggleMute}>{joined ? `brain ${isMuted ? 'muted' : 'open'}` : 'joining'}</button>;
}
function Game({ mic }: { mic: boolean }) {
  const call = useMeetingCall(ROLEPLAY_ROOM_ID, user as UserMeta, false, mic);
  return <button onClick={call.toggleMic}>{call.micOn ? 'game open' : 'game muted'}</button>;
}

const manager = () => getWebRTCManager(user.id, user.username);
const heard = () => !!manager().getLocalStream()?.getAudioTracks().some((t) => t.readyState === 'live' && t.enabled);

beforeEach(() => {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true, value: { getUserMedia: vi.fn(async () => fakeMic()) },
  });
});
afterEach(() => destroyWebRTCManager());

async function brainThenGame(gameMic: boolean) {
  const view = render(<Brain />);
  await screen.findByText('brain open');
  await waitFor(() => expect(heard()).toBe(true));
  view.rerender(<Game mic={gameMic} />);
  await screen.findByText(gameMic ? 'game open' : 'game muted');
  await waitFor(() => expect(manager().getCurrentRoom()?.id).toBe(ROLEPLAY_ROOM_ID));
  return view;
}

async function expectHeardInBrain() {
  await screen.findByText('brain open');
  await waitFor(() => expect(heard()).toBe(true));
  expect(manager().getCurrentRoom()?.id).toBe(BRAIN_ROOM_ID);
}

it.each([true, false])('is heard in the Brain again straight from a game (mic on in the game: %s)', async (gameMic) => {
  const view = await brainThenGame(gameMic);
  view.rerender(<Brain />);
  await expectHeardInBrain();
});

it.each([true, false])('is heard in the Brain again after leaving a game first (mic on in the game: %s)', async (gameMic) => {
  const view = await brainThenGame(gameMic);
  view.rerender(<p>setup</p>);
  expect(manager().getLocalStream()).toBeNull();
  view.rerender(<Brain />);
  await expectHeardInBrain();
});

it('stays muted in the Brain for somebody who had muted themselves there', async () => {
  const view = render(<Brain />);
  await screen.findByText('brain open');
  act(() => screen.getByText('brain open').click());
  view.rerender(<Game mic />);
  await screen.findByText('game open');
  view.rerender(<Brain />);
  await screen.findByText('brain muted');
  await waitFor(() => expect(manager().hasLiveAudioTrack()).toBe(true));
  expect(heard()).toBe(false);
});
