/**
 * The meeting or Roleplay game this member is in. It belongs to the app and not
 * to its page, so the call goes on wherever the member goes (`MeetingCallHost`); only
 * Leave, being removed, or entering another call ends it. Kept in memory: a
 * reload asks again before joining, except the one Update Now makes (`CallAfterUpdateHost`).
 */
import { useSyncExternalStore } from 'react';
import type { Character } from '@/lib/roleplay/character';
import { clearBrainSync } from '@/lib/brain/brainSyncStore';
import { setFloatingLiveDock } from '@/lib/streaming/floatingLiveDockStore';
import { getLiveRoomBinding, latchLeave } from '@/lib/streaming/spectatedLiveRoomStore';
import { enterChannel, forgetChannel, gameChannel } from '@/lib/channels/channelStore';
import { meetingPath, meetingRoomId, meetingTitle, type MeetingAddress } from './meetingRoom';

export interface MeetingCall {
  kind: 'meeting';
  address: MeetingAddress;
  roomId: string;
  startWithMic: boolean;
}

export interface GameCall {
  kind: 'game';
  /** The room of the table they play at (`roleplayPath.ts`). */
  roomId: string;
  selfPeerId: string;
  character: Character;
  startWithMic: boolean;
}

let current: MeetingCall | GameCall | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

export function getMeetingCall(): MeetingCall | GameCall | null { return current; }

/** A person is only ever in one call. */
export function leaveOtherCalls(): void {
  clearBrainSync();
  const live = getLiveRoomBinding().roomId;
  if (live) { latchLeave(live); setFloatingLiveDock(null); }
}

export function startMeetingCall(address: MeetingAddress, startWithMic: boolean): void {
  leaveOtherCalls();
  const roomId = meetingRoomId(address);
  enterChannel({ kind: 'meeting', id: roomId, title: meetingTitle(address.name), path: meetingPath(address), address });
  current = { kind: 'meeting', address, roomId, startWithMic };
  emit();
}

export function startGameCall(game: Omit<GameCall, 'kind'>): void {
  leaveOtherCalls();
  enterChannel(gameChannel(game.roomId, game.character));
  current = { kind: 'game', ...game };
  emit();
}

/** The member left for good. With a room id, ends the call only if it is still that one. */
export function endMeetingCall(roomId?: string): void {
  if (!current || (roomId !== undefined && current.roomId !== roomId)) return;
  forgetChannel(current.roomId);
  current = null;
  emit();
}

/** Another call took over: this one ends, and stays in the channel switcher to come back to. */
export function setMeetingCallAside(roomId: string): void {
  if (current?.roomId !== roomId) return;
  current = null;
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useMeetingCallState(): MeetingCall | GameCall | null {
  return useSyncExternalStore(subscribe, getMeetingCall, getMeetingCall);
}

/** Pages with a call of their own: the Brain and its preview, and a project's universe. */
export function hasOwnCall(pathname: string): boolean {
  return /^\/(brain|brain-dev)(\/|$)|^\/projects\/[^/]+\/hub(\/|$)/.test(pathname);
}
