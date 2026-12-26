/**
 * The meeting this page is in. It belongs to the app and not to the meeting's
 * page, so the call goes on wherever the member goes (`MeetingCallHost`); only
 * Leave, being removed, or entering another call ends it. Kept in memory: a
 * reload asks again before joining.
 */
import { useSyncExternalStore } from 'react';
import { clearBrainSync } from '@/lib/brain/brainSyncStore';
import { setFloatingLiveDock } from '@/lib/streaming/floatingLiveDockStore';
import { getLiveRoomBinding, latchLeave } from '@/lib/streaming/spectatedLiveRoomStore';
import { meetingRoomId, type MeetingAddress } from './meetingRoom';

export interface MeetingCall {
  address: MeetingAddress;
  roomId: string;
  startWithMic: boolean;
}

let current: MeetingCall | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

export function getMeetingCall(): MeetingCall | null { return current; }

/** A person is only ever in one call. */
export function leaveOtherCalls(): void {
  clearBrainSync();
  const live = getLiveRoomBinding().roomId;
  if (live) { latchLeave(live); setFloatingLiveDock(null); }
}

export function startMeetingCall(address: MeetingAddress, startWithMic: boolean): void {
  leaveOtherCalls();
  current = { address, roomId: meetingRoomId(address), startWithMic };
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

export function useMeetingCallState(): MeetingCall | null {
  return useSyncExternalStore(subscribe, getMeetingCall, getMeetingCall);
}

/** Pages with a call of their own: the Brain and its preview, a project's universe and Roleplay. Swarm Browser's needsPeers (desktop/src/address.cjs) has them too. */
export function hasOwnCall(pathname: string): boolean {
  return /^\/(brain|brain-dev|roleplay)(\/|$)|^\/projects\/[^/]+\/hub(\/|$)/.test(pathname);
}
