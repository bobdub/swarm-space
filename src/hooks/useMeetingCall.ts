import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { UserMeta } from '@/lib/auth';
import type { AvPerson } from '@/components/meeting/MeetingStage';
import { useBrainVoice } from '@/hooks/useBrainVoice';
import { clearBrainSync } from '@/lib/brain/brainSyncStore';
import { brainDisplayName } from '@/lib/preview/guestAccess';
import { setFloatingLiveDock } from '@/lib/streaming/floatingLiveDockStore';
import { getLiveRoomBinding, latchLeave } from '@/lib/streaming/spectatedLiveRoomStore';
import { getLocalMeshPeerId } from '@/lib/streaming/webrtcSignalingBridge.standalone';
import { getWebRTCManager, SCREEN_CAPTURE_CONSTRAINTS } from '@/lib/webrtc/manager';
import { mutedEntryFor, useMeetingModeration } from '@/lib/meeting/meetingModeration';

const liveVideo = (stream: MediaStream | null | undefined): MediaStream | null =>
  stream?.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled && !t.muted) ? stream : null;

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
    clearBrainSync();
    const live = getLiveRoomBinding().roomId;
    if (live) { latchLeave(live); setFloatingLiveDock(null); }
    return null;
  });

  const voice = useBrainVoice(true, roomId, { audio: micReady });
  const { enableMic, toggleMute, isMuted, joined, participants, getPeerPresence } = voice;

  useEffect(() => {
    if (joined) manager.setRoomHost(roomId, isHost);
  }, [manager, joined, roomId, isHost]);

  // Leaving the page, however it happens, lets go of every device.
  useEffect(() => {
    const wasMuted = manager.isSelfMuted();
    return () => {
      void manager.leaveRoom();
      manager.toggleVideo(false);
      manager.stopLocalStream();
      manager.setHostMuteLock(false);
      manager.toggleAudio(!wasMuted);
    };
  }, [manager]);

  useEffect(() => {
    const refresh = () => {
      const next = manager.getParticipants().map((p) => ({
        peerId: p.peerId,
        camera: p.isVideoEnabled ? liveVideo(p.stream) : null,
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
      mediaError('camera', err);
    } finally {
      setBusy(null);
    }
  }, [camera, manager, micReady]);

  const toggleScreen = useCallback(async () => {
    if (manager.getScreenStream()) { manager.stopScreenShare(); setScreen(null); return; }
    if (typeof navigator.mediaDevices?.getDisplayMedia !== 'function') {
      toast.error('This browser cannot share a screen. Try a desktop browser.');
      return;
    }
    let stream: MediaStream;
    try {
      // First thing after the click: Firefox refuses a picker that comes later.
      stream = await navigator.mediaDevices.getDisplayMedia(SCREEN_CAPTURE_CONSTRAINTS);
    } catch (err) {
      // Closing the picker is a choice, not a failure.
      if (!['AbortError', 'NotAllowedError'].includes((err as DOMException)?.name)) toast.error('Your screen could not be shared.');
      return;
    }
    setBusy('screen');
    try {
      await manager.publishScreenStream(stream);
      setScreen(stream);
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      toast.error('Your screen could not be shared.');
    } finally {
      setBusy(null);
    }
  }, [manager]);

  const leave = useCallback(() => { void manager.leaveRoom(); }, [manager]);

  const selfName = brainDisplayName(user);
  const people = useMemo<AvPerson[]>(() => {
    const byId = new Map(remote.map((r) => [r.peerId, r]));
    return [
      { id: selfPeerId || 'self', name: selfName, isSelf: true, muted: !micOn, camera, screen },
      ...participants.filter((p) => p.peerId !== selfPeerId).map((p) => {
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
