/** The people list in Brain Chat says who can hear you, and claims no more than this device knows. */
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import type { VideoParticipant } from '@/lib/webrtc/types';
import type { VoiceReach } from '@/lib/webrtc/voiceReach';

const call = vi.hoisted(() => ({ muted: false, mic: true, room: 'brain', reach: new Map<string, unknown>() }));
vi.mock('@/lib/webrtc/manager', async (original) => ({
  ...(await original<object>()),
  getExistingWebRTCManager: () => ({ getCurrentRoom: () => ({ id: call.room }), isSelfMuted: () => call.muted, hasLiveAudioTrack: () => call.mic, getVoiceReach: () => new Map(call.reach) }),
}));
vi.mock('@/hooks/useAuth', () => { const user = { id: 'me', username: 'me' }; return { useAuth: () => ({ user }) }; });
vi.mock('@/hooks/useStreaming', () => ({ useStreaming: () => ({ activeRoom: null, promoteRoomToPost: vi.fn() }) }));
vi.mock('@/contexts/P2PContext', () => ({
  useP2PContext: () => ({ blocklist: [], getPeerId: () => 'peer-me', broadcastPost: vi.fn(), announceContent: vi.fn(), blockPeer: vi.fn(), unblockPeer: vi.fn() }),
}));

import { BrainChatPanel } from '../BrainChatPanel';

const inBrain = (id: string) => ({ peerId: `peer-${id}`, username: id });
const rtc = (id: string): VideoParticipant => ({ ...inBrain(id), stream: null, isMuted: true, isVideoEnabled: false, joinedAt: '' });
const chatting = (id: string, here = false) => ({ ...inBrain(id), inBrain: here });
const show = (props: Partial<React.ComponentProps<typeof BrainChatPanel>>) =>
  render(<MemoryRouter><BrainChatPanel lines={[]} onSend={vi.fn()} variant="embedded" roomId="brain" {...props} /></MemoryRouter>);
const reach = (...pairs: [string, VoiceReach][]) => { call.reach = new Map(pairs.map(([id, r]) => [`peer-${id}`, r])); };

beforeEach(() => { call.muted = false; call.mic = true; call.room = 'brain'; reach(); });

it('tells someone only in the chat from someone in the Brain without a mic', () => {
  reach(['ann', 'reaching']);
  show({ voicePeers: [inBrain('ann')], rtcParticipants: [rtc('ann')], chatPeers: [chatting('ann', true), chatting('pat')] });
  expect(screen.getAllByText("Chat only, can't hear you")).toHaveLength(1);
  expect(screen.getAllByText('Getting your voice')).toHaveLength(1);
});

it('does not say a voice arrives before their device has confirmed it', () => {
  reach(['ann', 'checking'], ['bo', 'unconfirmed']);
  show({ voicePeers: ['ann', 'bo', 'cy'].map(inBrain) });
  expect(screen.getByText('Checking voice…')).toBeInTheDocument();
  expect(screen.getByText('Voice not confirmed')).toBeInTheDocument();
  expect(screen.getByText("Can't hear you yet")).toBeInTheDocument();
  expect(screen.queryByText('Getting your voice')).toBeNull();
});

it.each([['muted', true, true], ['without a mic', false, false]])('says nothing of your voice while you are %s', (_how, muted, mic) => {
  Object.assign(call, { muted, mic });
  reach(['ann', 'reaching']);
  show({ voicePeers: [inBrain('ann')] });
  expect(screen.getByText('ann')).toBeInTheDocument();
  expect(screen.queryByText(/voice$|hear you/)).toBeNull();
});

it('from the menu, still knows the Brain call left running', () => {
  reach(['ann', 'reaching']);
  const people = { chatPeers: [chatting('ann', true), chatting('pat')] };
  const { unmount } = show(people);
  expect(screen.getByText('Getting your voice')).toBeInTheDocument();
  expect(screen.getByText("Chat only, can't hear you")).toBeInTheDocument();
  unmount();
  call.muted = true;
  show(people);
  expect(screen.queryByText('Getting your voice')).toBeNull();
  expect(screen.queryByText("Can't hear you")).toBeNull();
});

it('from the menu, says who is in the Brain and who only chats', () => {
  call.room = 'a meeting';
  show({ chatPeers: [chatting('ann', true), chatting('pat')] });
  expect(screen.getByText('In the Brain')).toBeInTheDocument();
  expect(screen.getByText('Chat only')).toBeInTheDocument();
});
