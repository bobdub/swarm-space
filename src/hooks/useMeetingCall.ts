import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { UserMeta } from '@/lib/auth';
import { liveCamera, type AvPerson } from '@/components/av/avPeople';
import { useBrainVoice } from '@/hooks/useBrainVoice';
import { brainDisplayName } from '@/lib/preview/guestAccess';
import { getLocalMeshPeerId } from '@/lib/streaming/webrtcSignalingBridge.standalone';
import { isQuietOnRequest } from '@/lib/webrtc/hiddenCameras';
import { getWebRTCManager } from '@/lib/webrtc/manager';
import { shareScreen } from '@/lib/webrtc/shareScreen';
import { leaveOtherCalls } from '@/lib/meeting/meetingCall';
import { mutedEntryFor, useMeetingModeration } from '@/lib/meeting/meetingModeration';

const samePeople = (a: RemoteAv[], b: RemoteAv[]) => a.length === b.length && a.every((x, i) =>
  x.peerId === b[i].peerId && x.camera === b[i].camera && x.screen === b[i].screen && x.muted === b[i].muted);

interface RemoteAv { peerId: string; camera: MediaStream | null; screen: MediaStream | null; muted: boolean }

function mediaError(kind: 'microphone' | 'camera', err?: unknown): void {
  const name = (err as { name?: string } | undefined)?.name;
  toast.error(name === 'NotFoundError' ? `No ${kind} was found on this device.`
    : `Your ${kind} could not be turned on. Check the browser's permission for this site.`);
}

/**
 * One meeting's call. Joining asks for nothing: the microphone, camera and
 * screen are each requested only when their own button is pressed.
 */
export function useMeetingCall(roomId: string, user: UserMeta, isHost: boolean, startWithMic: boolean) {
  const manager = getWebRTCManager(user.id, user.username);
  const [micReady, setMicReady] = useState(false);
  const [camera, setCamera] = useState<MediaStream | null>(null);
  const [screen, setScreen] = useState<MediaStream | null>(null);
  const [remote, setRemote] = useState<RemoteAv[]>([]);
  const [busy, setBusy] = useState<'mic' | 'camera' | 'screen' | null>(null);

  // Before joining: a person is only ever in one call.
  useState(() => {
    leaveOtherCalls();
    return null;
  });

  // How the member had left their mute, for the next call. Read before `useBrainVoice`, which
  // mutes while there is no microphone here, and after a call just left has put its own back.
  const mutedBefore = useRef(false);
  useEffect(() => { mutedBefore.current = manager.isSelfMuted(); }, [manager]);

  const voice = useBrainVoice(true, roomId, { audio: micReady });
  const { enableMic, toggleMute, isMuted, joined, participants, getPeerPresence } = voice;

  useEffect(() => {
    if (joined) manager.setRoomHost(roomId, isHost);
  }, [manager, joined, roomId, isHost]);

  // The end of the call, however it comes, lets go of every device.
  const over = useRef(false);
  useEffect(() => { over.current = false; return () => {
    over.current = true;
    void manager.leaveRoom();
    manager.toggleVideo(false);
    manager.stopLocalStream();
    manager.setHostMuteLock(false);
    manager.toggleAudio(!mutedBefore.current);
  }; }, [manager]);

  useEffect(() => {
    const refresh = () => {
      const next = manager.getParticipants().map((p) => ({
        peerId: p.peerId,
        camera: p.isVideoEnabled ? liveCamera(p.stream, isQuietOnRequest(p.peerId)) : null,
        screen: p.screenStream?.getVideoTracks().some((t) => t.readyState === 'live') ? p.screenStream : null,
        muted: p.isMuted,
      }));
      setRemote((prev) => (samePeople(prev, next) ? prev : next));
      setScreen(manager.getScreenStream());
    };
    refresh();
    const off = manager.onMessage(refresh);
    // Tracks can start or stall without a call event.
    const poll = window.setInterval(refresh, 1000);
    return () => { off(); window.clearInterval(poll); };
  }, [manager]);

  const turnOnMic = useCallback(async () => {
    setBusy('mic');
    const ok = await enableMic().catch(() => false);
    if (over.current) return;
    setBusy(null);
    if (ok) setMicReady(true);
    else mediaError('microphone');
  }, [enableMic]);

  const askedAtEntry = useRef(false);
  useEffect(() => {
    if (!startWithMic || askedAtEntry.current) return;
    askedAtEntry.current = true;
    void turnOnMic();
  }, [startWithMic, turnOnMic]);

  // What the host decided about us.
  const list = useMeetingModeration(roomId);
  const selfPeerId = getLocalMeshPeerId() ?? '';
  const mute = isHost ? undefined : mutedEntryFor(list, selfPeerId, user.id);
  const hostMuted = !!mute?.locked;
  useEffect(() => { manager.setHostMuteLock(hostMuted); }, [manager, hostMuted]);
  // Held muted, so that lifting the lock never opens a microphone by itself.
  useEffect(() => { if (hostMuted && micReady && !isMuted) toggleMute(); }, [hostMuted, micReady, isMuted, toggleMute]);
  const handledMute = useRef(0);
  useEffect(() => {
    if (!mute || mute.at === handledMute.current) return;
    handledMute.current = mute.at;
    if (!mute.locked && micReady && !isMuted) toggleMute();
    toast.info(mute.locked ? 'The host muted you.' : 'The host muted you. You can unmute yourself.');
  }, [mute, micReady, isMuted, toggleMute]);

  const micOn = micReady && !isMuted && !hostMuted;
  const toggleMic = useCallback(() => {
    if (hostMuted) return;
    if (micReady) toggleMute();
    else void turnOnMic();
  }, [hostMuted, micReady, toggleMute, turnOnMic]);

  const toggleCamera = useCallback(async () => {
    if (camera) {
      manager.toggleVideo(false);
      const local = manager.getLocalStream();
      for (const track of local?.getVideoTracks() ?? []) { track.stop(); local?.removeTrack(track); }
      setCamera(null);
      return;
    }
    setBusy('camera');
    try {
      const dead = manager.getLocalStream()?.getTracks().some((t) => t.readyState === 'ended');
      const stream = dead ? await manager.refreshLocalStream(micReady, true) : await manager.startLocalStream(micReady, true);
      manager.toggleVideo(true);
      // Its own stream object, so a camera turned on again is drawn afresh.
      setCamera(new MediaStream(stream.getVideoTracks()));
    } catch (err) {
      if (!over.current) mediaError('camera', err);
    } finally {
      setBusy(null);
    }
  }, [camera, manager, micReady]);

  const toggleScreen = useCallback(async () => {
    if (manager.getScreenStream()) { manager.stopScreenShare(); setScreen(null); return; }
    setBusy('screen');
    const stream = await shareScreen(manager);
    setBusy(null);
    if (stream) setScreen(stream);
  }, [manager]);

  const leave = useCallback(() => { void manager.leaveRoom(); }, [manager]);

  const selfName = brainDisplayName(user);
  const people = useMemo<AvPerson[]>(() => {
    const byId = new Map(remote.map((r) => [r.peerId, r]));
    return [
      { id: selfPeerId || 'self', name: selfName, isSelf: true, muted: !micOn, camera, screen },
      // Viewers of a game's stream are linked to the call too, but have no part in it.
      ...participants.filter((p) => p.peerId !== selfPeerId && !p.watching).map((p) => {
        const av = byId.get(p.peerId);
        return {
          id: p.peerId,
          name: p.username,
          isSelf: false,
          muted: (av?.muted ?? true) || !!mutedEntryFor(list, p.peerId)?.locked,
          camera: av?.camera ?? null,
          screen: av?.screen ?? null,
        };
      }),
    ];
  }, [remote, participants, selfPeerId, selfName, micOn, camera, screen, list]);

  const userIdOf = useCallback((peerId: string) => (peerId === selfPeerId ? user.id : getPeerPresence(peerId)?.userId),
    [getPeerPresence, selfPeerId, user.id]);

  return {
    manager, people, list, busy, micOn, hostMuted,
    cameraOn: !!camera, sharing: !!screen,
    toggleMic, toggleCamera, toggleScreen, leave, userIdOf,
    sendChatLine: voice.sendChatLine,
  };
}
