import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { brainDisplayName } from '@/lib/preview/guestAccess';
import { getWebRTCManager } from '@/lib/webrtc/manager';
import { shareScreen } from '@/lib/webrtc/shareScreen';
import { sameParticipants } from '@/lib/webrtc/participantsEqual';
import type { VideoParticipant } from '@/lib/webrtc/types';
import { isPeerMuted, useMutedPeers } from '@/lib/brain/mutedPeersStore';
import { useAvPeople } from './useAvPeople';

/** Everyone in the running call, read straight from the call manager. */
export function useCallPeople(nameByPeerId: Record<string, string>, selfMuted: boolean) {
  const { user } = useAuth();
  const mutedPeers = useMutedPeers();
  const [participants, setParticipants] = useState<VideoParticipant[]>([]);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [screen, setScreen] = useState<MediaStream | null>(null);
  const [choosingScreen, setChoosingScreen] = useState(false);

  useEffect(() => {
    if (!user) return;
    const manager = getWebRTCManager(user.id, user.username);
    const refresh = () => {
      const next = manager.getParticipants();
      setParticipants((prev) => (sameParticipants(prev, next) ? prev : next));
      const local = manager.getLocalStream();
      setStream(local);
      setCameraOn(!!local?.getVideoTracks().some((t) => t.enabled && t.readyState === 'live'));
      const mine = manager.getScreenStream();
      setScreen(mine?.getVideoTracks().some((t) => t.readyState === 'live') ? mine : null);
    };
    refresh();
    const unsub = manager.onMessage(refresh);
    // Tracks can arrive after their announcement; poll to catch them.
    const poll = window.setInterval(refresh, 1500);
    return () => { unsub(); window.clearInterval(poll); };
  }, [user]);

  // Muted or blocked peers stay hidden here too, same as in the Brain.
  const shown = useMemo(
    () => participants.filter((p) => !isPeerMuted(p.peerId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isPeerMuted reads the store mutedPeers mirrors
    [participants, mutedPeers],
  );
  const people = useAvPeople({
    participants: shown,
    nameByPeerId,
    self: { name: user ? brainDisplayName(user) : 'You', muted: selfMuted, cameraOn, stream, screen },
  });

  const toggleScreen = async () => {
    if (!user) return;
    const manager = getWebRTCManager(user.id, user.username);
    if (manager.getScreenStream()) { manager.stopScreenShare(); setScreen(null); return; }
    setChoosingScreen(true);
    const shared = await shareScreen(manager);
    setChoosingScreen(false);
    if (shared) setScreen(shared);
  };

  return { people, isSharing: !!screen, choosingScreen, toggleScreen };
}
