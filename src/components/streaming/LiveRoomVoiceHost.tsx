/**
 * LiveRoomVoiceHost — single app-level mount that binds the WebRTC mesh
 * to the user's currently active live-stream room. Spectators auto-join
 * receive-only (no mic prompt) so they hear/see the room from the feed
 * post; once the user explicitly opts in to participate, mic/camera are
 * acquired by the UI surface (LivePostBoxBody) directly against the
 * WebRTC manager.
 *
 * Audio rendering for every joined room is centralised through
 * <PersistentAudioLayer/> mounted in App.tsx; this component owns only
 * the join lifecycle.
 */
import { useEffect } from 'react';
import { useBrainVoice, BRAIN_ROOM_ID } from '@/hooks/useBrainVoice';
import { clearBrainSync } from '@/lib/brain/brainSyncStore';
import { useMeetingCallState } from '@/lib/meeting/meetingCall';
import { useLiveRoomBinding } from '@/lib/streaming/spectatedLiveRoomStore';

function LiveRoomVoiceBinding({ roomId, audio }: { roomId: string; audio: boolean }) {
  // A live room takes over: end any Brain sync so the user is never in two calls.
  useEffect(() => { clearBrainSync(); }, [roomId]);
  // Spectator binding: passive join (no mic). Participants will upgrade by
  // calling manager.startLocalStream directly from the dock UI.
  useBrainVoice(true, roomId, { audio });
  return null;
}

export function LiveRoomVoiceHost(): JSX.Element | null {
  const { roomId, audio } = useLiveRoomBinding();
  const inMeeting = useMeetingCallState() !== null;
  if (!roomId || roomId === BRAIN_ROOM_ID) return null;
  // A live post that scrolls by in the feed never takes a member out of their meeting.
  if (inMeeting && !audio) return null;
  return <LiveRoomVoiceBinding roomId={roomId} audio={audio} />;
}

export default LiveRoomVoiceHost;