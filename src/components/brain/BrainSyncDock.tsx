import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Mic, MicOff, Video, VideoOff, PhoneOff, Brain, FolderKanban } from 'lucide-react';
import { CallBar } from '@/components/av/CallBar';
import type { AvPerson } from '@/components/av/avPeople';
import { ChannelMenu } from '@/components/channels/ChannelMenu';
import { WatchAgainButton } from '@/components/av/WatchAgainButton';
import { ScreenShareButton } from '@/components/av/ScreenShareButton';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { getWebRTCManager } from '@/lib/webrtc/manager';
import { clearBrainSync } from '@/lib/brain/brainSyncStore';
import { forgetChannel, type Channel } from '@/lib/channels/channelStore';

interface Props {
  /** The Brain, or the project whose universe this is. */
  channel: Channel;
  peerCount: number;
  isMuted: boolean;
  /** False when the user is listening only (no mic yet). */
  micOn?: boolean;
  toggleMute: () => void;
  /** True while this user is sharing their screen to the room. */
  isSharingScreen: boolean;
  /** True while the browser asks what to share. */
  choosingScreen: boolean;
  toggleScreenShare: () => void;
  people: AvPerson[];
}

export function BrainSyncDock({ channel, peerCount, isMuted, micOn = true, toggleMute, isSharingScreen, choosingScreen, toggleScreenShare, people }: Props) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const manager = user ? getWebRTCManager(user.id, user.username) : null;
  const [cameraOn, setCameraOn] = useState(() => manager?.isCameraOn() ?? false);

  const toggleCamera = async () => {
    if (!manager) return;
    if (!cameraOn) {
      try {
        await manager.startLocalStream(micOn, true);
        manager.toggleVideo(true);
        setCameraOn(true);
      } catch (err) {
        console.warn('[BrainSync] camera enable failed', err);
      }
    } else {
      manager.toggleVideo(false);
      const local = manager.getLocalStream();
      local?.getVideoTracks().forEach((t) => { t.stop(); local.removeTrack(t); });
      setCameraOn(false);
    }
  };

  const disconnect = () => {
    clearBrainSync();
    forgetChannel(channel.id);
    if (!manager) return;
    // Hanging up ends the host's screen share for every viewer.
    try { manager.stopScreenShare(); } catch { /* ignore */ }
    try { manager.toggleVideo(false); } catch { /* ignore */ }
    void manager.leaveRoom();
    manager.stopLocalStream();
  };

  const Icon = channel.kind === 'project' ? FolderKanban : Brain;
  const name = channel.kind === 'brain' ? 'the Brain' : channel.title;
  return (
    <CallBar label={`${channel.title} call in progress`}>
      <button
        type="button"
        onClick={() => navigate(channel.path)}
        className="flex min-w-0 items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium text-foreground hover:bg-muted"
        aria-label={`Return to ${name}`}
      >
        <Icon className="h-4 w-4 shrink-0 text-primary" />
        <span className="truncate">{channel.title}</span>
        <span className="shrink-0 text-muted-foreground">· {peerCount}</span>
      </button>
      <ChannelMenu current={channel.id} />
      <Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0" onClick={toggleMute} aria-label={!micOn ? 'Turn on microphone' : isMuted ? 'Unmute microphone' : 'Mute microphone'}>
        {isMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
      </Button>
      <Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0" onClick={toggleCamera} aria-label={cameraOn ? 'Turn camera off' : 'Turn camera on'}>
        {cameraOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
      </Button>
      <WatchAgainButton people={people} size="icon" variant="ghost" className="h-8 w-8 shrink-0 text-gold" />
      <ScreenShareButton sharing={isSharingScreen} busy={choosingScreen} onClick={toggleScreenShare} />
      <Button type="button" size="icon" variant="destructive" className="h-8 w-8 shrink-0 rounded-full" onClick={disconnect} aria-label={`Disconnect from ${name}`}>
        <PhoneOff className="h-4 w-4" />
      </Button>
    </CallBar>
  );
}
