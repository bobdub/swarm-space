/**
 * The meeting or Roleplay game this member is in. It belongs to the app and not
 * to its page, so the call goes on wherever the member goes (`MeetingCallHost`); only
 * Leave, being removed, or entering another call ends it. Kept in memory: a
 * reload asks again before joining, except the one Update Now makes (`CallAfterUpdateHost`).
 */
import { useSyncExternalStore } from 'react';
import type { Character } from '@/lib/roleplay/character';
import { ROLEPLAY_ROOM_ID } from '@/lib/roleplay/roleplayPath';
import { clearBrainSync } from '@/lib/brain/brainSyncStore';
import { setFloatingLiveDock } from '@/lib/streaming/floatingLiveDockStore';
import { getLiveRoomBinding, latchLeave } from '@/lib/streaming/spectatedLiveRoomStore';
import { meetingRoomId, type MeetingAddress } from './meetingRoom';

export interface MeetingCall {
  kind: 'meeting';
  address: MeetingAddress;
  roomId: string;
  startWithMic: boolean;
}

export interface GameCall {
  kind: 'game';
  roomId: typeof ROLEPLAY_ROOM_ID;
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
  current = { kind: 'meeting', address, roomId: meetingRoomId(address), startWithMic };
  emit();
}

export function startGameCall(game: Pick<GameCall, 'selfPeerId' | 'character' | 'startWithMic'>): void {
  leaveOtherCalls();
  current = { kind: 'game', roomId: ROLEPLAY_ROOM_ID, ...game };
  emit();
}

/** With a room id, ends the call only if it is still that one. */
export function endMeetingCall(roomId?: string): void {
  if (!current || (roomId !== undefined && current.roomId !== roomId)) return;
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
