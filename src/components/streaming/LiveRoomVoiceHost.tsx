/**
 * LiveRoomVoiceHost — single app-level mount that binds the WebRTC mesh
 * to the live-stream room this person is on stage in, or pressed Watch on.
 * Watchers join receive-only (no mic prompt). Nothing binds by being drawn.
 *
 * Audio rendering for every joined room is centralised through
 * <PersistentAudioLayer/> mounted in App.tsx; this component owns only
 * the join lifecycle.
 */
import { useCallback, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useStreaming } from '@/hooks/useStreaming';
import { useBrainVoice, BRAIN_ROOM_ID } from '@/hooks/useBrainVoice';
import { getExistingWebRTCManager, getWebRTCManager } from '@/lib/webrtc/manager';
import { clearBrainSync, isBrainSynced, useBrainSyncRoom } from '@/lib/brain/brainSyncStore';
import { hasOwnCall, useMeetingCallState } from '@/lib/meeting/meetingCall';
import { takeLiveMicStart, useLiveMicWanted, useLiveRoomBinding } from '@/lib/streaming/spectatedLiveRoomStore';

function LiveRoomVoiceBinding({ roomId, audio }: { roomId: string; audio: boolean }) {
  // A live room takes over: end any Brain sync so the user is never in two calls.
  useEffect(() => { if (!isBrainSynced(roomId)) clearBrainSync(); }, [roomId]);
  // On stage without a mic is fine: it is asked for when they press Mic.
  const micWanted = useLiveMicWanted(roomId);
  // Watching silences the call layer. Hand the member's own mute back on the way
  // out, unless a microphone is still running that this could open in the room.
  const { user } = useAuth();
  useEffect(() => {
    if (!user) return;
    const manager = getWebRTCManager(user.id, user.username);
    const wasMuted = manager.isSelfMuted();
    return () => { if (!manager.hasLiveAudioTrack()) manager.toggleAudio(!wasMuted); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per visit to a room
  }, [roomId, user?.id]);
  // A camera left on in the call before this one would go out to the room, and a
  // watcher has no button to see or stop it. Runs ahead of the join below.
  useEffect(() => {
    if (!user || audio) return;
    const manager = getWebRTCManager(user.id, user.username);
    const local = manager.getLocalStream();
    const cameras = local?.getVideoTracks() ?? [];
    if (!local || cameras.length === 0) return;
    manager.toggleVideo(false);
    cameras.forEach((track) => { track.stop(); local.removeTrack(track); });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as they come in to watch
  }, [roomId, audio, user?.id]);
  const takeUnmute = useCallback(() => takeLiveMicStart(roomId), [roomId]);
  useBrainVoice(true, roomId, { audio: audio && micWanted, takeUnmute, watching: !audio || undefined });
  return null;
}

export function LiveRoomVoiceHost(): JSX.Element | null {
  const bound = useLiveRoomBinding();
  const inMeeting = useMeetingCallState() !== null;
  const synced = useBrainSyncRoom();
  const { activeRoom } = useStreaming();
  const { pathname } = useLocation();
  // Someone on stage who went into the Brain stays in the call when the window is closed, on every page.
  const keptId = activeRoom && activeRoom.id === synced ? synced : null;
  const ended = !!activeRoom && (activeRoom.state === 'ended' || activeRoom.broadcast?.state === 'ended' || !!activeRoom.endedAt);
  useEffect(() => {
    if (!keptId || !ended) return;
    clearBrainSync();
    const manager = getExistingWebRTCManager();
    if (manager?.getCurrentRoom()?.id !== keptId) return;
    void manager.leaveRoom().catch(() => undefined);
    // Whoever was on stage must not be left with a running camera.
    manager.stopLocalStream();
  }, [keptId, ended]);
  const kept = keptId && !ended && !hasOwnCall(pathname) ? { roomId: keptId, audio: true } : null;
  const { roomId, audio } = bound.roomId ? bound : kept ?? bound;
  if (!roomId || roomId === BRAIN_ROOM_ID) return null;
  // Watching a stream never takes a member out of their meeting.
  if (inMeeting && !audio) return null;
  return <LiveRoomVoiceBinding roomId={roomId} audio={audio} />;
}

export default LiveRoomVoiceHost;
