/**
 * Keeps the user in their Brain conversation on every page other than the
 * Brain itself (or a project's universe), and shows its small bar there, plus the
 * call's cameras and screen shares.
 */
import { useCallback, useMemo } from 'react';
import { toast } from 'sonner';
import { useLocation } from 'react-router-dom';
import { useBrainSyncRoom } from '@/lib/brain/brainSyncStore';
import { useLiveRoomBinding } from '@/lib/streaming/spectatedLiveRoomStore';
import { useStreaming } from '@/hooks/useStreaming';
import { useBrainVoice } from '@/hooks/useBrainVoice';
import { setBrainMic, useBrainMicChoice } from '@/lib/brain/brainMicChoice';
import { BRAIN_CHANNEL, useChannels } from '@/lib/channels/channelStore';
import { hasOwnCall } from '@/lib/meeting/meetingCall';
import { BrainSyncDock } from './BrainSyncDock';
import { AvWindow } from '@/components/av/AvWindow';
import { useCallPeople } from '@/components/av/useCallPeople';

function BrainSyncBinding({ roomId }: { roomId: string }) {
  // Respect a listen-only entry: never grab the mic here unasked.
  const micOn = useBrainMicChoice();
  const { channels, currentId } = useChannels();
  const channel = channels.find((c) => c.id === currentId && (c.kind === 'brain' || c.kind === 'project')) ?? BRAIN_CHANNEL;
  const voice = useBrainVoice(true, roomId, { audio: micOn });
  const { toggleMute, enableMic } = voice;
  const onMicButton = useCallback(() => {
    if (micOn) { toggleMute(); return; }
    void enableMic().then((ok) => {
      if (ok) setBrainMic(true);
      else toast.error("Couldn't turn on your mic. Check the browser's microphone permission.");
    });
  }, [micOn, toggleMute, enableMic]);
  const nameByPeerId = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of voice.participants) if (p.username) map[p.peerId] = p.username;
    return map;
  }, [voice.participants]);
  const muted = !micOn || voice.isMuted;
  const call = useCallPeople(nameByPeerId, muted);
  return (
    <>
      <BrainSyncDock
        channel={channel}
        peerCount={voice.participants.length}
        isMuted={muted}
        micOn={micOn}
        toggleMute={onMicButton}
        isSharingScreen={call.isSharing}
        choosingScreen={call.choosingScreen}
        people={call.people}
        toggleScreenShare={() => void call.toggleScreen()}
      />
      <AvWindow people={call.people} />
    </>
  );
}

export function BrainSyncHost(): JSX.Element | null {
  const roomId = useBrainSyncRoom();
  const { pathname } = useLocation();
  const { roomId: liveRoomId } = useLiveRoomBinding();
  const { activeRoom } = useStreaming();
  if (!roomId) return null;
  // A live room has its own window, with its chat and screens; LiveRoomVoiceHost keeps its call.
  if (roomId === activeRoom?.id) return null;
  // The Brain page (and project universes) run their own binding.
  if (hasOwnCall(pathname)) return null;
  if (liveRoomId && liveRoomId !== roomId) return null;
  return <BrainSyncBinding roomId={roomId} />;
}

export default BrainSyncHost;
