import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Brain, Eye, MessageSquare, Mic, MicOff, Minimize2, Radio, RefreshCw, Users, Video, Volume2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { LiveBrainScene } from './LiveBrainScene';
import { liveChatVariant } from '@/lib/brain/variants';
import { useAuth } from '@/hooks/useAuth';
import { useP2PContext } from '@/contexts/P2PContext';
import { getWebRTCManager } from '@/lib/webrtc/manager';
import type { VideoParticipant } from '@/lib/webrtc/types';
import { useActiveSpeaker } from '@/hooks/useActiveSpeaker';
import { linePreview } from '@/lib/chat/pictures/pictureLine';
import { getRoomChatMessages, onRoomChatMessage } from '@/lib/streaming/webrtcSignalingBridge.standalone';
import { registerLiveRoomBinding } from '@/lib/streaming/spectatedLiveRoomStore';
import type { StreamRoom } from '@/types/streaming';
import { setFloatingLiveDock } from '@/lib/streaming/floatingLiveDockStore';
import { cn } from '@/lib/utils';
import { BrainPreviewBackdrop } from './BrainPreviewBackdrop';

interface LivePostPreviewProps {
  room: StreamRoom;
  title?: string;
  visibility?: string;
  onPopOut: () => void;
  /** When true the floating dock is currently showing this room. The
   *  preview swaps "Open chat" for a "Dock back" control so the user
   *  can collapse the floating window from the inline post. */
  isPoppedOut?: boolean;
  /** Escalates from passive spectator into the room participant/pre-join flow. */
  onJoin?: () => void;
  canJoin?: boolean;
  isJoining?: boolean;
}

type PreviewChatLine = { id: string; author: string; text: string; ts: number };

function hasLiveTrack(stream: MediaStream | null | undefined, kind: 'audio' | 'video'): boolean {
  if (!stream) return false;
  const tracks = kind === 'audio' ? stream.getAudioTracks() : stream.getVideoTracks();
  return tracks.some((track) => track.readyState === 'live' && track.enabled);
}

/**
 * Inline spectator surface for a live-stream feed post. Non-participants
 * receive room media/chat over the mesh without entering the stage roster;
 * mic/camera toggles escalate only when the viewer chooses to speak.
 */
export function LivePostPreview({
  room,
  title,
  visibility,
  onPopOut,
  isPoppedOut = false,
  onJoin,
  canJoin = true,
  isJoining = false,
}: LivePostPreviewProps): JSX.Element {
  const { user } = useAuth();
  const { getPeerId } = useP2PContext();
  const displayTitle = (room.title || title || 'Live room').trim();
  const [rtcParticipants, setRtcParticipants] = useState<VideoParticipant[]>([]);
  const [viewMode, setViewMode] = useState<'classic' | 'brain'>('classic');
  const [brainOpened, setBrainOpened] = useState(false);
  const [chatLines, setChatLines] = useState<PreviewChatLine[]>([]);
  const videoRefs = useRef<Map<string, HTMLVideoElement>>(new Map());

  const participantCount = useMemo(() => {
    // StreamRoom.participants is the authoritative server count when present.
    const arr = (room as { participants?: Array<unknown> }).participants;
    return Array.isArray(arr) ? arr.length : 0;
  }, [room]);

  const liveVariant = useMemo(() => liveChatVariant({
    room: { id: room.id, title: displayTitle, projectId: room.projectId ?? null },
    onLeave: () => setViewMode('classic'),
  }), [room.id, displayTitle, room.projectId]);

  // Role-aware audio binding. Hosts and existing participants need
  // `audio:true` so dismissing the floating dock never silently
  // downgrades them to receive-only. Pure spectators bind passive.
  const localPeerId = (() => { try { return getPeerId?.() ?? null; } catch { return null; } })();
  const isHost = Boolean(localPeerId && room.hostPeerId === localPeerId);
  const isParticipant = Boolean(
    localPeerId && (room.participants ?? []).some((p) => p.peerId === localPeerId),
  );
  const wantsAudio = isHost || isParticipant;
  useEffect(() => {
    if (!user || isPoppedOut || room.state === 'ended') return;
    return registerLiveRoomBinding(room.id, { audio: wantsAudio });
  }, [room.id, room.state, isPoppedOut, user, wantsAudio]);

  useEffect(() => {
    if (!user) return;
    const manager = getWebRTCManager(user.id, user.username);
    const sync = () => setRtcParticipants(manager.getParticipants());
    sync();
    const unsubscribe = manager.onMessage(() => sync());
    const poll = window.setInterval(sync, 1500);
    return () => { unsubscribe(); window.clearInterval(poll); };
  }, [user]);

  const previewConnected = rtcParticipants.length > 0;

  useEffect(() => {
    try {
      const seeded = getRoomChatMessages(room.id).slice(-4).map((message) => ({
        id: message.id,
        author: message.senderUsername || message.senderPeerId.slice(0, 8),
        text: message.text.includes('\u0001') ? message.text.split('\u0001').slice(1).join('\u0001') : message.text,
        ts: message.ts,
      }));
      setChatLines(seeded);
    } catch {
      setChatLines([]);
    }
    return onRoomChatMessage((message) => {
      if (message.roomId !== room.id) return;
      const text = message.text.includes('\u0001') ? message.text.split('\u0001').slice(1).join('\u0001') : message.text;
      setChatLines((prev) => {
        if (prev.some((line) => line.id === message.id)) return prev;
        return [...prev, {
          id: message.id,
          author: message.senderUsername || message.senderPeerId.slice(0, 8),
          text,
          ts: message.ts,
        }].slice(-4);
      });
    });
  }, [room.id]);

  const videoTiles = useMemo(() => {
    const out: Array<{ key: string; label: string; stream: MediaStream; isSelf: boolean; muted: boolean }> = [];
    for (const participant of rtcParticipants) {
      if (!participant.stream || !hasLiveTrack(participant.stream, 'video')) continue;
      out.push({
        key: participant.peerId,
        label: participant.username || participant.peerId.slice(0, 8),
        stream: participant.stream,
        isSelf: false,
        muted: participant.isMuted,
      });
    }
    return out;
  }, [rtcParticipants]);

  const audioParticipants = useMemo(
    () => rtcParticipants.filter((participant) => participant.stream?.getAudioTracks().some((track) => track.readyState === 'live')),
    [rtcParticipants],
  );

  const activeSpeaker = useActiveSpeaker(audioParticipants);
  const hostPeerId = (room as { hostPeerId?: string | null }).hostPeerId ?? null;
  const hostParticipant = hostPeerId
    ? rtcParticipants.find((p) => p.peerId === hostPeerId)
    : null;
  const hostHasAudio = hasLiveTrack(hostParticipant?.stream, 'audio') && !hostParticipant?.isMuted;
  const hostIsSpeaking = hostPeerId ? activeSpeaker === hostPeerId : false;

  useEffect(() => {
    for (const tile of videoTiles) {
      const el = videoRefs.current.get(tile.key);
      if (el && el.srcObject !== tile.stream) {
        el.srcObject = tile.stream;
      }
    }
  }, [videoTiles]);

  const handleResyncTile = useCallback((peerId: string) => {
    if (!user) return;
    getWebRTCManager(user.id, user.username).resyncPeer(peerId).catch(() => {});
  }, [user]);

  // Remote audio is rendered globally by <PersistentAudioLayer/> in App.tsx.

  const openChat = () => {
    onPopOut();
    setFloatingLiveDock({
      roomId: room.id,
      room,
      title: displayTitle,
      visibility,
    });
  };

  const dockBack = () => setFloatingLiveDock(null);


  return (
    <div
      role="group"
      aria-label={`Live room ${displayTitle}`}
      className="relative w-full overflow-hidden rounded-2xl border border-border bg-card shadow-lg"
      style={{ minHeight: 260 }}
    >
      <BrainPreviewBackdrop />

      <div className="relative z-10 flex min-h-[260px] flex-col gap-2 p-3">
        <div className="flex flex-wrap items-center gap-1.5 text-[10px] uppercase tracking-[0.18em] text-foreground/60">
          <Badge variant="destructive" className="gap-1">
            <Radio className="h-3 w-3 animate-pulse" /> Live
          </Badge>
          {visibility && (
            <Badge variant="outline" className="capitalize">
              {visibility.replace('-', ' ')}
            </Badge>
          )}
          {participantCount > 0 && (
            <span className="ml-auto inline-flex items-center gap-1 text-foreground/55">
              <Users className="h-3 w-3" /> {participantCount}
            </span>
          )}
          <span className="inline-flex items-center gap-1 text-foreground/55">
            <Eye className="h-3 w-3" /> {previewConnected ? 'preview synced' : 'syncing'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <h3 className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground drop-shadow sm:text-base">
            {displayTitle}
          </h3>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              size="sm"
              variant={viewMode === 'classic' ? 'secondary' : 'ghost'}
              onClick={() => setViewMode('classic')}
              className="h-7 gap-1 px-2 text-[11px]"
              aria-pressed={viewMode === 'classic'}
            >
              <Video className="h-3.5 w-3.5" /> Live
            </Button>
            <Button
              type="button"
              size="sm"
              variant={viewMode === 'brain' ? 'secondary' : 'ghost'}
              onClick={() => { setBrainOpened(true); setViewMode('brain'); }}
              className="h-7 gap-1 px-2 text-[11px]"
              aria-pressed={viewMode === 'brain'}
            >
              <Brain className="h-3.5 w-3.5" /> Brain
            </Button>
          </div>
        </div>

        <div className="grid min-h-[128px] flex-1 gap-2 md:grid-cols-[minmax(0,1fr)_minmax(150px,0.38fr)]">
          <div className="relative min-h-[128px] overflow-hidden rounded-lg border border-border bg-background/70">
            {/* The Brain scene loads the first time it is chosen, then stays
                mounted across tab toggles to avoid expensive WebGL re-init. */}
            <div
              className={cn(
                'absolute inset-0',
                viewMode === 'brain' ? 'opacity-100' : 'pointer-events-none invisible opacity-0',
              )}
              aria-hidden={viewMode !== 'brain'}
            >
              {brainOpened && <LiveBrainScene variant={liveVariant} />}
            </div>
            {viewMode === 'classic' && videoTiles.length > 0 ? (
              <div className="grid h-full min-h-[128px] grid-cols-1 gap-1.5 p-1.5 sm:grid-cols-2">
                {videoTiles.slice(0, 4).map((tile) => (
                  <div
                    key={tile.key}
                    className={cn(
                      'relative min-h-[90px] overflow-hidden rounded-md bg-background ring-1 ring-border',
                      !tile.isSelf && tile.key === hostPeerId && 'ring-2 ring-amber-400/70',
                      !tile.isSelf && activeSpeaker === tile.key && 'ring-2 ring-primary',
                    )}
                  >
                    <video
                      ref={(el) => {
                        if (el) videoRefs.current.set(tile.key, el);
                        else videoRefs.current.delete(tile.key);
                      }}
                      autoPlay
                      playsInline
                      muted
                      className="h-full w-full object-cover"
                    />
                    <div className="absolute bottom-0 left-0 right-0 flex items-center gap-1 bg-background/80 px-1.5 py-1 text-[10px] text-foreground">
                      {tile.muted ? <MicOff className="h-3 w-3 text-destructive" /> : <Mic className="h-3 w-3 text-primary" />}
                      <span className="truncate">{tile.label}{tile.key === hostPeerId ? ' · host' : ''}</span>
                    </div>
                    {!tile.isSelf && (
                      <button
                        type="button"
                        title="Resync this stream"
                        aria-label={`Resync ${tile.label}`}
                        onClick={() => handleResyncTile(tile.key)}
                        className="absolute right-1 top-1 rounded-full bg-black/60 p-1 text-white hover:bg-black/80"
                      >
                        <RefreshCw className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : viewMode === 'classic' ? (
              <div className="flex h-full min-h-[128px] flex-col items-center justify-center gap-2 p-3 text-center">
                <Radio className="h-8 w-8 animate-pulse text-primary" />
                <p className="text-xs text-foreground/65">
                  Live audio/video preview is syncing from the room.
                </p>
                {audioParticipants.length > 0 && (
                  <Badge variant="secondary" className="gap-1 text-[10px]">
                    <Volume2 className="h-3 w-3" /> Audio live
                  </Badge>
                )}
                {hostPeerId && (
                  <Badge
                    variant={hostIsSpeaking ? 'default' : 'outline'}
                    className={cn('gap-1 text-[10px]', hostIsSpeaking && 'animate-pulse')}
                  >
                    <Mic className="h-3 w-3" />
                    Host {hostHasAudio ? (hostIsSpeaking ? 'speaking' : 'mic on') : 'muted'}
                  </Badge>
                )}
              </div>
            ) : null}
          </div>

          <div className="flex min-h-[128px] flex-col rounded-lg border border-border bg-background/55 p-2">
            <div className="mb-1 flex items-center justify-between gap-2 text-[10px] uppercase tracking-[0.18em] text-foreground/50">
              <span>Chat</span>
              <span>{audioParticipants.length} audio</span>
            </div>
            <div className="min-h-0 flex-1 space-y-1 overflow-hidden">
              {chatLines.length > 0 ? chatLines.map((line) => (
                <p key={line.id} className="line-clamp-2 text-[11px] leading-snug text-foreground/75">
                  <span className="font-medium text-foreground">{line.author}: </span>{linePreview(line.text)}
                </p>
              )) : (
                <p className="text-[11px] text-foreground/50">Listening for live chat…</p>
              )}
            </div>
          </div>
        </div>

        {/* Remote audio rendered globally by <PersistentAudioLayer/> in App.tsx. */}

        <div className="mt-auto flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] text-foreground/60">
            <Volume2 className="h-3.5 w-3.5" /> Listening
          </span>
          {isPoppedOut ? (
            <Button
              type="button"
              size="sm"
              onClick={dockBack}
              className="h-8 gap-1.5 px-3 text-xs"
              aria-label="Dock floating live window back into post"
            >
              <Minimize2 className="h-3.5 w-3.5" /> Dock back
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              onClick={openChat}
              className="h-8 gap-1.5 px-3 text-xs"
              aria-label="Open live chat in floating window"
            >
              <MessageSquare className="h-3.5 w-3.5" /> Open chat
            </Button>
          )}
          {onJoin && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={onJoin}
              disabled={!canJoin || isJoining}
              className={cn('h-8 gap-1.5 px-3 text-xs', !canJoin && 'opacity-60')}
              aria-label="Join live room as a participant"
            >
              <Radio className="h-3.5 w-3.5" /> {isJoining ? 'Joining…' : 'Participate Live'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export default LivePostPreview;